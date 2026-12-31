use rusqlite::params;

use super::{OldPage, Store, StoreError, SubscriptionRead};
use crate::subscription::{
    Backlog, NewSubscription, Subscription, SubscriptionLibraryWrite, Target,
};

fn artist(user_id: &str, library: &str) -> NewSubscription {
    NewSubscription {
        target: Target::PixivArtist {
            user_id: user_id.into(),
        },
        name: user_id.into(),
        library_id: library.into(),
        include_explicit: true,
        include_manga: false,
        backlog: Backlog::NewOnly,
        private_backlog: None,
    }
}

fn read(subscription: &Subscription) -> SubscriptionRead {
    SubscriptionRead {
        id: subscription.id.clone(),
        library_id: subscription.library_id.clone(),
        include_explicit: subscription.include_explicit,
        include_manga: subscription.include_manga,
    }
}

fn change(subscription: &Subscription, to: &str) -> SubscriptionLibraryWrite {
    SubscriptionLibraryWrite {
        id: subscription.id.clone(),
        library_id: subscription.library_id.clone(),
        include_explicit: subscription.include_explicit,
        include_manga: subscription.include_manga,
        to_library_id: to.into(),
    }
}

#[test]
fn matching_writes_compare_before_writing_and_conflicts_are_atomic() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let one = store.add(artist("10", "a"), 1).unwrap();
    let two = store.add(artist("20", "b"), 1).unwrap();

    let mut stale = read(&one);
    stale.include_manga = true;
    assert!(matches!(
        store.remove_matching(&stale),
        Err(StoreError::UnknownSubscription)
    ));
    assert!(store.exists(&one.id).unwrap());

    // 异质目标库在同一事务里改完。
    let changed = store
        .set_libraries_matching(&[change(&one, "x"), change(&two, "y")])
        .unwrap();
    assert_eq!(changed.len(), 2);
    let one = store.get(&one.id).unwrap();
    let two = store.get(&two.id).unwrap();
    assert_eq!(
        (one.library_id.as_str(), two.library_id.as_str()),
        ("x", "y")
    );

    // 任意一条期望过期，整批一条都不改：不会出现只回滚前一组的部分结果。
    let mut stale_two = change(&two, "b");
    stale_two.library_id = "z".into();
    assert!(matches!(
        store.set_libraries_matching(&[change(&one, "a"), stale_two]),
        Err(StoreError::UnknownSubscription)
    ));
    assert_eq!(store.get(&one.id).unwrap().library_id, "x");
    assert_eq!(store.get(&two.id).unwrap().library_id, "y");

    store.remove_matching(&read(&one)).unwrap();
    assert!(!store.exists(&one.id).unwrap());
}

/// 记一个从 pixiv 收进 `library_id` 的作品，各页依次记在 `images` 上。
fn receive_work(
    conn: &rusqlite::Connection,
    library_id: &str,
    work_id: &str,
    subscription_id: &str,
    images: &[&str],
) {
    conn.execute(
        "INSERT INTO received_work (library_id, source, work_id, subscription_id, outcome,
                                     explicit, received_at, seen)
         VALUES (?1, 'pixiv', ?2, ?3, 'collected', 0, 1, 0)",
        params![library_id, work_id, subscription_id],
    )
    .unwrap();
    for (page, image_id) in images.iter().enumerate() {
        conn.execute(
            "INSERT INTO received_page (library_id, source, work_id, page, image_id, received_at)
             VALUES (?1, 'pixiv', ?2, ?3, ?4, 1)",
            params![library_id, work_id, page as i64, image_id],
        )
        .unwrap();
    }
}

#[test]
fn old_pages_each_groups_like_one_query_per_subscription() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let one = store.add(artist("10", "new"), 1).unwrap();
    let two = store.add(artist("20", "new"), 1).unwrap();
    {
        let conn = store.conn();
        receive_work(&conn, "old", "1", &one.id, &["a", "b"]);
        receive_work(&conn, "old", "2", &two.id, &["b"]);
        // 已经在现在收进的库里：不算旧库的页。
        receive_work(&conn, "new", "3", &one.id, &["c"]);
    }
    let ids = vec![
        one.id.clone(),
        two.id.clone(),
        one.id.clone(),
        "missing".to_owned(),
    ];
    let each = store.old_pages_each(&ids).unwrap();
    let single: Vec<Vec<OldPage>> = ids
        .iter()
        .map(|id| store.old_pages(std::slice::from_ref(id)).unwrap())
        .collect();
    assert_eq!(each, single);
    assert_eq!(each.iter().map(Vec::len).collect::<Vec<_>>(), [2, 1, 2, 0]);
    assert_eq!(store.old_pages(&ids).unwrap(), each.concat());
}

