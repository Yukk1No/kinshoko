//! Smart folders as a share package carries them: read with this library's own IDs on export,
//! and written into a new library once its tags and folders have their new IDs.

use super::{
    ACTIVE, Error, Library, ScopePlans, SmartFolderReferenceKind, SmartFolderScope, now_ms, query,
    valid_name,
};
use crate::library::tag_definitions;
use crate::portable_tags::PortableTagDefinition;
use crate::search::SearchInput;
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::{BTreeMap, HashMap};

/// One smart folder and its saved input. On export the input holds this library's IDs;
/// on import it holds the package's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::library) struct StoredSmartFolder {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub folder_id: Option<String>,
    pub scope: SmartFolderScope,
    pub ord: u32,
    pub query: SearchInput,
}

/// Every tag (including dismissed tags) and folder reference in a saved input.
pub(in crate::library) fn references(
    query: &mut SearchInput,
    mut each: impl FnMut(SmartFolderReferenceKind, &mut String) -> Result<(), Error>,
) -> Result<(), Error> {
    query::visit(query, |_, _, kind, id| each(kind, id))
}

/// Smart folders that are not deleted, without resolving their references.
pub(in crate::library) fn stored(conn: &Connection) -> Result<Vec<StoredSmartFolder>, Error> {
    let plans = ScopePlans::read(conn)?;
    let mut stmt = conn.prepare(&format!(
        "{ACTIVE} SELECT f.id,f.name,f.parent_id,f.ord,f.query,f.folder_id FROM smart_folder f
          JOIN active a ON a.id=f.id ORDER BY f.parent_id,f.ord,f.id"
    ))?;
    let mut rows = stmt.query([])?;
    let mut result = Vec::new();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        result.push(StoredSmartFolder {
            scope: plans.scope(&id).clone(),
            id,
            name: row.get(1)?,
            parent_id: row.get(2)?,
            folder_id: row.get(5)?,
            ord: row.get(3)?,
            query: query::decode(row.get_ref(4)?.as_str().map_err(rusqlite::Error::from)?)?,
        });
    }
    Ok(result)
}

/// The definition a saved tag reference is bound to, as the smart folder reads it.
/// `None` when the tag or its definition is gone: the reference is invalid.
pub(in crate::library) fn bound_definition(
    conn: &Connection,
    local_tag_id: &str,
) -> Result<Option<PortableTagDefinition>, Error> {
    conn.prepare_cached(
        "SELECT d.definition FROM tag_definition_dependency d JOIN tag t ON t.id=d.local_tag_id
          WHERE d.local_tag_id=?1",
    )?
    .query_row([local_tag_id], |row| row.get::<_, String>(0))
    .optional()?
    .map(|json| serde_json::from_str(&json).map_err(Error::tag_definitions))
    .transpose()
}

impl Library {
    /// Add a share package's smart folders. Tags resolve the way the package's image tags do,
    /// so a smart folder and the images it finds name the same local tag; a tag this library
    /// lacks is registered without images. A reference to neither a package tag nor a package
    /// folder stays invalid.
    pub(in crate::library) fn insert_shared_smart_folders(
        &self,
        folders: Vec<StoredSmartFolder>,
        tags: Vec<PortableTagDefinition>,
        folder_ids: HashMap<String, String>,
    ) -> Result<(), Error> {
        self.inner.commit(move |tx, effects| {
            let mut local_tags = HashMap::new();
            for definition in &tags {
                let local =
                    tag_definitions::resolve_snapshot(tx, definition, definition.namespace)?;
                local_tags.insert(definition.id.clone(), local);
            }
            // Placement determines insertion order; scopes can point forward.
            let smart_ids: HashMap<_, _> = folders
                .iter()
                .map(|row| (row.id.clone(), uuid::Uuid::now_v7().simple().to_string()))
                .collect();
            let mut by_parent: BTreeMap<Option<String>, Vec<StoredSmartFolder>> = BTreeMap::new();
            for folder in folders {
                by_parent
                    .entry(folder.parent_id.clone())
                    .or_default()
                    .push(folder);
            }
            let mut queue: Vec<(Option<String>, Option<String>)> = vec![(None, None)];
            let created_at = now_ms();
            while let Some((source_parent, parent)) = queue.pop() {
                let Some(mut children) = by_parent.remove(&source_parent) else {
                    continue;
                };
                children.sort_by_key(|folder| folder.ord);
                let mut positions = HashMap::new();
                for folder in children {
                    let location = folder
                        .folder_id
                        .as_ref()
                        .map(|key| folder_ids.get(key).ok_or(Error::UnknownFolder))
                        .transpose()?;
                    let ord = positions.entry(location).or_insert(0_i64);
                    let id = smart_ids[&folder.id].clone();
                    let mut scope = folder.scope;
                    match &mut scope {
                        SmartFolderScope::Library => {}
                        SmartFolderScope::Folder { id } => {
                            *id = mapped_target(tx, id, &folder_ids, Error::UnknownFolder)?;
                        }
                        SmartFolderScope::SmartFolder { id } => {
                            *id = mapped_target(tx, id, &smart_ids, Error::UnknownSmartFolder)?;
                        }
                    }
                    let (ordinary, smart) = scope.columns();
                    let mut search = folder.query;
                    references(&mut search, |kind, reference| {
                        let mapped = match kind {
                            SmartFolderReferenceKind::Folder => folder_ids.get(reference),
                            _ => local_tags.get(reference),
                        };
                        *reference = mapped
                            .cloned()
                            .unwrap_or_else(|| uuid::Uuid::now_v7().simple().to_string());
                        Ok(())
                    })?;
                    tx.execute(
                        "INSERT INTO smart_folder(id,name,parent_id,ord,query,created_at,folder_id,scope_folder_id,scope_smart_id)
                         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                        params![
                            id,
                            valid_name(&folder.name)?,
                            parent,
                            *ord,
                            query::encode(search)?,
                            created_at,
                            location,
                            ordinary,
                            smart
                        ],
                    )?;
                    *ord += 1;
                    queue.push((Some(folder.id), Some(id)));
                }
            }
            effects.list_stale();
            if !tags.is_empty() {
                effects.vocabulary();
            }
            Ok(())
        })
    }
}

// Only the explicit missing-target marker becomes a dangling local identity.
// All destination IDs in the new library are already allocated.
fn mapped_target(
    tx: &Connection,
    key: &str,
    ids: &HashMap<String, String>,
    unknown: Error,
) -> Result<String, Error> {
    if !key.is_empty() {
        return ids.get(key).cloned().ok_or(unknown);
    }
    loop {
        let id = uuid::Uuid::now_v7().simple().to_string();
        if !ids.values().any(|allocated| allocated == &id)
            && !tx.prepare_cached("SELECT 1 FROM folder WHERE id=?1 UNION ALL SELECT 1 FROM smart_folder WHERE id=?1")?.exists([&id])? {
            return Ok(id);
        }
    }
}
