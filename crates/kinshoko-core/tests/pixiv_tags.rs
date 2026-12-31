//! pixiv 作品标签进库：简体中文译名、热度标记、只有汉字的原文的语言、与内置翻译表精确对齐，
//! 以及已经进库的标签在升级时的修正。

use std::io::Cursor;
use std::path::Path;

use image::RgbaImage;
use kinshoko_core::Library;
use kinshoko_core::library::{
    LocalizedName, SubscriptionPage, TagAlias, TagNamespace, TagTranslations, VocabularyTag,
    WorkTag,
};

fn png(seed: u8) -> Vec<u8> {
    let mut bytes = Vec::new();
    RgbaImage::from_fn(4, 4, |x, y| image::Rgba([seed, x as u8, y as u8, 255]))
        .write_to(&mut Cursor::new(&mut bytes), image::ImageFormat::Png)
        .unwrap();
    bytes
}

fn library(dir: &Path) -> Library {
    let library = Library::create(&dir.join("kinshoko"), "参考").unwrap();
    library.set_safe_mode(false);
    library.use_translations_for_new_tags(TagTranslations::bundled());
    library
}

fn tag(name: &str, translated: Option<&str>) -> WorkTag {
    WorkTag {
        name: name.into(),
        translated_name: translated.map(str::to_owned),
    }
}

fn page(work: &str, author: Option<&str>, tags: Vec<WorkTag>) -> SubscriptionPage {
    SubscriptionPage {
        source: "pixiv".into(),
        work_id: work.into(),
        page: 0,
        original_name: format!("{work}_p0.png"),
        page_url: format!("https://www.pixiv.net/artworks/{work}"),
        author: author.map(str::to_owned),
        tags,
        explicit: false,
        collected_at: 1,
    }
}

fn collect(library: &Library, seed: u8, page: SubscriptionPage) -> String {
    library.import_from_subscription(page, &png(seed)).unwrap()
}

/// 参考图上的一般标签，按 `lang` 显示，排好序。
fn shown(library: &Library, image: &str, lang: &str) -> Vec<String> {
    let mut names: Vec<_> = library
        .image_tags(image, lang)
        .unwrap()
        .tags
        .into_iter()
        .filter(|t| t.tag.namespace == TagNamespace::General)
        .map(|t| t.tag.name)
        .collect();
    names.sort();
    names
}

fn vocabulary_tag(library: &Library, text: &str) -> VocabularyTag {
    let found: Vec<_> = library
        .vocabulary()
        .unwrap()
        .tags
        .into_iter()
        .filter(|t| {
            t.names.iter().any(|n| n.name == text)
                || t.source_names.iter().any(|n| n.name == text)
                || t.aliases.iter().any(|a| a.name == text)
                || t.external.iter().any(|e| e == text)
        })
        .collect();
    assert_eq!(found.len(), 1, "{text}: {found:?}");
    found.into_iter().next().unwrap()
}

fn n(lang: &str, name: &str) -> LocalizedName {
    LocalizedName {
        lang: lang.into(),
        name: name.into(),
    }
}

#[test]
fn translated_names_show_in_chinese_and_originals_in_japanese() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let image = collect(
        &library,
        1,
        page(
            "1",
            Some("伊原木ヨシミの絵師"),
            vec![
                tag("伊原木ヨシミ", Some("伊原木吉美")),
                tag("仕事絵", Some("商业绘图")),
                tag("女の子", None),
                // pixiv 没有中文译名时给英文：不当中文收。
                tag("かいりきベア", Some("Kairiki bear")),
            ],
        ),
    );
    assert_eq!(
        shown(&library, &image, "zh-CN"),
        ["かいりきベア", "伊原木吉美", "商业绘图", "女の子"]
    );
    assert_eq!(
        shown(&library, &image, "ja"),
        ["かいりきベア", "仕事絵", "伊原木ヨシミ", "女の子"]
    );
    let character = vocabulary_tag(&library, "伊原木ヨシミ");
    assert_eq!(
        character.source_names,
        [n("ja", "伊原木ヨシミ"), n("zh-CN", "伊原木吉美")]
    );
    // “絵”是日文新字体：原文是日文。
    assert_eq!(
        vocabulary_tag(&library, "仕事絵").source_names,
        [n("ja", "仕事絵"), n("zh-CN", "商业绘图")]
    );
    assert!(
        vocabulary_tag(&library, "かいりきベア")
            .source_names
            .iter()
            .all(|s| s.name != "Kairiki bear")
    );
    // 作者名不翻译。
    let artist = library
        .image_tags(&image, "zh-CN")
        .unwrap()
        .tags
        .into_iter()
        .find(|t| t.tag.namespace == TagNamespace::Artist)
        .unwrap();
    assert_eq!(artist.tag.name, "伊原木ヨシミの絵師");
}

