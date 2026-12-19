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
fn a_new_tag_whose_translation_names_an_existing_tag_joins_it() {
    let dir = tempfile::tempdir().unwrap();
    let library = library(dir.path());
    let earlier = collect(&library, 1, page("1", None, vec![tag("原创角色", None)]));
    let image = collect(
        &library,
        2,
        page("2", None, vec![tag("オリキャラ", Some("原创角色"))]),
    );
    assert_eq!(shown(&library, &image, "zh-CN"), ["原创角色"]);
    assert_eq!(shown(&library, &image, "ja"), ["オリキャラ"]);
    assert_eq!(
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
                // 原文不在表里，译名在。
                tag("金髪", Some("金发")),
                // 只做精确匹配：不规范化、不去括号。
                tag("Large Breasts", None),
                tag("魔女(原神)", None),
            ],
        ),
    );
    assert_eq!(
        shown(&library, &first, "zh-CN"),
        [
            "Large Breasts",
            "女巫",
            "巨乳",
            "虚拟主播",
            "金发",
            "魔女(原神)"
        ]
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
fn earlier_pixiv_tags_are_corrected_on_upgrade() {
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
                    tag("占位巨乳", None),
                    tag("占位魔女", None),
                ],
            ),
        );
    }
    {
        // 退回上一版：热度标记进了库；只有汉字的原文都记成简体中文；与翻译表写法相同的标签另建了
        // 一个（其中 large_breasts 的统一标签已经有了，魔女的还没有）。
        let conn = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        conn.execute_batch(&format!(
            "UPDATE tag_source_name SET lang = 'zh-CN' WHERE source = 'pixiv';
             UPDATE tag_source_name SET name = 'オリジナル10000users入り' WHERE name = '占位热度';
             UPDATE tag_source_name SET source = 'eagle', name = '10000users入り'
                WHERE name = '复用热度';
             INSERT INTO tag_alias (tag_id, name, lang)
                SELECT tag_id, '500users入り', NULL FROM tag_source_name WHERE name = '别名热度';
             UPDATE tag_source_name SET name = 'large_breasts', lang = 'en' WHERE name = '占位巨乳';
             UPDATE tag_source_name SET name = '魔女' WHERE name = '占位魔女';
             INSERT INTO tag_source_name (tag_id, name, lang, source)
             SELECT tag_id, 'Eagle witch', 'en', 'eagle' FROM tag_source_name WHERE name = '魔女';
             PRAGMA user_version = {};",
            version - 1
        ))
        .unwrap();
    }

    let library = Library::open(&root).unwrap();
    library.set_safe_mode(false);
    assert_eq!(
        shown(&library, &image, "zh-CN"),
        ["原神", "女巫", "巨乳", "金髪", "鳴潮"]
    );
    assert_eq!(
        vocabulary_tag(&library, "鳴潮").source_names,
        [n("und", "鳴潮")]
    );
    assert_eq!(
        vocabulary_tag(&library, "金髪").source_names,
        [n("ja", "金髪")]
    );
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
fn recognized_work_hides_only_duplicate_pixiv_tags_even_after_reopening() {
    use kinshoko_core::library::{FactSource, SourceTag, TagEdit, TagRef};
    let dir = tempfile::tempdir().unwrap();
    let lib = library(dir.path());
    let id = collect(
        &lib,
        1,
        page(
            "151658629",
            None,
            vec![
                tag("WutheringWaves", None),
                tag("鳴潮", None),
                tag("鸣潮", None),
                tag("wuThering  WaVes", None),
                tag("碧蓝档案", None),
                tag("鸣潮同人", None),
            ],
        ),
    );
    let before = shown(&lib, &id, "zh-CN");
    assert_eq!(before.len(), 6);
    let manual = vocabulary_tag(&lib, "鸣潮").id;
    let model = FactSource::model("pixai-v1.0");
    let works = ["wuthering_waves", "blue_archive"].map(|name| SourceTag {
        tag: TagRef::External {
            namespace: TagNamespace::Work,
            name: name.into(),
        },
        score: Some(0.9),
    });
    for _ in 0..2 {
        lib.replace_source_tags(&model, &id, &works).unwrap();
        assert_eq!(shown(&lib, &id, "zh-CN"), ["鸣潮同人"]);
    }
    drop(lib);
    let lib = Library::open(&dir.path().join("kinshoko")).unwrap();
    lib.set_safe_mode(false);
    lib.use_translations_for_new_tags(TagTranslations::bundled());
    assert_eq!(shown(&lib, &id, "ja"), ["鸣潮同人"]);
    let tags = lib.image_tags(&id, "zh-CN").unwrap();
    assert_eq!(
        tags.tags
            .iter()
            .filter(|t| t.tag.namespace == TagNamespace::Work)
            .count(),
        2
    );
    let search = kinshoko_core::search::Search::new(
        &lib.vocabulary().unwrap(),
        &kinshoko_core::approx::BuiltinApproxTable::default(),
    );
    assert!(
        search
            .candidates("鸣潮", "zh-CN", 10)
            .iter()
            .any(|c| c.tag.id == manual && c.count == 1)
    );
    let mut ambiguous = TagTranslations::bundled();
    ambiguous
        .entries
        .push(kinshoko_core::library::TagTranslation {
            namespace: TagNamespace::Work,
            external: "another_work".into(),
            names: [("en".into(), "Wuthering Waves".into())].into(),
            aliases: vec![],
        });
    lib.use_translations_for_new_tags(ambiguous);
    assert_eq!(
        shown(&lib, &id, "zh-CN"),
        ["WutheringWaves", "wuThering  WaVes", "鸣潮同人"]
    );
    lib.use_translations_for_new_tags(TagTranslations::bundled());
    lib.edit_tags(
        std::slice::from_ref(&id),
        &[TagEdit::Add {
            tag: TagRef::Id { id: manual },
        }],
    )
    .unwrap();
    assert_eq!(shown(&lib, &id, "zh-CN"), ["鸣潮", "鸣潮同人"]);
    lib.replace_source_tags(&model, &id, &[]).unwrap();
    assert_eq!(shown(&lib, &id, "zh-CN"), before);
}
