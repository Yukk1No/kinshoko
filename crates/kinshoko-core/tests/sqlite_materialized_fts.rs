use kinshoko_core::Library;
use kinshoko_core::library::{
    BrowseQuery, BrowseScope, ImageEdit, RestoreProvenance, SafeModeScope,
};
use kinshoko_core::search::{Condition, ConditionTree, Term, fold};
use rusqlite::{Connection, functions::FunctionFlags};

fn same_rows(conn: &Connection, left: &str, right: &str) {
    for (a, b) in [(left, right), (right, left)] {
        let different: bool = conn
            .query_row(&format!("SELECT EXISTS ({a} EXCEPT {b})"), [], |row| {
                row.get(0)
            })
            .unwrap();
        assert!(!different, "{a} EXCEPT {b}");
    }
}

const IMAGES: &str =
    "INSERT INTO image (id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
     VALUES ('a','a',1,'png','a',1,1,1,'ＡＢＣ猫と犬',0),('b','b',1,'png','b',1,1,1,'other',0)";

fn check_materialized(conn: &Connection) {
    same_rows(
        conn,
        "SELECT * FROM effective_tag_mat",
        "SELECT * FROM effective_tag",
    );
    let rank = |col: &str| {
        format!(
            "CASE {col} WHEN 'general' THEN 0 WHEN 'sensitive' THEN 1 WHEN 'questionable' THEN 2 WHEN 'explicit' THEN 3 END"
        )
    };
    let reference = format!(
        "SELECT id, coalesce({}, (SELECT max({}) FROM rating_fact WHERE image_id=image.id)) FROM image",
        rank("rating_manual"),
        rank("rating"),
    );
    same_rows(conn, "SELECT id,effective_rank FROM image", &reference);
}

#[test]
fn source_replacement_decisions_rollback_and_snapshot_remain_equivalent() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("library");
    let library = Library::create(&root, "source").unwrap();
    let conn = Connection::open(root.join("library.sqlite")).unwrap();
    conn.execute_batch(IMAGES).unwrap();
    conn.execute_batch("INSERT INTO tag VALUES ('t','general',0),('u','artist',0)")
        .unwrap();
    for sql in [
        "INSERT INTO tag_fact VALUES ('a','t','A',NULL),('a','t','B',NULL)",
        "DELETE FROM tag_fact WHERE source='A'",
        "INSERT INTO tag_decision VALUES ('a','t','reject',0),('b','u','conflict',0)",
        "UPDATE tag_decision SET decision='add' WHERE image_id='a'",
        "UPDATE tag_fact SET image_id='b',tag_id='u'",
        "UPDATE tag_decision SET tag_id='t',decision='reject' WHERE image_id='b'",
        "INSERT INTO rating_fact VALUES ('a','A','sensitive',NULL),('a','B','explicit',NULL)",
        "UPDATE image SET rating_manual='general' WHERE id='a'",
        "UPDATE rating_fact SET image_id='b',rating='questionable' WHERE source='B'",
        "UPDATE image SET rating_manual=NULL",
        "BEGIN; DELETE FROM tag_decision; DELETE FROM rating_fact",
        "ROLLBACK",
        "DELETE FROM tag_fact; DELETE FROM tag_decision; DELETE FROM rating_fact",
        "UPDATE image SET deleted_at=1 WHERE id='b'",
        "DELETE FROM image WHERE id='b'",
    ] {
        conn.execute_batch(sql).unwrap();
        check_materialized(&conn);
    }
    conn.execute_batch(
        "UPDATE image SET sha256='ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb';
         INSERT INTO rating_fact VALUES ('a','A','sensitive',NULL);
         INSERT INTO tag_decision VALUES ('a','t','conflict',0);",
    ).unwrap();
    let copy = Library::snapshot_at(&root, &library.info().id, &dir.path().join("copy")).unwrap();
    check_materialized(&Connection::open(&copy.database).unwrap());
    let restored = Library::restore_at(
        &copy.database,
        &dir.path().join("restored"),
        "copy",
        &RestoreProvenance {
            old_library_id: library.info().id.clone(),
            backup_id: "snapshot".into(),
            restored_at: 1,
        },
        &mut |_, path| std::fs::write(path, b"a"),
    )
    .unwrap();
    check_materialized(&Connection::open(restored.root.join("library.sqlite")).unwrap());
    let originals: Vec<_> = copy.originals.iter().map(|dep| dep.file.clone()).collect();
    let checked =
        Library::check_restored(&restored.root, &restored.id, &originals, &copy.curation).unwrap();
    assert!(
        checked.curation_problems.is_empty(),
        "{:?}",
        checked.curation_problems
    );
    assert!(checked.original_problems.is_empty());
}

