//! Saved search conditions and their ordering belong to one library.

use super::{Error, Library, folders::valid_name, now_ms};
use crate::{search::SearchInput, tag_catalog::CatalogInspection};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

mod query;
pub(crate) mod scope;
mod share;
use scope::ScopePlans;
pub use scope::{SmartFolderBase, SmartFolderScope};

pub(in crate::library) use query::{encode, repair_merged_tags};
pub(in crate::library) use share::{StoredSmartFolder, bound_definition, references, stored};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SmartFolder {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub folder_id: Option<String>,
    pub scope: SmartFolderScope,
    pub scope_base: SmartFolderBase,
    pub edit_token: String,
    pub ord: u32,
    // Shared tag identities for editing and resolving through the workspace.
    pub query: SearchInput,
    pub invalid_references: Vec<SmartFolderReference>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SmartFolderReferenceKind {
    Tag,
    DismissedTag,
    Folder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SmartFolderReference {
    pub condition: usize,
    pub term: usize,
    pub kind: SmartFolderReferenceKind,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeletedSmartFolder {
    library_id: String,
    id: String,
    #[ts(type = "number")]
    deleted_at: i64,
}

/// Everything the edit dialog confirms at once. At most one of `parent` and
/// `containing_folder_id` is set; neither is the library root.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SmartFolderEdit {
    pub name: String,
    pub parent: Option<String>,
    pub containing_folder_id: Option<String>,
    pub scope: SmartFolderScope,
    pub query: SearchInput,
}

// A tombstone hides its entire subtree. Previously deleted descendants keep
// their own tombstones, so undoing the parent cannot resurrect them.
pub(in crate::library) const ACTIVE: &str = "WITH RECURSIVE active(id) AS (
    SELECT id FROM smart_folder WHERE parent_id IS NULL AND deleted_at IS NULL
      AND (folder_id IS NULL OR folder_id IN (SELECT id FROM folder))
    UNION ALL
    SELECT f.id FROM smart_folder f JOIN active a ON f.parent_id=a.id WHERE f.deleted_at IS NULL
)";

pub(super) const TOUCH: &str = "max(?2, coalesce(edited_at, created_at) + 1)";

impl Library {
    pub fn smart_folders(&self) -> Result<Vec<SmartFolder>, Error> {
        self.read_smart_folders(None, |_| None)
            .map(|(rows, _)| rows)
    }

    pub(crate) fn smart_folders_in_catalog(
        &self,
        catalog: &CatalogInspection,
        target: Option<&str>,
    ) -> Result<(Vec<SmartFolder>, ScopePlans), Error> {
        let library_id = self.info().id;
        self.read_smart_folders(target, |local_id| {
            // Catalog snapshots sort mappings by library and local tag ID. A
            // corrected mapping is usable before its portable copy is published.
            let index = catalog
                .mappings
                .binary_search_by(|mapping| {
                    (mapping.library_id.as_str(), mapping.local_tag_id.as_str())
                        .cmp(&(library_id.as_str(), local_id))
                })
                .ok()?;
            Some(catalog.mappings[index].catalog_id.as_str())
        })
    }

    fn read_smart_folders<'a>(
        &self,
        target: Option<&str>,
        current_tag: impl Fn(&str) -> Option<&'a str>,
    ) -> Result<(Vec<SmartFolder>, ScopePlans), Error> {
        let mut conn = self.inner.readers.get();
        let tx = conn.transaction()?;
        let active = if target.is_some() {
            scope::ACTIVE_CHAIN
        } else {
            ACTIVE
        };
        let mut stmt = tx.prepare(&format!(
            "{active} SELECT f.id,f.name,f.parent_id,f.ord,f.query,f.folder_id,{FACTS},
                    f.scope_folder_id,f.scope_smart_id FROM smart_folder f
              JOIN active a ON a.id=f.id ORDER BY f.parent_id,f.folder_id,f.ord,f.id"
        ))?;
        let mut rows = stmt.query(rusqlite::params_from_iter(target))?;
        let mut ids = query::ReferenceIds::default();
        let mut saved = Vec::new();
        let mut edges = std::collections::HashMap::new();
        while let Some(row) = rows.next()? {
            let scope = SmartFolderScope::from_columns(row.get(7)?, row.get(8)?)?;
            if let SmartFolderScope::Folder { id } = &scope {
                ids.folders.insert(id.clone());
            }
            let mut query =
                query::decode(row.get_ref(4)?.as_str().map_err(rusqlite::Error::from)?)?;
            ids.collect(&mut query)?;
            let id: String = row.get(0)?;
            edges.insert(id.clone(), scope.clone());
            let folder = StoredSmartFolder {
                id,
                name: row.get(1)?,
                parent_id: row.get(2)?,
                folder_id: row.get(5)?,
                ord: row.get(3)?,
                scope,
                query,
            };
            saved.push((folder, row.get::<_, String>(6)?));
        }
        let refs = ids.load(&tx, current_tag)?;
        let plans = ScopePlans::new(edges, refs.folders);
        let library = self.info().id;
        let mut result = Vec::with_capacity(saved.len());
        for (mut folder, facts) in saved {
            let invalid_references = query::apply(&mut folder.query, &refs.tags, plans.folders())?;
            let base = plans.base(&folder.id);
            result.push(SmartFolder {
                scope: folder.scope,
                scope_base: base.clone(),
                edit_token: token(&library, &facts, base),
                id: folder.id,
                name: folder.name,
                parent_id: folder.parent_id,
                folder_id: folder.folder_id,
                ord: folder.ord,
                query: folder.query,
                invalid_references,
            });
        }
        Ok((result, plans))
    }

    pub fn create_smart_folder(
        &self,
        edit: SmartFolderEdit,
        catalog: CatalogInspection,
    ) -> Result<String, Error> {
        let name = valid_name(&edit.name)?;
        let SmartFolderEdit {
            parent,
            containing_folder_id: folder,
            scope,
            query: search,
            ..
        } = edit;
        let library_id = self.info().id.clone();
        self.inner.commit(move |tx, effects| {
            require_location(tx, parent.as_deref(), folder.as_deref())?;
            let (query, tags_changed) = query::save(tx, &library_id, search, &catalog, None)?;
            let id = uuid::Uuid::now_v7().simple().to_string();
            ScopePlans::read(tx)?.validate(&id, &scope)?;
            let (ordinary, smart) = scope.columns();
            let ord = siblings(tx, parent.as_deref(), folder.as_deref(), &id)?.len() as i64;
            tx.execute(
                "INSERT INTO smart_folder(id,name,parent_id,ord,query,created_at,folder_id,scope_folder_id,scope_smart_id)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![id, name, parent, ord, query, now_ms(), folder, ordinary, smart],
            )?;
            effects.list_stale();
            if tags_changed {
                effects.vocabulary();
            }
            Ok(id)
        })
    }

    pub fn rename_smart_folder(&self, id: &str, name: &str) -> Result<(), Error> {
        let id = id.to_owned();
        let name = valid_name(name)?;
        self.inner.write(move |tx| {
            require_active(tx, &id)?;
            tx.execute(
                &format!("UPDATE smart_folder SET name=?3,edited_at={TOUCH} WHERE id=?1"),
                params![id, now_ms(), name],
            )?;
            Ok(())
        })
    }

    /// Save the name, location, scope and conditions together, or none of them. A changed
    /// location puts the folder last among its new siblings; an unchanged one keeps its order.
    pub fn edit_smart_folder(
        &self,
        id: &str,
        expected_token: String,
        edit: SmartFolderEdit,
        catalog: CatalogInspection,
    ) -> Result<(), Error> {
        let id = id.to_owned();
        let name = valid_name(&edit.name)?;
        let library_id = self.info().id.clone();
        self.inner.commit(move |tx, effects| {
            let plans = checked(tx, &library_id, &id, &expected_token)?;
            if plans.scope(&id) != &edit.scope {
                plans.validate(&id, &edit.scope)?;
            }
            let (ordinary, smart) = edit.scope.columns();
            let (previous, parent, folder): (String, Option<String>, Option<String>) = tx
                .query_row(
                    "SELECT query,parent_id,folder_id FROM smart_folder WHERE id=?1",
                    [&id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )?;
            if (&parent, &folder) != (&edit.parent, &edit.containing_folder_id) {
                relocate(
                    tx,
                    &id,
                    edit.parent.as_deref(),
                    edit.containing_folder_id.as_deref(),
                    usize::MAX,
                )?;
            }
            let (query, tags_changed) =
                if query::read(tx, &previous)?.0 == edit.query {
                    (previous, false)
                } else {
                    query::save(tx, &library_id, edit.query, &catalog, Some(&previous))?
                };
            tx.execute(
                &format!("UPDATE smart_folder SET name=?3,query=?4,scope_folder_id=?5,scope_smart_id=?6,edited_at={TOUCH} WHERE id=?1"),
                params![id, now_ms(), name, query, ordinary, smart],
            )?;
            effects.list_stale();
            if tags_changed {
                effects.vocabulary();
            }
            Ok(())
        })
    }

    pub fn set_smart_folder_scope(
        &self,
        id: &str,
        expected_token: String,
        scope: SmartFolderScope,
    ) -> Result<String, Error> {
        let library = self.info().id;
        let id = id.to_owned();
        self.inner.write(move |tx| {
            let plans = checked(tx, &library, &id, &expected_token)?;
            plans.validate(&id, &scope)?;
            let (ordinary, smart) = scope.columns();
            tx.execute(
                &format!(
                    "UPDATE smart_folder SET scope_folder_id=?3,scope_smart_id=?4,
                    edited_at={TOUCH} WHERE id=?1"
                ),
                params![id, now_ms(), ordinary, smart],
            )?;
            current_token(tx, &library, &id, &ScopePlans::read(tx)?)
        })
    }

    pub fn move_smart_folder(
        &self,
        id: &str,
        parent: Option<&str>,
        folder: Option<&str>,
        position: u32,
        expected_token: String,
    ) -> Result<String, Error> {
        let library = self.info().id;
        let id = id.to_owned();
        let parent = parent.map(str::to_owned);
        let folder = folder.map(str::to_owned);
        self.inner.write(move |tx| {
            let plans = checked(tx, &library, &id, &expected_token)?;
            relocate(
                tx,
                &id,
                parent.as_deref(),
                folder.as_deref(),
                position as usize,
            )?;
            current_token(tx, &library, &id, &plans)
        })
    }

    pub fn delete_smart_folder(&self, id: &str) -> Result<DeletedSmartFolder, Error> {
        let id = id.to_owned();
        let library_id = self.info().id.clone();
        self.inner.write(move |tx| {
            require_active(tx, &id)?;
            let (parent, folder, deleted_at): (Option<String>, Option<String>, i64) = tx.query_row(
                &format!("UPDATE smart_folder SET deleted_at={TOUCH},edited_at={TOUCH} WHERE id=?1 RETURNING parent_id,folder_id,deleted_at"),
                params![id, now_ms()], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            renumber(tx, &siblings(tx, parent.as_deref(), folder.as_deref(), &id)?)?;
            Ok(DeletedSmartFolder { library_id, id, deleted_at })
        })
    }

    pub fn restore_smart_folder(&self, receipt: DeletedSmartFolder) -> Result<(), Error> {
        if receipt.library_id != self.info().id {
            return Err(Error::SmartFolderUndoStale);
        }
        self.inner.write(move |tx| {
            let (parent, folder, ord): (Option<String>, Option<String>, u32) = tx
                .query_row(
                    "SELECT parent_id,folder_id,ord FROM smart_folder WHERE id=?1 AND deleted_at=?2",
                    params![receipt.id, receipt.deleted_at],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()?
                .ok_or(Error::SmartFolderUndoStale)?;
            require_location(tx, parent.as_deref(), folder.as_deref())?;
            let mut siblings = siblings(tx, parent.as_deref(), folder.as_deref(), &receipt.id)?;
            siblings.insert((ord as usize).min(siblings.len()), receipt.id.clone());
            tx.execute(
                "UPDATE smart_folder SET deleted_at=NULL WHERE id=?1",
                [&receipt.id],
            )?;
            renumber(tx, &siblings)
        })
    }
}

fn relocate(
    tx: &Connection,
    id: &str,
    parent: Option<&str>,
    folder: Option<&str>,
    position: usize,
) -> Result<(), Error> {
    require_location(tx, parent, folder)?;
    let cycle: bool = tx.query_row(
        "WITH RECURSIVE ancestors(id) AS (
            SELECT ?2 UNION ALL SELECT f.parent_id FROM smart_folder f JOIN ancestors a ON a.id=f.id
         ) SELECT EXISTS(SELECT 1 FROM ancestors WHERE id=?1)",
        params![id, parent],
        |row| row.get(0),
    )?;
    if cycle {
        return Err(Error::SmartFolderCycle);
    }
    let (old_parent, old_folder): (Option<String>, Option<String>) = tx.query_row(
        "SELECT parent_id,folder_id FROM smart_folder WHERE id=?1",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let mut destination = siblings(tx, parent, folder, id)?;
    destination.insert(position.min(destination.len()), id.to_owned());
    tx.execute(
        &format!("UPDATE smart_folder SET parent_id=?3,folder_id=?4,edited_at={TOUCH} WHERE id=?1"),
        params![id, now_ms(), parent, folder],
    )?;
    renumber(tx, &destination)?;
    if old_parent.as_deref() != parent || old_folder.as_deref() != folder {
        renumber(
            tx,
            &siblings(tx, old_parent.as_deref(), old_folder.as_deref(), id)?,
        )?;
    }
    Ok(())
}

fn require_location(
    conn: &Connection,
    id: Option<&str>,
    folder: Option<&str>,
) -> Result<(), Error> {
    if let Some(folder) = folder {
        if id.is_some() {
            return Err(Error::UnknownFolder);
        }
        return super::folders::ensure_folder(conn, folder);
    }
    id.map_or(Ok(()), |id| require_active(conn, id))
}

fn require_active(conn: &Connection, id: &str) -> Result<(), Error> {
    conn.query_row(
        &format!("{ACTIVE} SELECT 1 FROM active WHERE id=?1"),
        [id],
        |_| Ok(()),
    )
    .optional()?
    .ok_or(Error::UnknownSmartFolder)
}

fn siblings(
    conn: &Connection,
    parent: Option<&str>,
    folder: Option<&str>,
    except: &str,
) -> Result<Vec<String>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT id FROM smart_folder WHERE parent_id IS ?1 AND folder_id IS ?2 AND deleted_at IS NULL AND id<>?3 ORDER BY ord,id",
    )?;
    Ok(stmt
        .query_map(params![parent, folder, except], |row| row.get(0))?
        .collect::<Result<_, _>>()?)
}

pub(in crate::library) fn renumber(conn: &Connection, ids: &[String]) -> Result<(), Error> {
    let mut stmt = conn.prepare_cached("UPDATE smart_folder SET ord=?2 WHERE id=?1 AND ord<>?2")?;
    for (ord, id) in ids.iter().enumerate() {
        stmt.execute(params![id, ord as i64])?;
    }
    Ok(())
}

// JSON framing keeps nullable fields and the original query bytes distinct.
const FACTS: &str = "json_array(f.id,f.name,f.parent_id,f.folder_id,f.ord,f.query,f.created_at,f.edited_at,f.scope_folder_id,f.scope_smart_id)";
fn token(library: &str, facts: &str, base: &SmartFolderBase) -> String {
    use sha2::{Digest, Sha256};
    let bytes = serde_json::to_vec(&(library, facts, base)).expect("serializable scope facts");
    format!("{:x}", Sha256::digest(bytes))
}
fn current_token(
    db: &Connection,
    library: &str,
    id: &str,
    plans: &ScopePlans,
) -> Result<String, Error> {
    let facts: String = db.query_row(
        &format!("SELECT {FACTS} FROM smart_folder f WHERE id=?1"),
        [id],
        |r| r.get(0),
    )?;
    Ok(token(library, &facts, plans.base(id)))
}
fn checked(db: &Connection, library: &str, id: &str, expected: &str) -> Result<ScopePlans, Error> {
    require_active(db, id)?;
    let plans = ScopePlans::read(db)?;
    if current_token(db, library, id, &plans)? != expected {
        return Err(Error::SmartFolderChanged);
    }
    Ok(plans)
}
