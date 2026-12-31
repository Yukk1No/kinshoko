use super::{BrowseScope, Error, Library};
use crate::search::{ConditionTree, Term, fold};
use std::collections::BTreeSet;

// A narrower literal cannot add images to the previous result. Bound the
// number of SQL variables and the amount of state retained per library.
const MAX_CANDIDATES: usize = 512;

pub(super) struct TextMatches {
    data_version: i64,
    scope: BrowseScope,
    needle: String,
    ids: BTreeSet<String>,
}

pub(super) fn literal(tree: &ConditionTree) -> Option<String> {
    let [condition] = tree.conditions.as_slice() else {
        return None;
    };
    let [
        Term::Text {
            text,
            tags,
            similar,
            ratings,
        },
    ] = condition.any.as_slice()
    else {
        return None;
    };
    (!condition.negate
        && tags.is_empty()
        && similar.is_empty()
        && ratings.is_empty()
        && !text.is_empty())
    .then(|| fold(text))
}

// One ASCII token per adjacent pair of folded Unicode scalars. The separator
// cannot occur in hex, and punctuation in the input never reaches MATCH.
fn append_pairs(out: &mut String, text: &str) {
    use std::fmt::Write;
    let mut chars = text.chars();
    let Some(mut left) = chars.next() else { return };
    for right in chars {
        write!(out, "{:x}g{:x} ", left as u32, right as u32).unwrap();
        left = right;
    }
}

pub(super) fn bigram_token(needle: &str) -> Option<String> {
    if needle.contains('\0') || needle.chars().take(3).count() != 2 {
        return None;
    }
    let mut token = String::new();
    append_pairs(&mut token, needle);
    Some(token)
}

/// The permanent triggers need no extension functions. On this writer a TEMP
/// trigger consumes a dirty row in the initiating transaction. A plain SQL
/// writer leaves it visible to searches; the next writable open catches up.
pub(super) fn index_writer(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    use rusqlite::functions::FunctionFlags;
    conn.create_scalar_function(
        "kinshoko_fold",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let text = ctx.get_raw(0).as_str()?;
            // FTS must also index text following a NUL. Queries containing
            // a NUL bypass MATCH, and all candidates get checked on the original.
            Ok(fold(text).replace('\0', " "))
        },
    )?;
    conn.create_scalar_function(
        "kinshoko_pairs",
        5,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let mut pairs = String::new();
            for i in 0..ctx.len() {
                if let Some(text) = ctx.get_raw(i).as_str_or_null()? {
                    append_pairs(&mut pairs, text);
                }
            }
            Ok(pairs)
        },
    )?;
    conn.execute_batch(
        "CREATE TEMP VIEW search_document AS
         SELECT seq, kinshoko_fold(original_name) AS name,
                kinshoko_fold(coalesce(note_manual,'')) AS note,
                (SELECT group_concat(kinshoko_fold(s.note), char(10)) FROM image_source s
                 WHERE s.image_id=image.id AND s.note IS NOT NULL) AS notes,
                (SELECT group_concat(kinshoko_fold(s.url), char(10)) FROM image_source s
                 WHERE s.image_id=image.id AND s.url IS NOT NULL) AS urls,
                (SELECT group_concat(kinshoko_fold(s.location), char(10)) FROM image_source s
                 WHERE s.image_id=image.id AND s.source<>'file') AS locations
         FROM main.image;

         DELETE FROM image_fts WHERE rowid IN (SELECT seq FROM image_fts_dirty);
         INSERT INTO image_fts(rowid,original_name,note_manual,source_notes,source_urls,source_locations)
             SELECT d.* FROM image_fts_dirty q CROSS JOIN search_document d WHERE d.seq=q.seq;
         DELETE FROM image_fts_dirty;

         DELETE FROM image_bigram WHERE rowid IN (SELECT seq FROM image_bigram_dirty);
         INSERT INTO image_bigram(rowid,pairs)
             SELECT d.seq, kinshoko_pairs(d.name,d.note,d.notes,d.urls,d.locations)
             FROM image_bigram_dirty q CROSS JOIN search_document d WHERE d.seq=q.seq;
         DELETE FROM image_bigram_dirty;

         -- Share one source lookup and fold per field on normal writes.
         CREATE TEMP TRIGGER index_document INSTEAD OF INSERT ON search_document BEGIN
             INSERT INTO image_fts(rowid,original_name,note_manual,source_notes,source_urls,source_locations)
                 VALUES(NEW.seq,NEW.name,NEW.note,NEW.notes,NEW.urls,NEW.locations);
             INSERT INTO image_bigram(rowid,pairs)
                 VALUES(NEW.seq,kinshoko_pairs(NEW.name,NEW.note,NEW.notes,NEW.urls,NEW.locations));
         END;

         -- The previous change to this seq may have come from a plain SQL writer.
         CREATE TEMP TRIGGER claim_dirty_image BEFORE INSERT ON main.image_fts_dirty BEGIN
             DELETE FROM image_fts_dirty WHERE seq=NEW.seq;
         END;
         CREATE TEMP TRIGGER index_changed_image AFTER INSERT ON main.image_fts_dirty BEGIN
             DELETE FROM image_fts WHERE rowid=NEW.seq;
             DELETE FROM image_bigram WHERE rowid=NEW.seq;
             INSERT INTO search_document SELECT * FROM search_document WHERE seq=NEW.seq;
             DELETE FROM image_bigram_dirty WHERE seq=NEW.seq;
             DELETE FROM image_fts_dirty WHERE seq=NEW.seq;
         END;",
    )
}

