use super::*;
use serde_json::json;

fn urls(id: u64, page: u32) -> Value {
    json!({
        "square_medium": format!("https://i.pximg.net/c/360x360_70/img-master/{id}_p{page}_square1200.jpg"),
        "medium": format!("https://i.pximg.net/c/540x540_70/img-master/{id}_p{page}_master1200.jpg"),
        "large": format!("https://i.pximg.net/c/600x1200_90/img-master/{id}_p{page}_master1200.jpg"),
    })
}

fn single(id: u64) -> Value {
    json!({
        "id": id, "title": " 夏 ", "type": "illust", "x_restrict": 0, "width": 1200, "height": 1800,
        "create_date": "2024-03-01T09:00:00+09:00", "is_bookmarked": true,
        "user": { "id": 9, "name": "画师" }, "tags": [{ "name": "オリジナル" }],
        "image_urls": urls(id, 0), "meta_pages": [],
        "meta_single_page": { "original_image_url": format!("https://i.pximg.net/img-original/{id}_p0.png") }
    })
}

#[test]
fn bookmark_and_follow_writes() {
    assert_eq!(
        bookmark_write("5", true, true).unwrap(),
        Write {
            path: "/v2/illust/bookmark/add",
            form: vec![
                ("illust_id", "5".to_owned()),
                ("restrict", "private".to_owned())
            ],
        }
    );
    assert_eq!(
        bookmark_write("5", true, false).unwrap().form[1],
        ("restrict", "public".to_owned())
    );
    assert_eq!(
        bookmark_write("5", false, true).unwrap(),
        Write {
            path: "/v1/illust/bookmark/delete",
            form: vec![("illust_id", "5".to_owned())],
        }
    );
    for (private, visibility) in [(false, "public"), (true, "private")] {
        assert_eq!(
            follow_write("9", true, private).unwrap(),
            Write {
                path: "/v1/user/follow/add",
                form: vec![
                    ("user_id", "9".to_owned()),
                    ("restrict", visibility.to_owned())
                ],
            }
        );
    }
    assert_eq!(
        follow_write("9", false, true).unwrap(),
        Write {
            path: "/v1/user/follow/delete",
            form: vec![("user_id", "9".to_owned())],
        }
    );
    // 不是数字 ID 的不发。
    assert_eq!(
        bookmark_write("5&x=1", true, false),
        Err(SourceError::Unsupported)
    );
    assert_eq!(follow_write("", true, false), Err(SourceError::Unsupported));
}

#[test]
fn followed_comes_from_the_work_user() {
    let mut v = single(5);
    assert!(!pixiv_work(&v).unwrap().followed);
    v["user"]["is_followed"] = json!(true);
    assert!(pixiv_work(&v).unwrap().followed);
}

#[test]
fn single_page_work_carries_previews_and_original() {
    let work = pixiv_work(&single(5)).unwrap();
    assert_eq!(work.id, "5");
    assert_eq!(work.title, "夏");
    assert_eq!(work.artist.user_id, "9");
    assert_eq!((work.width, work.height), (1200, 1800));
    assert!(work.bookmarked);
    assert!(!work.explicit);
    assert_eq!(work.posted_at, 1_709_251_200_000);
    assert_eq!(work.pages.len(), 1);
    let page = &work.pages[0];
    assert!(page.preview.contains("540x540"));
    assert!(page.large.contains("600x1200"));
    assert_eq!(
        page.original.as_deref(),
        Some("https://i.pximg.net/img-original/5_p0.png")
    );
}

#[test]
fn multi_page_and_animation_works() {
    let mut multi = single(6);
    multi["x_restrict"] = json!(2);
    multi["meta_pages"] = json!([
        { "image_urls": { "original": "https://i.pximg.net/img-original/6_p0.png", "medium": urls(6, 0)["medium"], "large": urls(6, 0)["large"] } },
        { "image_urls": { "original": "https://i.pximg.net/img-original/6_p1.png", "medium": urls(6, 1)["medium"], "large": urls(6, 1)["large"] } },
    ]);
    let work = pixiv_work(&multi).unwrap();
    assert!(work.explicit);
    assert_eq!(work.pages.len(), 2);
    assert!(work.pages[1].preview.contains("6_p1"));

    let mut ugoira = single(7);
    ugoira["type"] = json!("ugoira");
    ugoira["meta_single_page"] = json!({});
    let work = pixiv_work(&ugoira).unwrap();
    assert_eq!(work.kind, WorkKind::Animation);
    assert_eq!(work.pages.len(), 1);
    assert_eq!(work.pages[0].original, None);

    let mut novel = single(8);
    novel["type"] = json!("novel");
    assert!(pixiv_work(&novel).is_none());
    // 图片不在 pixiv 图片主机上的不列出。
    let mut elsewhere = single(10);
    elsewhere["image_urls"]["medium"] = json!("https://example.com/a.jpg");
    assert!(pixiv_work(&elsewhere).is_none());
}

