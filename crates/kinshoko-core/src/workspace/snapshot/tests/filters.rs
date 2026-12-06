use super::*;

fn seed(library: &crate::Library, peer: bool) {
    let conn =
        rusqlite::Connection::open(library.info().root.join(crate::library::DB_FILE)).unwrap();
    conn.execute_batch(
        "INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         VALUES (1,'a','shared',1,'png','a',2,2,1,'a',10),
                (2,'b','local',1,'png','b',2,2,1,'b',20),
                (3,'c','unrated',1,'png','c',2,2,1,'c',15),
                (4,'d','deleted',1,'png','d',2,2,1,'d',5);
         UPDATE image SET rating_manual='general' WHERE id IN ('a','b');
         UPDATE image SET deleted_at=1 WHERE id='d';
         INSERT INTO image_source(image_id,source,location,recorded_at)
         VALUES ('a','pixiv:7','url#p1',0),('b','pixiv:7','url#p0',0);",
    ).unwrap();
    if peer {
        conn.execute_batch(
            "UPDATE image SET rating_manual='explicit', imported_at=30 WHERE id='a';
             UPDATE image SET sha256='peer-only' WHERE id='b';
             INSERT INTO tagging_state(image_id,source,status,at) VALUES('b','m1','failed',0),('b','m2','failed',0);"
        ).unwrap();
    }
}

#[test]
fn compact_pages_match_sql_for_stacks_duplicates_seals_and_unrated_images() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    seed(&a, false);
    seed(&b, true);
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let rating = |ratings| Term::Rating {
        rating: crate::search::RatingLabel {
            ratings,
            r18: false,
        },
    };
    for (term, negate) in [
        (rating(vec![ContentRating::General]), false),
        (
            rating(vec![ContentRating::General, ContentRating::Explicit]),
            false,
        ),
        (rating(vec![]), false),
        (Term::TaggingUnfinished, true),
    ] {
        for stacked in [true, false] {
            for safe in [true, false] {
                let mut q = ordinary();
                q.limit = 1;
                q.stack_sets = stacked;
                q.conditions.conditions.push(Condition {
                    any: vec![term.clone()],
                    negate,
                });
                let mut reference = q.clone();
                // AND NOT(false) forces the general SQL path with the same members.
                reference.conditions.conditions.push(Condition {
                    any: vec![],
                    negate: true,
                });
                loop {
                    let got = workspace.browse(&device, &mut catalog, &q, safe).unwrap();
                    let expected = workspace
                        .browse(&device, &mut catalog, &reference, safe)
                        .unwrap();
                    assert_eq!(
                        (got.cards, got.total, got.images),
                        (expected.cards, expected.total, expected.images)
                    );
                    assert_eq!(got.next_cursor.is_some(), expected.next_cursor.is_some());
                    q.cursor = got.next_cursor;
                    reference.cursor = expected.next_cursor;
                    if q.cursor.is_none() {
                        break;
                    }
                }
            }
        }
    }
}

#[test]
fn a_grading_change_patches_membership_and_preserves_frozen_results() {
    use crate::library::provider::MatchIds;
    let dir = tempfile::tempdir().unwrap();
    let lib = crate::Library::create(&dir.path().join("lib"), "A").unwrap();
    seed(&lib, false);
    let db = rusqlite::Connection::open(lib.info().root.join(crate::library::DB_FILE)).unwrap();
    let tree = ConditionTree {
        conditions: vec![Condition {
            negate: false,
            any: vec![Term::Rating {
                rating: crate::search::RatingLabel {
                    ratings: vec![ContentRating::General],
                    r18: false,
                },
            }],
        }],
    };
    lib.provider_snapshot().unwrap();
    let matches = || lib.tracked_matches(&BrowseScope::All, &tree).unwrap();
    let before = matches();
    assert!(matches!(before.ids.as_ref(), MatchIds::Rated { .. }));
    assert_eq!(before.ids.len(), 2);
    db.execute(
        "UPDATE image SET rating_manual='sensitive' WHERE id='a'",
        [],
    )
    .unwrap();
    let after = matches();
    assert!(matches!(after.ids.as_ref(), MatchIds::Rated { .. }));
    assert!(before.ids.contains("a"));
    assert!(!after.ids.contains("a"));
    assert_ne!(before.fingerprint, after.fingerprint);
    db.execute("UPDATE image SET note_manual='changed' WHERE id='b'", [])
        .unwrap();
    assert_eq!(matches().fingerprint, after.fingerprint);
    db.execute("UPDATE image SET deleted_at=1 WHERE id='b'", [])
        .unwrap();
    assert_eq!(matches().ids.len(), 0);
}