#[test]
fn collecting_a_work_again_adds_its_translations() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let first = page(
        "1",
        None,
        vec![tag("伊原木ヨシミ", None), tag("仕事", None)],
    );
    let image = collect(&library, 1, first.clone());
    // 以前只有汉字的原文判成了简体中文。
    assert_eq!(shown(&library, &image, "zh-CN"), ["仕事", "伊原木ヨシミ"]);
    assert_eq!(
        vocabulary_tag(&library, "仕事").source_names,
        [n("zh-CN", "仕事")]
    );

    let again = SubscriptionPage {
        tags: vec![
            tag("伊原木ヨシミ", Some("伊原木吉美")),
            tag("仕事", Some("工作")),
        ],
        ..first
    };
    assert_eq!(collect(&library, 1, again), image);
    assert_eq!(shown(&library, &image, "zh-CN"), ["伊原木吉美", "工作"]);
    // 有了不同的中文译名，原文就不再当简体中文。
    assert_eq!(
        vocabulary_tag(&library, "仕事").source_names,
        [n("und", "仕事"), n("zh-CN", "工作")]
    );
}

#[test]
fn collecting_again_refreshes_the_pixiv_translation() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let work = |text| page("1", None, vec![tag("伊原木ヨシミ", Some(text))]);
    let image = collect(&library, 1, work("伊原木吉美"));
    assert_eq!(collect(&library, 1, work("伊原木好美")), image);
    assert_eq!(shown(&library, &image, "zh-CN"), ["伊原木好美"]);
    assert_eq!(shown(&library, &image, "ja"), ["伊原木ヨシミ"]);
    let id = vocabulary_tag(&library, "伊原木好美").id;
    library
        .set_source_name_lang(&id, "伊原木好美", "zh-TW")
        .unwrap();
    collect(&library, 1, work("伊原木佳美"));
    assert_eq!(shown(&library, &image, "zh-TW"), ["伊原木佳美"]);
}

#[test]
fn a_translation_another_tag_already_uses_is_skipped() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let earlier = collect(
        &library,
        1,
        page("1", None, vec![tag("タグA", None), tag("甲标签", None)]),
    );
    // “タグA”的译名恰是另一个标签的叫法：不写，整页照收。
    let image = collect(
        &library,
        2,
        page("2", None, vec![tag("タグA", Some("甲标签"))]),
    );
    assert_eq!(shown(&library, &image, "zh-CN"), ["タグA"]);
    assert_eq!(shown(&library, &earlier, "zh-CN"), ["タグA", "甲标签"]);
}

#[test]
fn a_translation_alone_cannot_join_an_existing_tag() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let earlier = collect(&library, 1, page("1", None, vec![tag("原创角色", None)]));
    let image = collect(
        &library,
        2,
        page("2", None, vec![tag("オリキャラ", Some("原创角色"))]),
    );
    assert_eq!(shown(&library, &image, "zh-CN"), ["オリキャラ"]);
    assert_eq!(shown(&library, &image, "ja"), ["オリキャラ"]);
    assert_ne!(
        library.image_tags(&earlier, "zh-CN").unwrap().tags[0]
            .tag
            .id,
        library.image_tags(&image, "zh-CN").unwrap().tags[0].tag.id
    );
}

#[test]
fn popularity_marks_do_not_become_tags() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let image = collect(
        &library,
        1,
        page(
            "1",
            None,
            vec![
                tag("ブルーアーカイブ10000users入り", Some("蔚蓝档案10000收藏")),
                tag("500users入り", None),
                tag("Fate/GO1000Users入り", None),
                tag("オリジナル", None),
            ],
        ),
    );
    assert_eq!(shown(&library, &image, "zh-CN"), ["オリジナル"]);
    assert!(
        library
            .vocabulary()
            .unwrap()
            .tags
            .iter()
            .flat_map(|t| &t.source_names)
            .all(|s| !s.name.contains("users"))
    );
}

#[test]
fn pixiv_general_tags_do_not_take_work_or_character_externals() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let tags = vec![tag("原神", None), tag("伊原木ヨシミ", Some("伊原木好美"))];
    collect(&library, 1, page("1", None, tags));
    for text in ["原神", "伊原木好美"] {
        let tag = vocabulary_tag(&library, text);
        assert!(tag.external.is_empty());
        assert!(tag.source_names.contains(&n("zh-CN", text)));
    }
}