fn search(library: &Library, text: &str, negate: bool) -> Vec<String> {
    library
        .browse(&BrowseQuery {
            scope: BrowseScope::All,
            conditions: ConditionTree {
                conditions: vec![Condition {
                    negate,
                    any: vec![Term::Text {
                        text: text.into(),
                        tags: vec![],
                        similar: vec![],
                        ratings: vec![],
                    }],
                }],
            },
            limit: 100,
            thumbnail_px: 64,
            cursor: None,
            sort: None,
        })
        .unwrap()
        .cards
        .into_iter()
        .map(|card| card.id)
        .collect()
}

fn check_search(library: &Library, conn: &Connection) {
    for needle in [
        "",
        "猫",
        "ＡＢ",
        "ＢＣ猫",
        "猫と犬",
        "%_\"",
        "single",
        "nourl",
        "mixend",
        "after",
        "ffi",
        "οςx",
        "οσx",
        "i\u{307}z",
        "犬\n猫",
        "b\0c",
        "absent",
    ] {
        conn.execute("DELETE FROM expected", []).unwrap();
        conn.execute(
            "INSERT INTO expected SELECT id FROM image WHERE kinshoko_contains(original_name,?1)
             OR kinshoko_contains(coalesce(note_manual,''),?1)
             OR EXISTS (SELECT 1 FROM image_source s WHERE s.image_id=image.id AND (
                 kinshoko_contains(coalesce(s.note,''),?1) OR kinshoko_contains(coalesce(s.url,''),?1)
                 OR (s.source<>'file' AND kinshoko_contains(s.location,?1))))",
            [fold(needle)],
        ).unwrap();
        for negate in [false, true] {
            conn.execute("DELETE FROM actual", []).unwrap();
            for id in search(library, needle, negate) {
                conn.execute("INSERT INTO actual VALUES (?1)", [id])
                    .unwrap();
            }
            let reference = if negate {
                "SELECT id FROM image WHERE id NOT IN (SELECT id FROM expected)"
            } else {
                "SELECT id FROM expected"
            };
            same_rows(conn, "SELECT id FROM actual", reference);
        }
    }
}

#[test]
fn trigram_and_unindexed_external_writes_match_the_exact_search() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("library");
    let library = Library::create(&root, "source").unwrap();
    let conn = Connection::open(root.join("library.sqlite")).unwrap();
    conn.execute_batch(IMAGES).unwrap();
    conn.execute_batch(
        "UPDATE image SET note_manual='prefix%_\"mix' WHERE id='a';
         INSERT INTO image_source (image_id,source,location,note,url,recorded_at)
         VALUES ('a','file','nourl','end','single',1), ('b','remote','remote','other',NULL,1),
                ('b','x','x','犬',NULL,1), ('b','y','y','猫',NULL,1);
         CREATE TEMP TABLE expected(id TEXT PRIMARY KEY);
         CREATE TEMP TABLE actual(id TEXT PRIMARY KEY);",
    )
    .unwrap();
    conn.execute(
        "UPDATE image SET note_manual=?1 WHERE id='b'",
        ["b\0c-after ﬃ ΟΣx İZ"],
    )
    .unwrap();
    conn.create_scalar_function("kinshoko_contains", 2, FunctionFlags::SQLITE_UTF8, |ctx| {
        Ok(fold(ctx.get_raw(0).as_str()?).contains(ctx.get_raw(1).as_str()?))
    })
    .unwrap();
    check_search(&library, &conn);
    drop(library);
    let library = Library::open(&root).unwrap();
    let indexed: i64 = conn
        .query_row("SELECT count(*) FROM image_fts('\"bc猫\"')", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(indexed, 1);
    conn.execute("UPDATE image SET note_manual='external' WHERE id='a'", [])
        .unwrap();
    library
        .edit(
            &["a".into()],
            &[ImageEdit::SetNote {
                text: "index immediately %_\"mix".into(),
            }],
        )
        .unwrap();
    let visible: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM image_fts('immediately')) AND NOT EXISTS(SELECT 1 FROM image_fts_dirty)",
        [], |r| r.get(0),
    ).unwrap();
    assert!(visible);
    check_search(&library, &conn);
    conn.execute_batch(
        "UPDATE image_source SET image_id='b', note='猫と犬' WHERE source='file';
                        UPDATE image SET original_name='renamed' WHERE id='a';",
    )
    .unwrap();
    check_search(&library, &conn);
}

