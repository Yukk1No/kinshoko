use kinshoko_core::Library;
use kinshoko_core::library::{BrowseQuery, BrowseScope};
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
    let copy = Library::snapshot_at(&root, &library.info().id, &dir.path().join("copy")).unwrap();
    check_materialized(&Connection::open(&copy.database).unwrap());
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
         VALUES ('a','file','nourl','end','single',1), ('b','remote','remote','other',NULL,1);
         CREATE TEMP TABLE expected(id TEXT PRIMARY KEY);
         CREATE TEMP TABLE actual(id TEXT PRIMARY KEY);",
    )
    .unwrap();
    conn.execute(
        "UPDATE image SET note_manual=?1 WHERE id='b'",
        ["b\0c-after"],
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
    check_search(&library, &conn);
    conn.execute_batch(
        "UPDATE image_source SET image_id='b', note='猫と犬' WHERE source='file';
                        UPDATE image SET original_name='renamed' WHERE id='a';",
    )
    .unwrap();
    check_search(&library, &conn);
}