#[test]
fn exact_builtin_table_names_join_the_unified_tag() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let first = collect(
        &library,
        1,
        page(
            "1",
            None,
            vec![
                tag("large_breasts", None),
                tag("VTuber", Some("虚拟主播")),
                tag("魔女", Some("魔女")),
                // 原文是表中已有的日文别名。
                tag("金髪", Some("金发")),
                // 展示时归一空格，带括号的限定仍是另一个标签。
                tag("Large Breasts", None),
                tag("魔女(原神)", None),
            ],
        ),
    );
    assert_eq!(
        shown(&library, &first, "zh-CN"),
        ["女巫", "巨乳", "虚拟主播", "金发", "魔女(原神)"]
    );
    let witch = vocabulary_tag(&library, "witch");
    assert_eq!(witch.external, ["witch"]);
    assert!(witch.source_names.is_empty(), "{witch:?}");
    assert!(witch.aliases.contains(&TagAlias {
        name: "魔女".into(),
        lang: Some("zh-CN".into()),
    }));
    // 原文与外部名称写法相同：不分语言的别名。
    assert!(
        vocabulary_tag(&library, "large_breasts")
            .aliases
            .contains(&TagAlias {
                name: "large_breasts".into(),
                lang: None,
            })
    );
    // 第二张图的同名标签落到同一个统一标签上，不另建。
    let second = collect(
        &library,
        2,
        page(
            "2",
            None,
            vec![tag("large_breasts", None), tag("魔女", None)],
        ),
    );
    assert_eq!(shown(&library, &second, "zh-CN"), ["女巫", "巨乳"]);
    assert_eq!(vocabulary_tag(&library, "large_breasts").count, 2);
    assert_eq!(vocabulary_tag(&library, "witch").count, 2);
}

#[test]
fn an_external_that_belongs_to_an_artist_is_not_aligned() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let first = collect(&library, 1, page("1", Some("某画师"), Vec::new()));
    let artist = library.image_tags(&first, "zh-CN").unwrap().tags[0]
        .tag
        .id
        .clone();
    library.add_tag_external(&artist, "ninja").unwrap();
    let image = collect(&library, 2, page("2", None, vec![tag("忍者", None)]));
    let general = library.image_tags(&image, "zh-CN").unwrap().tags;
    assert_eq!(general.len(), 1);
    assert_eq!(general[0].tag.namespace, TagNamespace::General);
    assert_eq!(general[0].tag.name, "忍者");
    assert_ne!(general[0].tag.id, artist);
}

#[test]
fn subscription_import_corrects_earlier_pixiv_tags_on_upgrade() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("kinshoko");
    let image;
    let other;
    {
        let library = library(dir.path());
        other = collect(&library, 2, page("2", None, vec![tag("巨乳", None)]));
        image = collect(
            &library,
            1,
            page(
                "1",
                None,
                vec![
                    tag("鳴潮", None),
                    tag("金髪", None),
                    tag("原神", None),
                    tag("占位热度", None),
                    tag("复用热度", None),
                    tag("别名热度", None),
                    tag("alias-only", None),
                    tag("占位巨乳", None),
                    tag("占位魔女", None),
                ],
            ),
        );
    }
    {
        // 退回 v30 标签修复前的 v29：热度标记进了库；只有汉字的原文都记成简体中文；与翻译表写法相同的标签另建了
        // 一个（其中 large_breasts 的统一标签已经有了，魔女的还没有）。
        let conn = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
        conn.execute_batch(
            "UPDATE tag_source_name SET lang = 'zh-CN' WHERE source = 'pixiv';
             UPDATE tag_source_name SET name = 'オリジナル10000users入り' WHERE name = '占位热度';
             UPDATE tag_source_name SET source = 'eagle', name = '10000users入り'
                WHERE name = '复用热度';
             INSERT INTO tag_alias (tag_id, name, lang)
                SELECT tag_id, '500users入り', NULL FROM tag_source_name WHERE name = '别名热度';
             INSERT INTO tag_alias (tag_id, name, lang)
                SELECT tag_id, '7500users入り', NULL FROM tag_source_name WHERE name = 'alias-only';
             DELETE FROM tag_source_name WHERE name = 'alias-only';
             UPDATE tag_source_name SET name = 'large_breasts', lang = 'en' WHERE name = '占位巨乳';
             UPDATE tag_source_name SET name = '魔女' WHERE name = '占位魔女';
             INSERT INTO tag_source_name (tag_id, name, lang, source)
             SELECT tag_id, 'Eagle witch', 'en', 'eagle' FROM tag_source_name WHERE name = '魔女';
             PRAGMA user_version = 29;",
        )
        .unwrap();
    }

    let library = Library::open(&root).unwrap();
    library.set_safe_mode(false);
    assert_eq!(
        shown(&library, &image, "zh-CN"),
        ["别名热度", "原神", "女巫", "巨乳", "金发", "鳴潮"]
    );
    assert_eq!(
        vocabulary_tag(&library, "鳴潮").source_names,
        [n("und", "鳴潮")]
    );
    assert_eq!(vocabulary_tag(&library, "金髪").external, ["blonde_hair"]);
    assert_eq!(
        vocabulary_tag(&library, "原神").source_names,
        [n("zh-CN", "原神")]
    );
    // 并进已有的统一标签：两张图是同一个标签。
    let breasts = vocabulary_tag(&library, "large_breasts");
    assert_eq!(breasts.external, ["large_breasts"]);
    assert_eq!(breasts.count, 2);
    assert_eq!(shown(&library, &other, "zh-CN"), ["巨乳"]);
    let witch = vocabulary_tag(&library, "魔女");
    assert_eq!(witch.external, ["witch"]);
    assert_eq!(witch.source_names, [n("en", "Eagle witch")]);
    let bindings = library.tag_definition_dependencies().unwrap();
    assert!(bindings.iter().any(|binding| {
        let definition = &binding.definition;
        definition.external.iter().any(|e| e.name == "witch")
            && definition.default_names.contains(&n("zh-CN", "女巫"))
    }));
}

