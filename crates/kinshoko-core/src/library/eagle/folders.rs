//! Eagle 文件夹与本库文件夹的对应。

use super::*;

/// 这个来源的 Eagle 文件夹在本库对应的文件夹。
pub(super) fn local_folder(
    conn: &rusqlite::Connection,
    source_id: &str,
    external_id: &str,
) -> Result<Option<String>, Error> {
    Ok(conn
        .prepare_cached(
            "SELECT folder_id FROM eagle_folder WHERE source_id = ?1 AND external_id = ?2",
        )?
        .query_row(params![source_id, external_id], |r| r.get(0))
        .optional()?)
}

// One indexed lookup per requested id, in one statement. Preserve missing slots.
pub(super) fn mapped_folders(
    conn: &rusqlite::Connection,
    source: &str,
    ids: &[impl serde::Serialize],
) -> rusqlite::Result<Vec<Option<String>>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let ids = serde_json::to_string(ids)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    conn.prepare_cached(
        "SELECT f.folder_id FROM json_each(?2) j LEFT JOIN eagle_folder f
         ON f.source_id = ?1 AND f.external_id = j.value ORDER BY j.key",
    )?
    .query_map([source, &ids], |r| r.get(0))?
    .collect()
}

impl LibraryMetadata {
    // Parents precede their children, including folders removed locally.
    pub(super) fn hierarchy(&self) -> Vec<(&Folder, Option<&str>)> {
        fn visit<'a>(
            folders: &'a [Folder],
            parent: Option<&'a str>,
            out: &mut Vec<(&'a Folder, Option<&'a str>)>,
        ) {
            for folder in folders {
                out.push((folder, parent));
                visit(&folder.children, Some(&folder.id), out);
            }
        }
        let mut out = Vec::new();
        visit(&self.folders, None, &mut out);
        out
    }
}

pub(super) fn stored_metadata(
    conn: &rusqlite::Connection,
    source: &str,
) -> rusqlite::Result<String> {
    conn.prepare_cached("SELECT raw_library_json FROM import_source WHERE id = ?1")?
        .query_row([source], |r| r.get(0))
}

/// Eagle 文件夹层级进本库。`old` 是上次迁入时的层级：只跟随 Eagle 自那以后的改动
/// （新建、改名、移动），画师在本库改过名或挪过的文件夹不动；Eagle 删掉的文件夹本库保留。
pub(super) fn sync_folders(
    tx: &Transaction,
    source_id: &str,
    old: Option<&LibraryMetadata>,
    new: &LibraryMetadata,
) -> Result<(), Error> {
    let before: HashMap<_, _> = old
        .into_iter()
        .flat_map(LibraryMetadata::hierarchy)
        .map(|(f, parent)| (f.id.as_str(), (f.name.as_str(), parent)))
        .collect();
    let mut stmt = tx.prepare_cached(
        "SELECT e.external_id, f.id, f.name, f.parent_id FROM eagle_folder e
         JOIN folder f ON f.id = e.folder_id WHERE e.source_id = ?1",
    )?;
    type Local = (String, String, Option<String>);
    let mut local: HashMap<String, Local> = stmt
        .query_map([source_id], |r| {
            Ok((r.get(0)?, (r.get(1)?, r.get(2)?, r.get(3)?)))
        })?
        .collect::<Result<_, _>>()?;
    /// `id` 移到 `parent` 之下会不会成环。
    fn cycle(tx: &Transaction, id: &str, parent: Option<&str>) -> Result<bool, Error> {
        Ok(tx
            .prepare_cached(
                "WITH RECURSIVE ancestors(id) AS (
                SELECT ?2 UNION SELECT parent_id FROM folder JOIN ancestors a ON folder.id = a.id
             ) SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = ?1)",
            )?
            .query_row(params![id, parent], |r| r.get(0))?)
    }
    let mut parents = HashMap::<&str, Option<String>>::new();
    for (folder, eagle_parent) in new.hierarchy() {
        let parent = eagle_parent.and_then(|p| parents[p].as_deref());
        let old = before.get(folder.id.as_str());
        let id = match local.remove(&folder.id) {
            // 本库删掉的文件夹不建回来，子文件夹接到它原来的位置（#114）。
            None if old.is_some() => parent.map(str::to_owned),
            None => {
                let id = uuid::Uuid::now_v7().simple().to_string();
                execute_cached(tx,
                    "INSERT INTO folder (id, name, parent_id, ord, created_at)
                     SELECT ?1, ?2, ?3, coalesce(max(ord) + 1, 0), ?4 FROM folder WHERE parent_id IS ?3",
                    params![id, folder.name, parent, now_ms()],
                )?;
                execute_cached(
                    tx,
                    "INSERT INTO eagle_folder (source_id, external_id, folder_id) VALUES (?1, ?2, ?3)",
                    params![source_id, folder.id, id],
                )?;
                Some(id)
            }
            Some((id, name, current)) => {
                if let Some(&(old_name, old_parent)) = old {
                    if old_name != folder.name && name == old_name {
                        execute_cached(
                            tx,
                            "UPDATE folder SET name = ?2 WHERE id = ?1",
                            params![id, folder.name],
                        )?;
                    }
                    if old_parent != eagle_parent {
                        let was = old_parent
                            .map(|p| local_folder(tx, source_id, p))
                            .transpose()?
                            .flatten();
                        if current == was && !cycle(tx, &id, parent)? {
                            execute_cached(tx,
                                "UPDATE folder SET parent_id = ?2, ord =
                                 (SELECT coalesce(max(ord) + 1, 0) FROM folder WHERE parent_id IS ?2)
                                 WHERE id = ?1", params![id, parent])?;
                        }
                    }
                }
                Some(id)
            }
        };
        parents.insert(&folder.id, id);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mapped_folders_keep_input_order_duplicates_and_missing_slots() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE eagle_folder(source_id, external_id, folder_id);
             INSERT INTO eagle_folder VALUES ('a','x','1'), ('a','y','2'), ('b','z','3');",
        )
        .unwrap();
        let ids = ["y", "z", "x", "y"];
        assert_eq!(
            mapped_folders(&db, "a", &ids).unwrap(),
            [Some("2".into()), None, Some("1".into()), Some("2".into())]
        );
    }
}