#[test]
fn missing_preview_and_original_urls_keep_the_same_source_numbers() {
    let mut input = single(15);
    input["page_count"] = json!(4);
    input["meta_pages"] = json!([
        {},
        { "image_urls": { "medium": urls(15, 1)["medium"] } },
        {},
        { "image_urls": { "original": "https://i.pximg.net/img-original/15_p3.png" } },
    ]);
    let browser = pixiv_work(&input).unwrap();
    assert_eq!(browser.page_count, 4);
    assert!(browser.pages_complete);
    assert_eq!(
        browser
            .pages
            .iter()
            .map(|page| page.source_page)
            .collect::<Vec<_>>(),
        [1, 3],
    );
    let background = super::super::parse::work_from_illust(&input).unwrap();
    assert_eq!(background.pages, browser.to_work().pages);
    assert_eq!(
        background.pages[..3],
        [String::new(), String::new(), String::new()]
    );
    assert!(background.pages[3].ends_with("_p3.png"));

    input["page_count"] = json!(5);
    let sparse = pixiv_work(&input).unwrap().to_work();
    assert!(sparse.verified_original(3));
    assert!(!sparse.verified_original(1));
    assert!(!sparse.verified_original(4));
    assert!(!pixiv_work(&input).unwrap().pages_complete);
    assert!(
        !super::super::parse::work_from_illust(&input)
            .unwrap()
            .pages_complete
    );
}

#[test]
fn feeds_map_to_client_api_paths() {
    let path = |feed: Feed| first_page(&feed, "42");
    assert_eq!(
        path(Feed::Following).unwrap(),
        "/v2/illust/follow?restrict=all"
    );
    assert!(
        path(Feed::Artist {
            user_id: "9".into(),
            manga: true
        })
        .unwrap()
        .starts_with("/v1/user/illusts?user_id=9&type=manga")
    );
    assert!(
        path(Feed::Search {
            word: " 女の子 R&B ".into()
        })
        .unwrap()
        .starts_with("/v1/search/illust?word=%E5%A5%B3%E3%81%AE%E5%AD%90%20R%26B&")
    );
    assert!(
        path(Feed::Bookmarks { private: true })
            .unwrap()
            .contains("user_id=42&restrict=private")
    );
    assert!(
        path(Feed::Ranking {
            period: RankingPeriod::Week,
            explicit: true
        })
        .unwrap()
        .contains("mode=week_r18")
    );
    for bad in [
        Feed::Ranking {
            period: RankingPeriod::Month,
            explicit: true,
        },
        Feed::Related {
            illust_id: "1&x=2".into(),
        },
        Feed::Search { word: "  ".into() },
    ] {
        assert_eq!(path(bad), Err(SourceError::Unsupported));
    }
    assert_eq!(
        first_page(&Feed::Bookmarks { private: false }, ""),
        Err(SourceError::Unsupported)
    );
}

#[test]
fn next_pages_stay_on_the_client_api() {
    let next = "https://app-api.pixiv.net/v2/illust/follow?restrict=all&offset=30";
    assert_eq!(checked_next(next).as_deref(), Ok(next));
    for bad in [
        "https://example.com/v1/x",
        "https://app-api.pixiv.net.example.com/v1/x",
        "/v1/illust/recommended",
    ] {
        assert_eq!(checked_next(bad), Err(SourceError::Unsupported), "{bad}");
    }
}

#[test]
fn work_detail_reads_one_work_by_numeric_id() {
    let mut asked = Vec::new();
    let mut get = |path: &str| -> Result<Value, SourceError> {
        asked.push(path.to_owned());
        Ok(json!({ "illust": single(42) }))
    };
    let work = work_detail(&mut get, "42").unwrap().unwrap();
    assert_eq!(work.id, "42");
    assert_eq!(
        work_detail(&mut get, "42&x=1"),
        Err(SourceError::Unsupported)
    );
    assert_eq!(asked, ["/v1/illust/detail?illust_id=42"]);
    let missing = &mut |_: &str| Ok(json!({}));
    assert_eq!(work_detail(missing, "42"), Ok(None));
}

#[test]
fn pages_read_works_artists_and_next() {
    let next = "https://app-api.pixiv.net/v1/search/user?word=a&offset=30";
    let mut get = |path: &str| -> Result<Value, SourceError> {
        Ok(match path {
            "works" => {
                json!({ "illusts": [single(1), { "id": 2, "type": "novel" }], "next_url": null })
            }
            _ => json!({
                "user_previews": [{
                    "user": {
                        "id": 9, "name": "画师", "is_followed": true,
                        "profile_image_urls": { "medium": "https://i.pximg.net/user-profile/9.jpg" }
                    },
                    "illusts": [single(3)]
                }],
                "next_url": next
            }),
        })
    };
    let works = works_page(&mut get, "works").unwrap();
    assert_eq!(works.works.len(), 1);
    assert_eq!(works.next, None);
    let artists = artists_page(&mut get, "artists").unwrap();
    assert_eq!(artists.next.as_deref(), Some(next));
    let artist = &artists.artists[0];
    assert_eq!((artist.user_id.as_str(), artist.followed), ("9", true));
    assert!(artist.avatar.is_some());
    assert_eq!(artist.works[0].id, "3");
    assert_eq!(
        works_page(&mut |_| Ok(json!({})), "x"),
        Err(SourceError::Unreadable)
    );
}

