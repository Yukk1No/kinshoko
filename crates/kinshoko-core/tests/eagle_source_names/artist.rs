use super::*;

#[test]
fn eagle_artist_prefixes_set_the_namespace_and_source_name() {
    let cases = [
        ("artist:Alba", TagNamespace::Artist, "Alba", "en"),
        ("ArTiSt：  Brook ", TagNamespace::Artist, "Brook", "en"),
        ("作者:ミカ", TagNamespace::Artist, "ミカ", "ja"),
        ("画师：Dan", TagNamespace::Artist, "Dan", "en"),
        ("绘师:Eve", TagNamespace::Artist, "Eve", "en"),
        ("artist:", TagNamespace::General, "artist:", "en"),
        ("作者：　", TagNamespace::General, "作者：", ZH),
        ("Alba", TagNamespace::General, "Alba", "en"),
    ];
    let dir = tempfile::tempdir().unwrap();
    let inputs = cases.map(|(raw, ..)| [raw]);
    let tags = inputs
        .iter()
        .map(|tags| tags.as_slice())
        .collect::<Vec<_>>();
    let mut fixture = fixture(dir.path(), &tags);
    let library = Library::create(&dir.path().join("kinshoko"), "参考").unwrap();
    let images = import(&library, &fixture);
    let vocab = library.vocabulary().unwrap();

    for ((raw, namespace, name, lang), image) in cases.into_iter().zip(&images) {
        let tags = library.image_tags(image, lang).unwrap().tags;
        assert_eq!(tags.len(), 1, "{raw}");
        let label = &tags[0].tag;
        assert_eq!(
            (label.namespace, label.name.as_str()),
            (namespace, name),
            "{raw}"
        );
        let tag = vocab.tags.iter().find(|tag| tag.id == label.id).unwrap();
        assert_eq!(tag.source_names, [n(lang, name)], "{raw}");
    }

    let artist = library.image_tags(&images[0], "en").unwrap().tags[0]
        .tag
        .id
        .clone();
    let tag = TagRef::Id { id: artist };
    let first_image = &images[..1];
    library
        .edit_tags(first_image, &[TagEdit::Reject { tag: tag.clone() }])
        .unwrap();
    fixture.items[0]["tags"] = json!(["绘师：Alba"]);
    fixture.save_item(0);
    import(&library, &fixture);
    assert!(shown(&library, &images[0], "en").is_empty());
    library
        .edit_tags(first_image, &[TagEdit::Clear { tag }])
        .unwrap();
    assert_eq!(shown(&library, &images[0], "en"), ["Alba"]);
    let alba = library.image_tags(&images[0], "en").unwrap().tags;
    assert_eq!(alba[0].tag.namespace, TagNamespace::Artist);
}

