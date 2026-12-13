use super::*;

#[test]
fn upgrading_drops_model_artist_facts_but_keeps_other_sources_and_decisions() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("lib");
    let (library, image) = library_with_image(&root);
    drop(library);
    {
        let conn = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
        for (tag, namespace) in [
            ("guess", "artist"),
            ("manual", "artist"),
            ("sourced", "artist"),
            ("rejected", "artist"),
            ("general", "general"),
        ] {
            conn.execute(
                "INSERT INTO tag (id, namespace, created_at) VALUES (?1, ?2, 0)",
                [tag, namespace],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO tag_name (tag_id, lang, name) VALUES (?1, 'en', ?1)",
                [tag],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO tag_fact (image_id, tag_id, source, score) VALUES (?1, ?2, ?3, 0.9)",
                rusqlite::params![image, tag, model().as_str()],
            )
            .unwrap();
        }
        conn.execute(
            "INSERT INTO tag_fact (image_id, tag_id, source) VALUES (?1, 'sourced', 'pixiv:1')",
            [&image],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO tag_decision (image_id, tag_id, decision, decided_at) VALUES
            (?1, 'manual', 'add', 0), (?1, 'rejected', 'reject', 0)",
            [&image],
        )
        .unwrap();
        conn.pragma_update(None, "user_version", 25).unwrap();
    }

    let library = Library::open(&root).unwrap();
    let tags = library.image_tags(&image, "en").unwrap();
    assert_eq!(tags.rejected[0].id, "rejected");
    let origins = tags
        .tags
        .into_iter()
        .map(|tag| (tag.tag.id, tag.origins))
        .collect::<std::collections::BTreeMap<_, _>>();
    assert_eq!(origins.len(), 3);
    assert_eq!(origins["manual"], [TagOrigin::Manual]);
    assert_eq!(
        origins["sourced"],
        [TagOrigin::Source {
            source: "pixiv:1".into(),
            score: None
        }]
    );
    assert_eq!(
        origins["general"],
        [TagOrigin::Source {
            source: model().as_str().into(),
            score: Some(0.9)
        }]
    );
}

#[test]
fn a_model_result_cannot_attach_to_an_existing_artist_identity() {
    let dir = tempfile::tempdir().unwrap();
    let (library, image) = library_with_image(&dir.path().join("lib"));
    library
        .edit_tags(
            std::slice::from_ref(&image),
            &[TagEdit::Add {
                tag: TagRef::External {
                    namespace: TagNamespace::Artist,
                    name: "shared_external".into(),
                },
            }],
        )
        .unwrap();
    library
        .commit_tagging_result(
            &model(),
            &image,
            &TaggingResult {
                tags: ["shared_external", "blue_eyes"]
                    .map(|name| SourceTag {
                        tag: external(name),
                        score: Some(0.9),
                    })
                    .into_iter()
                    .collect(),
                rating: None,
            },
        )
        .unwrap();

    let tags = library.image_tags(&image, "en").unwrap().tags;
    assert_eq!(tags.len(), 2);
    let artist = tags
        .iter()
        .find(|tag| tag.tag.namespace == TagNamespace::Artist)
        .unwrap();
    assert_eq!(artist.origins, [TagOrigin::Manual]);
}