impl Library {
    pub(super) fn refine_text(
        &self,
        scope: &BrowseScope,
        tree: &ConditionTree,
        needle: String,
    ) -> Result<BTreeSet<String>, Error> {
        // SQLite's data_version belongs to a single reader. Read the version,
        // candidate IDs and their updated fields in the same transaction.
        let mut conn = self.inner.readers.first();
        let tx = conn.transaction()?;
        let version = tx.query_row("PRAGMA data_version", [], |row| row.get(0))?;
        let mut saved = self
            .inner
            .text_matches
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let candidates = saved
            .as_ref()
            .filter(|last| {
                last.data_version == version
                    && last.scope == *scope
                    && needle.contains(&last.needle)
            })
            .map(|last| &last.ids);
        let ids = Self::read_matches(&tx, scope, tree, candidates)?;
        *saved = (ids.len() <= MAX_CANDIDATES).then(|| TextMatches {
            data_version: version,
            scope: scope.clone(),
            needle,
            ids: ids.clone(),
        });
        Ok(ids)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::filter;
    use crate::search::Condition;
    use rusqlite::{Connection, functions::FunctionFlags};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn whole_library_literal_visits_source_rows_once_and_preserves_the_matching_fields() {
        let conn = Connection::open_in_memory().unwrap();
        filter::register(&conn).unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let counted = Arc::clone(&calls);
        conn.create_scalar_function("visit", 1, FunctionFlags::SQLITE_UTF8, move |ctx| {
            counted.fetch_add(1, Ordering::Relaxed);
            ctx.get::<String>(0)
        })
        .unwrap();
        conn.execute_batch(
            "CREATE TABLE image(id TEXT PRIMARY KEY, original_name TEXT, note_manual TEXT, deleted_at INTEGER);
             CREATE TABLE records(id TEXT, source TEXT, location TEXT, url TEXT, note TEXT);
             CREATE VIEW image_source AS SELECT visit(id) AS image_id,source,location,url,note FROM records;
             WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<48)
             INSERT INTO image SELECT printf('i%d',i),'sample',NULL,NULL FROM n;
             UPDATE image SET original_name='ＢＬＵＥ' WHERE id='i1';
             UPDATE image SET note_manual='blue note' WHERE id='i2';
             UPDATE image SET deleted_at=1 WHERE id='i7';
             INSERT INTO records VALUES
                ('i3','file','ignore','blue-url',NULL),('i4','file','ignore',NULL,'blue'),
                ('i5','remote','blue',NULL,NULL),('i5','remote','blue',NULL,NULL),
                ('i6','file','blue',NULL,NULL),('i7','remote','blue',NULL,NULL);",
        )
        .unwrap();
        let query = ConditionTree {
            conditions: vec![Condition {
                negate: false,
                any: vec![Term::Text {
                    text: "blue".into(),
                    tags: vec![],
                    similar: vec![],
                    ratings: vec![],
                }],
            }],
        };
        let hits = Library::read_matches(&conn, &BrowseScope::All, &query, None).unwrap();
        let expected = BTreeSet::from(["i1", "i2", "i3", "i4", "i5"].map(String::from));
        assert_eq!(hits, expected);
        let visits = calls.load(Ordering::Relaxed);
        assert!(visits <= 6, "visited source identities {visits} times");
    }
}