#[test]
fn legacy_read_only_library_uses_facts_until_atomic_backfill() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("library");
    let library = Library::create(&root, "source").unwrap();
    let id = library.info().id.clone();
    drop(library);
    let conn = Connection::open(root.join("library.sqlite")).unwrap();
    let triggers: Vec<String> = conn
        .prepare(
            "SELECT name FROM sqlite_schema WHERE type='trigger' AND
         (name GLOB 'fts_*' OR name GLOB 'mat_*' OR name GLOB 'rank_*')",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for trigger in triggers {
        conn.execute_batch(&format!("DROP TRIGGER {trigger}"))
            .unwrap();
    }
    conn.execute_batch(
        "DROP VIEW refresh_tag; DROP VIEW rank_from_facts;
         DROP TABLE effective_tag_mat; DROP TABLE image_fts; DROP TABLE image_fts_dirty;
         DROP INDEX image_rank; DROP INDEX image_scope_id; DROP INDEX failed_tagging_image;
         ALTER TABLE image DROP COLUMN effective_rank;",
    )
    .unwrap();
    conn.execute_batch(IMAGES).unwrap();
    conn.execute_batch(
        "INSERT INTO tag VALUES ('t','general',0);
                        INSERT INTO tag_fact VALUES ('a','t','A',NULL);
                        INSERT INTO rating_fact VALUES ('a','A','questionable',NULL)",
    )
    .unwrap();
    let detached = Library::open_read_only(&root, &id).unwrap();
    detached.set_safe_mode(true);
    detached
        .set_safe_mode_scope(SafeModeScope::Questionable)
        .unwrap();
    assert!(search(&detached, "猫と犬", false).is_empty());
    detached
        .set_safe_mode_scope(SafeModeScope::Explicit)
        .unwrap();
    assert_eq!(search(&detached, "猫と犬", false), ["a"]);
    let tables: i64 = conn
        .query_row(
            "SELECT count(*) FROM sqlite_schema WHERE name='image_fts'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(tables, 0);
    let upgraded = Library::open(&root).unwrap();
    check_materialized(&conn);
    upgraded.set_safe_mode(true);
    upgraded
        .set_safe_mode_scope(SafeModeScope::Questionable)
        .unwrap();
    assert!(search(&upgraded, "猫と犬", false).is_empty());
    conn.execute("DELETE FROM rating_fact", []).unwrap();
    assert_eq!(search(&upgraded, "猫と犬", false), ["a"]);
}

#[test]
fn folder_compound_and_negated_failed_status_follow_the_device_scope() {
    use kinshoko_core::library::{ContentRating, TagLabel, TagNamespace};
    use kinshoko_core::search::RatingLabel;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("library");
    let library = Library::create(&root, "source").unwrap();
    let conn = Connection::open(root.join("library.sqlite")).unwrap();
    conn.execute_batch(IMAGES).unwrap();
    conn.execute_batch(
        "INSERT INTO tag VALUES ('t','general',0);
         INSERT INTO tag_decision VALUES ('b','t','conflict',0);
         INSERT INTO rating_fact VALUES ('b','model','sensitive',NULL);
         INSERT INTO folder VALUES ('f','test',NULL,0,0);
         INSERT INTO folder_member VALUES ('f','a',0),('f','b',0);
         INSERT INTO tagging_state (image_id,source,status,at) VALUES ('a','model','failed',0);",
    )
    .unwrap();
    let compound = Term::Text {
        text: "猫と犬".into(),
        similar: vec![],
        tags: vec![TagLabel {
            id: "t".into(),
            namespace: TagNamespace::General,
            name: "tag".into(),
            untranslated: false,
            has_external: false,
        }],
        ratings: vec![RatingLabel {
            ratings: vec![ContentRating::Sensitive],
            r18: false,
        }],
    };
    let mut query = BrowseQuery {
        scope: BrowseScope::Folder { id: "f".into() },
        conditions: ConditionTree {
            conditions: vec![
                Condition {
                    negate: false,
                    any: vec![compound],
                },
                Condition {
                    negate: true,
                    any: vec![Term::TaggingUnfinished],
                },
            ],
        },
        cursor: None,
        limit: 100,
        thumbnail_px: 64,
        sort: None,
    };
    library.set_safe_mode(true);
    library
        .set_safe_mode_scope(SafeModeScope::Questionable)
        .unwrap();
    assert_eq!(library.browse(&query).unwrap().cards[0].id, "b");
    library
        .set_safe_mode_scope(SafeModeScope::Sensitive)
        .unwrap();
    assert_eq!(library.browse(&query).unwrap().total, 0);
    query.conditions.conditions[1].negate = false;
    assert_eq!(library.browse(&query).unwrap().cards[0].id, "a");
    conn.execute("DELETE FROM folder_member WHERE image_id='a'", [])
        .unwrap();
    assert_eq!(library.browse(&query).unwrap().total, 0);
}
