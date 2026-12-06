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

         -- The previous change to this seq may have come from a plain SQL writer.
         CREATE TEMP TRIGGER claim_dirty_image BEFORE INSERT ON main.image_fts_dirty BEGIN
             DELETE FROM image_fts_dirty WHERE seq=NEW.seq;
         END;
         CREATE TEMP TRIGGER index_changed_image AFTER INSERT ON main.image_fts_dirty BEGIN
             DELETE FROM image_fts WHERE rowid=NEW.seq;
             INSERT INTO image_fts(rowid,original_name,note_manual,source_notes,source_urls,source_locations)
                 SELECT * FROM search_document WHERE seq=NEW.seq;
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