#[cfg(test)]
mod search_bigram {
    use super::*;
    use crate::library::{filter, store};
    use rusqlite::{Connection, StatementStatus, functions::FunctionFlags, params_from_iter};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn query(db: &Connection, text: &str, indexed: bool) -> BTreeSet<String> {
        let mut args = Vec::new();
        let predicate = if indexed {
            filter::whole_library_text(db, fold(text), &mut args).unwrap()
        } else {
            filter::candidate_text(fold(text), &mut args)
        };
        let sql = format!("SELECT id FROM image WHERE deleted_at IS NULL AND {predicate}");
        db.prepare(&sql)
            .unwrap()
            .query_map(params_from_iter(&args), |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    fn seed(db: &Connection, count: i64) {
        db.execute(
            "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?1)
             INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
             SELECT i,i,1,'png',i,1,1,1,'sample-'||i,0 FROM n", [count]
        ).unwrap();
    }

    #[test]
    fn rare_pair_only_rechecks_candidates_and_common_pair_scans() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::create_db(&dir.path().join("test.db"), "test").unwrap();
        seed(&db, 1000);
        db.execute_batch("UPDATE image SET original_name='sample-XY' WHERE seq%250=0")
            .unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let seen = calls.clone();
        db.create_scalar_function(
            "kinshoko_contains",
            2,
            FunctionFlags::SQLITE_UTF8,
            move |ctx| {
                seen.fetch_add(1, Ordering::Relaxed);
                Ok(fold(ctx.get_raw(0).as_str()?).contains(ctx.get_raw(1).as_str()?))
            },
        )
        .unwrap();
        let mut args = Vec::new();
        let rare = filter::whole_library_text(&db, "xy".into(), &mut args).unwrap();
        let sql = format!("SELECT id FROM image WHERE deleted_at IS NULL AND {rare}");
        let mut stmt = db.prepare(&sql).unwrap();
        let hits = stmt
            .query_map(params_from_iter(&args), |r| r.get::<_, String>(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(hits.len(), 4);
        assert_eq!(calls.load(Ordering::Relaxed), 4);
        // An IN membership test on every live image can also make just four
        // exact checks. Bound SQLite work to catch that plan as well.
        let steps = stmt.get_status(StatementStatus::VmStep);
        assert!(steps < 1000, "{steps} VM steps");
        args.clear();
        let common = filter::whole_library_text(&db, "sa".into(), &mut args).unwrap();
        assert!(!common.contains("image_bigram"));
        assert_eq!(query(&db, "sa", true).len(), 1000);
    }

    #[test]
    fn search_writer_folds_once_and_skips_file_locations() {
        let dir = tempfile::tempdir().unwrap();
        let db = store::create_db(&dir.path().join("test.db"), "test").unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let seen = calls.clone();
        db.create_scalar_function("kinshoko_fold", 1, FunctionFlags::SQLITE_UTF8, move |ctx| {
            seen.fetch_add(1, Ordering::Relaxed);
            Ok(fold(ctx.get_raw(0).as_str()?))
        })
        .unwrap();
        seed(&db, 10);
        // Each name and manual note is folded once for both indexes.
        assert_eq!(calls.load(Ordering::Relaxed), 20);
        db.execute_batch(
            "INSERT INTO image_source(image_id,source,location,recorded_at)
             SELECT id,'file','local',0 FROM image;
             UPDATE image SET original_name=original_name;",
        )
        .unwrap();
        assert_eq!(calls.load(Ordering::Relaxed), 20);
        db.execute_batch("UPDATE image_source SET note='xy' WHERE image_id='1'")
            .unwrap();
        assert_eq!(calls.load(Ordering::Relaxed), 23);
        assert_eq!(
            db.query_row("SELECT count(*) FROM image_bigram_dirty", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    fn compare(db: &Connection) {
        for text in [
            "A\u{590f}",
            "xy",
            "x",
            "xyz",
            "\0x",
            "x\0",
            "x ",
            "z\n",
            "😀!",
            "\"",
            "\"*",
            "qz",
        ] {
            assert_eq!(query(db, text, true), query(db, text, false), "{text:?}");
        }
    }

    #[test]
    fn search_fields_dirty_writes_and_read_only_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.db");
        let db = store::create_db(&path, "test").unwrap();
        seed(&db, 100);
        db.execute(
            "UPDATE image SET original_name=?1 WHERE seq=1",
            ["pre\u{ff21}\u{590f}\0xyz"],
        )
        .unwrap();
        db.execute_batch(
            "UPDATE image SET note_manual='xy😀!' WHERE seq=2;
             UPDATE image SET original_name='x',note_manual='y' WHERE seq=3;
             UPDATE image SET original_name='xy',deleted_at=1 WHERE seq=4;
             UPDATE image SET note_manual='x'||char(0)||'z' WHERE seq=5;
             INSERT INTO image_source(image_id,source,location,note,url,recorded_at) VALUES
             ('6','file','xy',NULL,NULL,0),
             ('7','file','p','xy',NULL,0),
             ('8','file','p',NULL,'XY',0),
             ('9','remote','xy',NULL,NULL,0),
             ('10','remote','p','z','\"*',0),
             ('10','remote','q','xy',NULL,0);",
        )
        .unwrap();
        let read = store::inspect_db(&path).unwrap();
        filter::register(&read).unwrap();
        read.pragma_update(None, "query_only", true).unwrap();
        compare(&read);
        assert_eq!(
            query(&read, "xy", true),
            BTreeSet::from(["1", "2", "7", "8", "9", "10"].map(String::from))
        );
        db.execute_batch(
            "BEGIN; DELETE FROM image WHERE seq=2; ROLLBACK;
             DELETE FROM image WHERE seq=1;
             UPDATE image SET deleted_at=NULL WHERE seq=4;
             DELETE FROM image_source WHERE image_id='7';",
        )
        .unwrap();
        compare(&read);
        drop(db);
        let external = Connection::open(&path).unwrap();
        external
            .execute_batch(
                "UPDATE image SET note_manual='qz' WHERE seq=11;
                 UPDATE image_source SET url='qz' WHERE image_id='8'",
            )
            .unwrap();
        compare(&read);
        // A pre-bigram writer knows only about the trigram queue.
        external
            .execute_batch("DELETE FROM image_fts_dirty")
            .unwrap();
        assert_eq!(query(&read, "qz", true).len(), 2);
        let writer = store::open_db(&path).unwrap();
        compare(&read);
        assert_eq!(
            writer
                .query_row("SELECT count(*) FROM image_bigram_dirty", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        drop(writer);
        external.execute_batch("DROP TRIGGER fts_bigram_dirty; DROP TABLE image_bigram; DROP TABLE image_bigram_dirty;").unwrap();
        compare(&read);
        let _writer = store::open_db(&path).unwrap();
        compare(&read);
    }

    // Manual A/B for the scan cutoff. Keep noisy wall-clock assertions out of CI.
    #[test]
    #[ignore = "100k synthetic library"]
    fn search_pair_costs() {
        use std::time::Instant;
        let dir = tempfile::tempdir().unwrap();
        let db = store::create_db(&dir.path().join("bench.db"), "bench").unwrap();
        filter::register(&db).unwrap();
        let now = Instant::now();
        seed(&db, 100_000);
        eprintln!("seed: {:?}", now.elapsed());
        // One high seq forces the indexed plan even at 100% for this A/B.
        // The normal cutoff is tested on dense sequences above.
        db.execute_batch(
            "INSERT INTO image_source(image_id,source,location,recorded_at)
             SELECT id,'remote','location-'||id,0 FROM image;
             UPDATE image SET original_name=CASE
                 WHEN seq<=100 THEN 'abcdexy'
                 WHEN seq<=10000 THEN 'abcde'
                 WHEN seq<=25000 THEN 'abcd'
                 WHEN seq<=50000 THEN 'abc'
                 WHEN seq<=75000 THEN 'ab'
                 ELSE 'a' END || '!!' || id;
             INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
             VALUES(300000,'extra','extra',1,'png','extra',1,1,1,'-',0)"
        ).unwrap();
        for needle in ["xy", "de", "cd", "bc", "ab", "!!"] {
            let mut indexed = Vec::new();
            let mut scanned = Vec::new();
            for _ in 0..5 {
                let start = Instant::now();
                let actual = query(&db, needle, true);
                indexed.push(start.elapsed());
                let start = Instant::now();
                let expected = db
                    .prepare(
                        "SELECT id FROM image WHERE deleted_at IS NULL AND
                     (kinshoko_contains(original_name,?1) OR
                     (note_manual IS NOT NULL AND kinshoko_contains(note_manual,?1)) OR
                     id IN (SELECT image_id FROM image_source s WHERE
                     (s.note IS NOT NULL AND kinshoko_contains(s.note,?1)) OR
                     (s.url IS NOT NULL AND kinshoko_contains(s.url,?1)) OR
                     (s.source<>'file' AND kinshoko_contains(s.location,?1))))",
                    )
                    .unwrap()
                    .query_map([needle], |r| r.get(0))
                    .unwrap()
                    .collect::<Result<BTreeSet<String>, _>>()
                    .unwrap();
                scanned.push(start.elapsed());
                assert_eq!(actual, expected);
            }
            indexed.sort();
            scanned.sort();
            eprintln!("{needle} indexed {:?} scan {:?}", indexed[2], scanned[2]);
        }
    }
}