#[test]
fn batch_receipt_lookups_match_one_query_per_item_across_chunks() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    {
        let mut conn = store.conn();
        let tx = conn.transaction().unwrap();
        // 作品数超过一条查询能绑的参数，每个作品两页；另一个库也收过一个同名作品。
        for n in 0..1000 {
            let (a, b) = (format!("img-{n}-a"), format!("img-{n}-b"));
            receive_work(&tx, "lib", &n.to_string(), "sub", &[a.as_str(), b.as_str()]);
        }
        receive_work(&tx, "other", "0", "sub", &["img-0-a"]);
        tx.commit().unwrap();
    }

    let images: Vec<(String, String)> = (0..1000)
        .flat_map(|n| {
            [
                ("lib".to_owned(), format!("img-{n}-a")),
                ("lib".to_owned(), format!("missing-{n}")),
                ("other".to_owned(), format!("img-{n}-b")),
            ]
        })
        .collect();
    let in_use = store
        .images_in_use(images.iter().map(|(l, i)| (l.as_str(), i.as_str())))
        .unwrap();
    for (library_id, image_id) in &images {
        assert_eq!(
            in_use.contains(&(library_id.clone(), image_id.clone())),
            store.image_in_use(library_id, image_id).unwrap(),
            "{library_id}/{image_id}"
        );
    }
    assert_eq!(in_use.len(), 1000);

    let works: Vec<(String, String)> = (0..1000)
        .map(|n| ("lib".to_owned(), n.to_string()))
        .chain([
            ("lib".to_owned(), "gone".to_owned()),
            ("other".to_owned(), "0".to_owned()),
        ])
        .collect();
    let received = store
        .layers_received(works.iter().map(|(l, w)| (l.as_str(), "pixiv", w.as_str())))
        .unwrap();
    for (library_id, work_id) in &works {
        for image_id in [
            "img-0-a".to_owned(),
            format!("img-{work_id}-a"),
            format!("img-{work_id}-b"),
        ] {
            let layer = (
                library_id.clone(),
                image_id.clone(),
                "pixiv".to_owned(),
                work_id.clone(),
            );
            assert_eq!(
                received.contains(&layer),
                store
                    .layer_received(library_id, &image_id, "pixiv", work_id)
                    .unwrap(),
                "{layer:?}"
            );
        }
    }
    assert_eq!(received.len(), 2001);
}

#[test]
fn subscription_move_upgrades_receipts_and_tracks_shared_images_per_library() {
    let dir = tempfile::tempdir().unwrap();
    {
        let mut old = crate::sqlite::open(dir.path().join(super::FILE)).unwrap();
        super::migrations().to_version(&mut old, 11).unwrap();
        receive_work(&old, "a", "1", "sub", &["shared", "shared"]);
        receive_work(&old, "b", "1", "sub", &["shared", "other"]);
    }
    let store = Store::open(dir.path()).unwrap();
    let lookup = || {
        store
            .images_in_use([
                ("a", "shared"),
                ("a", "other"),
                ("b", "shared"),
                ("b", "other"),
            ])
            .unwrap()
    };
    let mut expected = std::collections::HashSet::from([
        ("a".to_owned(), "shared".to_owned()),
        ("b".to_owned(), "shared".to_owned()),
        ("b".to_owned(), "other".to_owned()),
    ]);
    assert_eq!(lookup(), expected);
    for page in [0, 1] {
        assert_eq!(
            store
                .conn()
                .execute(
                    "DELETE FROM received_page WHERE library_id='a' AND page=?1",
                    [page],
                )
                .unwrap(),
            1
        );
        if page == 1 {
            expected.remove(&("a".to_owned(), "shared".to_owned()));
        }
        assert_eq!(lookup(), expected);
    }
    receive_work(&store.conn(), "a", "2", "sub", &["shared"]);
    expected.insert(("a".to_owned(), "shared".to_owned()));
    assert_eq!(lookup(), expected);
}

#[test]
fn subscription_move_adds_one_covering_index_for_a_full_batch() {
    let mut conn = rusqlite::Connection::open_in_memory().unwrap();
    super::migrations().to_version(&mut conn, 11).unwrap();
    let index_count = |db: &rusqlite::Connection| {
        db.query_row(
            "SELECT count(*) FROM pragma_index_list('received_page')",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
    };
    let before = index_count(&conn);
    super::migrations().to_latest(&mut conn).unwrap();
    assert_eq!(index_count(&conn), before + 1);

    let ids = vec!["?"; 899].join(",");
    let plan = conn
        .prepare(&format!(
            "EXPLAIN QUERY PLAN SELECT DISTINCT image_id FROM received_page
         WHERE library_id = ? AND image_id IN ({ids})",
        ))
        .unwrap()
        .query_map(rusqlite::params_from_iter(0..900), |r| {
            r.get::<_, String>(3)
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
        .join(" ");
    assert!(
        plan.contains("COVERING INDEX received_page_by_image") && plan.contains("image_id=?"),
        "{plan}"
    );
    assert!(!plan.contains("TEMP B-TREE"), "{plan}");
}