#[test]
fn browsed_works_carry_tag_translations_into_the_library() {
    let mut input = single(16);
    input["tags"] = json!([
        { "name": "伊原木ヨシミ", "translated_name": "伊原木吉美" },
        { "name": "オリジナル", "translated_name": null }
    ]);
    let browser = pixiv_work(&input).unwrap();
    let tags = vec![
        WorkTag {
            name: "伊原木ヨシミ".into(),
            translated_name: Some("伊原木吉美".into()),
        },
        WorkTag::from("オリジナル"),
    ];
    assert_eq!(browser.tags, tags);
    // 收进资料库时，画师从浏览里点的作品与订阅检查拿到的作品带同样的译名。
    assert_eq!(browser.to_work().tags, tags);
    assert_eq!(
        super::super::parse::work_from_illust(&input).unwrap().tags,
        tags
    );
    // 界面把作品原样传回来收：没有译名的标签不带这个字段。
    let sent = serde_json::to_value(&browser).unwrap();
    assert_eq!(
        sent["tags"],
        json!([
            { "name": "伊原木ヨシミ", "translatedName": "伊原木吉美" },
            { "name": "オリジナル" }
        ])
    );
    let back: PixivWork = serde_json::from_value(sent).unwrap();
    assert_eq!(back, browser);
}

#[test]
fn display_aliases_keep_the_first_original_and_all_collectable_facts() {
    let mut input = single(16);
    input["tags"] = json!([
        {"name":"鳴潮"},{"name":"WutheringWaves"},{"name":"鸣潮同人"},
        {"name":"吟霖"},{"name":"Yinlin"},{"name":"赤髪"},{"name":"红发"},
        {"name":"a","translated_name":"重名"},{"name":"b","translated_name":"重名"}
    ]);
    let work = pixiv_work(&input).unwrap();
    assert_eq!(
        work.display_tags.as_ref().unwrap(),
        &["鳴潮", "鸣潮同人", "吟霖", "赤髪", "a", "b"]
    );
    assert_eq!(work.to_work().tags.len(), 9);
}

#[test]
fn artist_previews_keep_only_distinct_visible_rated_works_by_that_artist() {
    let mut foreign = single(1);
    foreign["user"]["id"] = json!(8);
    let mut hidden = single(2);
    hidden["visible"] = json!(false);
    let mut muted = single(3);
    muted["is_muted"] = json!(true);
    let mut unrated = single(4);
    unrated.as_object_mut().unwrap().remove("x_restrict");
    let mut unknown = single(5);
    unknown["x_restrict"] = json!(3);
    let mut invalid = single(6);
    invalid["image_urls"]["medium"] = json!("https://i.pximg.net/../6.jpg");
    let mut duplicate = single(7);
    duplicate["id"] = json!("007");
    let mut adult = single(8);
    adult["x_restrict"] = json!(1);
    let mut gore = single(9);
    gore["x_restrict"] = json!(2);

    let mut asked = Vec::new();
    let mut get = |path: &str| {
        asked.push(path.to_owned());
        Ok(json!({ "user_previews": [
            { "user": { "id": "9" }, "illusts": [
                foreign, hidden, muted, unrated, unknown, invalid, single(0),
                single(7), duplicate, adult, gore, single(10), single(11), single(12)
            ] },
            { "user": { "id": 8 }, "illusts": [single(7)] }
        ] }))
    };
    let page = artists_page(&mut get, "search").unwrap();
    assert_eq!(asked, ["search"]);
    assert_eq!(
        page.artists[0]
            .works
            .iter()
            .map(|work| (work.id.as_str(), work.explicit))
            .collect::<Vec<_>>(),
        [
            ("7", false),
            ("8", true),
            ("9", true),
            ("10", false),
            ("11", false),
            ("12", false),
        ]
    );
    assert!(page.artists[1].works.is_empty());
}

#[test]
fn malformed_preview_falls_back_on_the_same_page() {
    let mut input = single(15);
    input["page_count"] = json!(3);
    input["meta_pages"] = json!([
        {"image_urls": urls(15, 0)},
        {"image_urls": {"medium": "https://i.pximg.net/c/../bad.jpg"}},
        {"image_urls": {
            "medium": "https://i.pximg.net/",
            "large": urls(15, 2)["large"],
            "original": "https://i.pximg.net/img-original/15_p2.png"
        }}
    ]);
    let work = pixiv_work(&input).unwrap();
    assert_eq!(work.pages.len(), 2);
    assert_eq!(work.pages[1].source_page, 2);
    assert_eq!(work.pages[1].preview, urls(15, 2)["large"]);
    assert!(work.to_work().verified_original(2));
}
