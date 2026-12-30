//! Direct file imports are undoable for the lifetime of their receipt and writer.
//! TEMP keeps ownership out of backups. Triggers catch edits even if the user
//! undoes them again, without treating background tagging as a manual edit.
use super::{Error, Library, SaveDestination, capture_move, save};
use rusqlite::{Connection, params};
use std::collections::HashSet;

#[derive(Default, Debug, serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportUndoResult {
    pub undone_count: u32,
    pub skipped_count: u32,
    /// Sealed images are excluded from both counts.
    pub private_summary: bool,
}

pub(super) fn install(conn: &mut Connection) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute_batch(
        "CREATE TEMP TABLE IF NOT EXISTS import_active(task TEXT PRIMARY KEY);
         CREATE TEMP TABLE IF NOT EXISTS import_undo(
           task TEXT, image_id TEXT, created INTEGER, prior INTEGER, version INTEGER,
           touched INTEGER DEFAULT 0, PRIMARY KEY(task,image_id));
         CREATE INDEX IF NOT EXISTS temp.import_undo_image ON import_undo(image_id);",
    )?;
    // Only the importing transaction may add more sources for its own duplicates.
    for (table, column, events) in [
        (
            "image",
            "id",
            &[
                "UPDATE OF deleted_at,note_manual,rating_manual,previous_image_id",
                "DELETE",
            ][..],
        ),
        ("folder_member", "image_id", &["INSERT", "UPDATE", "DELETE"]),
        (
            "folder_decision",
            "image_id",
            &["INSERT", "UPDATE", "DELETE"],
        ),
        ("tag_decision", "image_id", &["INSERT", "UPDATE", "DELETE"]),
        ("image_source", "image_id", &["INSERT", "UPDATE", "DELETE"]),
        ("collect_placement", "image_id", &["INSERT"]),
    ] {
        for (i, event) in events.iter().enumerate() {
            let row = if *event == "INSERT" { "NEW" } else { "OLD" };
            tx.execute_batch(&format!(
                "CREATE TEMP TRIGGER IF NOT EXISTS watch_import_{table}_{i} AFTER {event} ON main.{table}
                 BEGIN UPDATE import_undo SET touched=1 WHERE image_id={row}.{column}
                 AND task NOT IN (SELECT task FROM import_active); END;"
            ))?;
        }
    }
    tx.commit()
}

// Called immediately before save::assign, inside the item's savepoint.
pub(super) fn record(
    conn: &Connection,
    task: &str,
    folder: &str,
    id: &str,
    created: bool,
) -> rusqlite::Result<()> {
    conn.prepare_cached(
        "INSERT OR IGNORE INTO temp.import_undo(task,image_id,created,prior,version)
         SELECT ?1,?2,?3,(SELECT member FROM folder_decision WHERE folder_id=?4 AND image_id=?2),
                (SELECT data_version FROM pragma_data_version)
         FROM image WHERE id=?2 AND deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM folder_member WHERE folder_id=?4 AND image_id=?2)",
    )?
    .execute(params![task, id, created, folder])?;
    Ok(())
}

fn reserved(tx: &Connection, ids: &[String]) -> Result<bool, Error> {
    match capture_move::require_unreserved(tx, ids) {
        Ok(()) => Ok(false),
        Err(Error::CaptureMoveConflict) => Ok(true),
        Err(error) => Err(error),
    }
}

impl Library {
    pub(crate) fn forget_import(&self, task: String) -> Result<(), Error> {
        self.inner
            .writer
            .run(move |conn| conn.execute("DELETE FROM temp.import_undo WHERE task=?1", [task]))?;
        Ok(())
    }

    pub(crate) fn undo_import(
        &self,
        destination: &SaveDestination,
        task: String,
        used: HashSet<String>,
        visible: impl Fn(&str) -> bool + Send + 'static,
    ) -> Result<ImportUndoResult, Error> {
        save::validate_library(&self.inner, destination)?;
        let folder = destination.folder_id.clone().ok_or(Error::UnknownFolder)?;
        let lens = self.inner.lens_filter();
        let authority = self.inner.write_revoked.clone();
        self.inner.commit(move |tx, effects| {
            save::validate_authority(&authority)?;
            // Another connection bypasses TEMP triggers. Fail closed if one
            // committed since this row was recorded on the writer.
            let rows = tx
                .prepare_cached(&format!(
                    "SELECT u.image_id,u.created,u.prior,
                 image.id IS NOT NULL, NOT ({lens}),
                 u.touched=0 AND u.version=(SELECT data_version FROM pragma_data_version)
                 AND image.deleted_at IS NULL AND EXISTS (
                    SELECT 1 FROM folder_member WHERE folder_id=?2 AND image_id=u.image_id)
                 FROM temp.import_undo u LEFT JOIN image ON image.id=u.image_id WHERE u.task=?1"
                ))?
                .query_map(params![task, folder], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, bool>(1)?,
                        r.get::<_, Option<bool>>(2)?,
                        r.get::<_, bool>(3)?,
                        r.get::<_, bool>(4)?,
                        r.get::<_, bool>(5)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            let mut result = ImportUndoResult::default();
            let mut changed = Vec::new();
            for (id, created, prior, exists, sealed, eligible) in rows {
                if exists && (sealed || !visible(&id)) {
                    result.private_summary = true;
                    continue;
                }
                if !eligible || used.contains(&id) || reserved(tx, std::slice::from_ref(&id))? {
                    result.skipped_count += 1;
                    continue;
                }
                tx.prepare_cached("DELETE FROM folder_member WHERE folder_id=?1 AND image_id=?2")?
                    .execute(params![folder, id])?;
                if let Some(member) = prior {
                    tx.prepare_cached(
                        "UPDATE folder_decision SET member=?3 WHERE folder_id=?1 AND image_id=?2",
                    )?
                    .execute(params![folder, id, member])?;
                } else {
                    tx.prepare_cached(
                        "DELETE FROM folder_decision WHERE folder_id=?1 AND image_id=?2",
                    )?
                    .execute(params![folder, id])?;
                }
                if created {
                    tx.prepare_cached(
                        "UPDATE image SET deleted_at=?1, eagle_initial_trash=0 WHERE id=?2",
                    )?
                    .execute(params![super::now_ms(), id])?;
                    effects.vocabulary();
                }
                changed.push(id);
            }
            tx.execute("DELETE FROM temp.import_undo WHERE task=?1", [task])?;
            if !changed.is_empty() {
                result.undone_count = changed.len() as u32;
                effects.list_stale();
                effects.images(changed);
            }
            save::validate_authority(&authority)?;
            Ok(result)
        })
    }
}