#[test]
fn subscription_import_preserves_shared_pixiv_facts_on_upgrade() {
    check_v24_upgrade(false);
}

#[test]
fn subscription_import_preserves_shared_pixiv_facts_with_popularity_alias() {
    check_v24_upgrade(true);
}

fn check_v24_upgrade(with_alias: bool) {
    use kinshoko_core::DeviceLibraries;
    use kinshoko_core::library::{TagEdit, TagRef};
    use rusqlite::Connection;

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("kinshoko");
    let db = || Connection::open(root.join("library.sqlite")).unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let lib = device.create(&root, "Library").unwrap();
    lib.set_safe_mode(false);
    let registration = device.libraries()[0].clone();
    let manual = collect(&lib, 1, page("1", None, vec![]));
    lib.edit_tags(
        std::slice::from_ref(&manual),
        &[TagEdit::Add {
            tag: TagRef::Named {
                namespace: TagNamespace::General,
                name: "白".into(),
                lang: "zh-CN".into(),
            },
        }],
    )
    .unwrap();
    let white = vocabulary_tag(&lib, "白").id;
    if with_alias {
        lib.add_tag_alias(
            &white,
            &TagAlias {
                name: "白500users入り".into(),
                lang: None,
            },
        )
        .unwrap();
    }
    let first = collect(
        &lib,
        2,
        page(
            "42",
            None,
            vec![
                tag("白", None),
                tag("mark-placeholder", None),
                tag("Q版练习", None),
            ],
        ),
    );
    let second = collect(&lib, 3, page("43", None, vec![tag("白", None)]));
    let practice = vocabulary_tag(&lib, "Q版练习").id;
    let mark = vocabulary_tag(&lib, "mark-placeholder").id;
    lib.set_source_name_lang(&practice, "Q版练习", "zh-CN")
        .unwrap();
    drop(lib);
    drop(device);

    let version = |conn: &Connection| {
        conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap()
    };
    let latest = version(&db());
    // v24 kept reused originals as aliases and imported popularity marks verbatim.
    db().execute_batch(
        "INSERT INTO tag_alias(tag_id, name, lang)
             SELECT tag_id, name, NULL FROM tag_source_name WHERE name='白';
         DELETE FROM tag_source_name WHERE name='白';
         UPDATE tag_source_name SET name='5000users入り', lang='ja' WHERE name='mark-placeholder';
         DROP TABLE eagle_smart_folder;
         DROP TABLE smart_folder;
         PRAGMA user_version=24;
         CREATE TRIGGER interrupt_upgrade BEFORE UPDATE ON vocabulary_revision
         WHEN NOT EXISTS (SELECT 1 FROM tag_fact f JOIN tag_source_name n USING(tag_id)
                          WHERE f.source='pixiv:42' AND n.name='5000users入り')
         BEGIN SELECT RAISE(ABORT, 'interrupt popularity cleanup'); END;",
    )
    .unwrap();
    let check = |conn: Connection, expect_mark: bool| {
        assert_eq!(version(&conn), if expect_mark { 24 } else { latest });
        let mut fact = conn
            .prepare("SELECT 1 FROM tag_fact WHERE image_id=?1 AND source=?2 AND tag_id=?3")
            .unwrap();
        assert!(fact.exists([&first, "pixiv:42", &white]).unwrap());
        assert!(fact.exists([&second, "pixiv:43", &white]).unwrap());
        assert!(fact.exists([&first, "pixiv:42", &practice]).unwrap());
        assert_eq!(
            fact.exists([&first, "pixiv:42", &mark]).unwrap(),
            expect_mark
        );
    };
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    assert!(device.restore_last_opened().unwrap().is_none());
    check(db(), true);
    assert!(device.upgrade_registered(&registration).is_err());
    check(db(), true);
    db().execute_batch("DROP TRIGGER interrupt_upgrade")
        .unwrap();
    let backup = device.upgrade_registered(&registration).unwrap().unwrap();
    check(Connection::open(backup).unwrap(), true);
    assert!(device.upgrade_registered(&registration).unwrap().is_none());
    drop(device);
    let reopen = || {
        let lib = Library::open(&root).unwrap();
        lib.set_safe_mode(false);
        assert_eq!(lib.info().id, registration.id);
        check(db(), false);
        assert_eq!(shown(&lib, &manual, "zh-CN"), ["白"]);
        assert_eq!(shown(&lib, &first, "zh-CN"), ["Q版练习", "白"]);
        assert_eq!(shown(&lib, &second, "zh-CN"), ["白"]);
        assert_eq!(
            vocabulary_tag(&lib, "Q版练习").source_names,
            [n("zh-CN", "Q版练习")]
        );
        lib.vocabulary_revision().unwrap()
    };
    let revision = reopen();
    assert_eq!(reopen(), revision);
    // Exercise step 30 again on the already cleaned fixture.
    db().pragma_update(None, "user_version", 29).unwrap();
    assert_eq!(reopen(), revision);
}