#[test]
fn old_eagle_facts_are_reclassified_using_their_own_raw_item() {
    let dir = tempfile::tempdir().unwrap();
    let mut fixture = fixture(
        dir.path(),
        &[
            &["old Alba"],
            &["old Alba"],
            &["old Brook"],
            &["old Eve"],
            &["old Fern"],
        ],
    );
    let root = dir.path().join("kinshoko");
    let library = Library::create(&root, "参考").unwrap();
    let images = import(&library, &fixture);
    let old_alba = library.image_tags(&images[0], ZH).unwrap().tags[0]
        .tag
        .id
        .clone();
    library
        .set_source_name_lang(&old_alba, "old Alba", "ja")
        .unwrap();
    library
        .edit_tags(
            &[images[1].clone()],
            &[TagEdit::Reject {
                tag: TagRef::Id { id: old_alba },
            }],
        )
        .unwrap();
    let fern = library.image_tags(&images[4], "en").unwrap().tags[0]
        .tag
        .id
        .clone();
    library.rename_tag(&fern, ZH, "我改的名字").unwrap();
    drop(library);

    {
        let conn = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
        // 模拟 24 版留下的普通标签。失去原名的标签不靠别的条目猜回去。
        for (old, raw, indices) in [
            ("old Alba", "ArTiSt：Alba", &[0, 1][..]),
            ("old Brook", "作者:Brook", &[2][..]),
            ("old Eve", "绘师:Eve", &[3][..]),
            ("old Fern", "绘师:Fern", &[4][..]),
        ] {
            if old != "old Brook" {
                conn.execute(
                    "UPDATE tag_source_name SET name = ?1 WHERE name = ?2",
                    [raw, old],
                )
                .unwrap();
            }
            for &i in indices {
                fixture.items[i]["tags"] = json!([raw]);
                fixture.save_item(i);
                conn.execute(
                    "UPDATE source_binding SET raw_item_json = json_set(raw_item_json, '$.tags', json_array(?1)) WHERE image_id = ?2",
                    rusqlite::params![raw, images[i]],
                ).unwrap();
            }
        }
        // 已由人工整理的普通标签还有独立的来源事实。
        conn.execute(
            "INSERT INTO tag_fact (image_id, tag_id, source)
             SELECT image_id, tag_id, 'file' FROM tag_fact WHERE image_id = ?1",
            [&images[3]],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO tag_alias (tag_id, name) SELECT tag_id, 'plain Eve' FROM tag_source_name WHERE name = '绘师:Eve'",
            [],
        ).unwrap();
        conn.execute(
            "UPDATE source_binding SET raw_item_json = json_set(raw_item_json, '$.tags', json_array('绘师:Eve', 'plain Eve')) WHERE image_id = ?1",
            [&images[3]],
        ).unwrap();
        fixture.items[3]["tags"] = json!(["绘师:Eve", "plain Eve"]);
        fixture.save_item(3);
        conn.pragma_update(None, "user_version", 24).unwrap();
    }

    for _ in 0..2 {
        let library = Library::open(&root).unwrap();
        let alba = library.image_tags(&images[0], "en").unwrap().tags;
        assert_eq!(alba.len(), 1);
        assert_eq!(
            (alba[0].tag.namespace, alba[0].tag.name.as_str()),
            (TagNamespace::Artist, "Alba")
        );
        let vocab = library.vocabulary().unwrap();
        let alba_tag = vocab
            .tags
            .iter()
            .find(|tag| tag.id == alba[0].tag.id)
            .unwrap();
        assert_eq!(alba_tag.source_names, [n("ja", "Alba")]);
        assert!(
            library
                .image_tags(&images[1], "en")
                .unwrap()
                .tags
                .is_empty()
        );
        assert_eq!(shown(&library, &images[2], "en"), ["old Brook"]);
        let eve = library.image_tags(&images[3], "en").unwrap().tags;
        assert_eq!(eve.len(), 2);
        assert!(
            eve.iter()
                .any(|tag| tag.tag.namespace == TagNamespace::Artist && tag.tag.name == "Eve")
        );
        assert!(eve.iter().any(|tag| tag.tag.namespace == TagNamespace::General && tag.tag.name == "绘师:Eve"));
        let fern = library.image_tags(&images[4], ZH).unwrap().tags;
        assert_eq!(fern.len(), 1);
        assert_eq!(fern[0].tag.namespace, TagNamespace::General);
        assert_eq!(fern[0].tag.name, "我改的名字");
    }

    let library = Library::open(&root).unwrap();
    let fern = TagRef::Id { id: fern };
    library
        .edit_tags(
            std::slice::from_ref(&images[4]),
            &[TagEdit::Reject { tag: fern.clone() }],
        )
        .unwrap();
    fixture.items[4]["modificationTime"] = json!(1760228119056_i64);
    fixture.save_item(4);
    import(&library, &fixture);
    assert!(shown(&library, &images[4], ZH).is_empty());
    assert!(
        library
            .image_tags(&images[3], "en")
            .unwrap()
            .tags
            .iter()
            .any(|tag| tag.tag.namespace == TagNamespace::Artist)
    );
    library
        .edit_tags(
            std::slice::from_ref(&images[4]),
            &[TagEdit::Clear { tag: fern }],
        )
        .unwrap();
    assert_eq!(shown(&library, &images[4], ZH), ["我改的名字"]);
}
