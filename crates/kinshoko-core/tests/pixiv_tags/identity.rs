use super::*;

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
    assert_eq!(before.len(), 3);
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
    let restored = shown(&lib, &id, "zh-CN");
    assert!(restored.contains(&"鸣潮".to_string()));
    assert!(restored.contains(&"碧蓝档案".to_string()));
    assert!(restored.contains(&"鸣潮同人".to_string()));
}

#[test]
fn automatic_aliases_share_one_label_without_merging_homonyms() {
    use kinshoko_core::library::{FactSource, SourceTag, TagRef};
    let dir = tempfile::tempdir().unwrap();
    let lib = library(dir.path());
    let id = collect(
        &lib,
        1,
        page(
            "1",
            None,
            vec![
                tag("吟霖", None),
                tag("赤髪", None),
                tag("红发", None),
                tag("タグA", Some("重名")),
                tag("タグB", Some("重名")),
            ],
        ),
    );
    assert_eq!(shown(&lib, &id, "zh-CN").len(), 4);
    let model = FactSource::model("pixai-v1.0");
    let facts = [
        (TagNamespace::Character, "yinlin_(wuthering_waves)"),
        (TagNamespace::General, "red_hair"),
    ]
    .map(|(namespace, name)| SourceTag {
        tag: TagRef::External {
            namespace,
            name: name.into(),
        },
        score: Some(0.8),
    });
    lib.replace_source_tags(&model, &id, &facts).unwrap();
    let tags = lib.image_tags(&id, "zh-CN").unwrap();
    assert_eq!(tags.tags.len(), 4, "{tags:?}");
    assert_eq!(
        tags.tags
            .iter()
            .find(|t| t.tag.namespace == TagNamespace::Character)
            .unwrap()
            .origins
            .len(),
        2
    );
    assert_eq!(vocabulary_tag(&lib, "red_hair").count, 1);
}

#[test]
fn red_hair_never_absorbs_a_character_nickname() {
    use kinshoko_core::library::{FactSource, SourceTag, TagRef};
    let dir = tempfile::tempdir().unwrap();
    let lib = library(dir.path());
    let id = collect(
        &lib,
        1,
        page("9", None, vec![tag("红发", None), tag("赤髪", None)]),
    );
    lib.replace_source_tags(
        &FactSource::model("pixai"),
        &id,
        &[SourceTag {
            tag: TagRef::External {
                namespace: TagNamespace::Character,
                name: "shanks_(one_piece)".into(),
            },
            score: None,
        }],
    )
    .unwrap();
    let image = lib.image_tags(&id, "zh-CN").unwrap();
    assert_eq!(image.tags.len(), 2, "{image:?}");
    assert_eq!(shown(&lib, &id, "zh-CN"), ["红发"]);
    assert!(
        image
            .tags
            .iter()
            .any(|item| item.tag.namespace == TagNamespace::Character && item.tag.name == "香克斯")
    );
}

#[test]
fn manual_rejection_and_clear_survive_replacing_either_automatic_layer() {
    use kinshoko_core::library::{FactSource, SourceTag, TagEdit, TagRef};
    let dir = tempfile::tempdir().unwrap();
    let lib = library(dir.path());
    let id = collect(&lib, 1, page("17", None, vec![tag("鳴潮", None)]));
    let work = TagRef::External {
        namespace: TagNamespace::Work,
        name: "wuthering_waves".into(),
    };
    let model = FactSource::model("pixai");
    let facts = [SourceTag {
        tag: work.clone(),
        score: Some(0.83),
    }];
    lib.replace_source_tags(&model, &id, &facts).unwrap();
    lib.edit_tags(
        std::slice::from_ref(&id),
        &[TagEdit::Reject { tag: work.clone() }],
    )
    .unwrap();
    lib.replace_source_tags(&model, &id, &facts).unwrap();
    assert_eq!(
        collect(&lib, 1, page("17", None, vec![tag("鳴潮", None)])),
        id
    );
    assert_eq!(shown(&lib, &id, "zh-CN"), ["鳴潮"]);
    assert_eq!(lib.image_tags(&id, "zh-CN").unwrap().rejected.len(), 1);
    lib.edit_tags(std::slice::from_ref(&id), &[TagEdit::Clear { tag: work }])
        .unwrap();
    assert!(shown(&lib, &id, "zh-CN").is_empty());
    lib.replace_source_tags(&model, &id, &[]).unwrap();
    assert_eq!(shown(&lib, &id, "zh-CN"), ["鳴潮"]);
}