#[test]
fn v29_smart_folder_follows_the_pixiv_merge_through_sharing() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("kinshoko");
    let old = {
        let library = library(dir.path());
        collect(&library, 1, page("1", None, vec![tag("巨乳", None)]));
        collect(&library, 2, page("2", None, vec![tag("占位巨乳", None)]));
        vocabulary_tag(&library, "占位巨乳").id
    };
    let query = |id: &str| {
        serde_json::json!({
            "version": 1, "exact": false,
            "conditions": [
                {"negate": false, "any": [{"kind": "tag", "id": id, "dismissed": [id]}]},
                {"negate": true, "any": [
                    {"kind": "tag", "id": id, "dismissed": []},
                    {"kind": "text", "text": "test", "dismissed": [id]}
                ]}
            ]
        })
    };
    {
        let db = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
        db.execute_batch(
            "UPDATE tag_source_name SET name='large_breasts', lang='en' WHERE name='占位巨乳';
             PRAGMA user_version=29;",
        )
        .unwrap();
        db.execute(
            "INSERT INTO smart_folder(id,name,ord,query,created_at) VALUES('s','Saved',0,?1,1)",
            [query(&old).to_string()],
        )
        .unwrap();
    }
    let library = Library::open(&root).unwrap();
    let check = |current: &Library| {
        current.set_safe_mode(false);
        let tag = vocabulary_tag(current, "large_breasts");
        assert_eq!(tag.count, 2);
        let folder = current.smart_folders().unwrap().pop().unwrap();
        assert!(folder.invalid_references.is_empty());
        let raw: String = rusqlite::Connection::open(current.info().root.join("library.sqlite"))
            .unwrap()
            .query_row("SELECT query FROM smart_folder", [], |row| row.get(0))
            .unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&raw).unwrap(),
            query(&tag.id)
        );
    };
    check(&library);

    let package = dir.path().join("share.ksk");
    library
        .export_share_package(
            &package,
            Default::default(),
            None,
            &[],
            Default::default(),
            &mut |_| Ok(()),
        )
        .unwrap();
    let copy = Library::create(&dir.path().join("copy"), "Copy").unwrap();
    kinshoko_core::library::import_share_package(&package, &copy, None, &mut |_| Ok(())).unwrap();
    check(&copy);
}

#[path = "pixiv_tags/identity.rs"]
mod identity;
