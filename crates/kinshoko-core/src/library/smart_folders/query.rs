//! Translate between shared tag identities and the local IDs stored in versioned input.

use super::{Error, SmartFolderReference, SmartFolderReferenceKind as Kind};
use crate::library::{folders, tag_definitions};
use crate::search::{SearchInput, TermInput};
use crate::tag_catalog::{CatalogInspection, content_definition};
use rusqlite::{Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
struct VersionedQuery<T> {
    version: u32,
    #[serde(flatten)]
    query: T,
}

pub(super) fn visit(
    query: &mut SearchInput,
    mut reference: impl FnMut(usize, usize, Kind, &mut String) -> Result<(), Error>,
) -> Result<(), Error> {
    for (condition, group) in query.conditions.iter_mut().enumerate() {
        for (term, input) in group.any.iter_mut().enumerate() {
            let dismissed = match input {
                TermInput::Tag { id, dismissed } => {
                    reference(condition, term, Kind::Tag, id)?;
                    dismissed
                }
                TermInput::Text { dismissed, .. } => dismissed,
                TermInput::Folder { id } => {
                    reference(condition, term, Kind::Folder, id)?;
                    continue;
                }
                _ => continue,
            };
            for id in dismissed {
                reference(condition, term, Kind::DismissedTag, id)?;
            }
        }
    }
    Ok(())
}

/// The saved input with the library's own tag and folder IDs.
pub(super) fn decode(raw: &str) -> Result<SearchInput, Error> {
    let envelope: VersionedQuery<serde_json::Value> =
        serde_json::from_str(raw).map_err(Error::SmartFolderQuery)?;
    if envelope.version != VERSION {
        return Err(Error::SmartFolderQueryVersion(envelope.version));
    }
    serde_json::from_value(envelope.query).map_err(Error::SmartFolderQuery)
}

/// The stored form of an input that already holds the library's own IDs.
pub(in crate::library) fn encode(query: SearchInput) -> Result<String, Error> {
    serde_json::to_string(&VersionedQuery {
        version: VERSION,
        query,
    })
    .map_err(Error::SmartFolderQuery)
}

/// v30 merged local tags without updating saved searches. The merge writer
/// redirects earlier merges to the final target, so only replace missing IDs
/// with a recorded, live target. Deleted folders can still be restored.
pub(in crate::library) fn repair_merged_tags(tx: &Transaction) -> rusqlite_migration::HookResult {
    let targets = tx
        .prepare(
            "SELECT m.from_tag,m.to_tag FROM tag_merge m JOIN tag t ON t.id=m.to_tag
             WHERE NOT EXISTS (SELECT 1 FROM tag WHERE id=m.from_tag)",
        )?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<BTreeMap<String, String>>>()?;
    if targets.is_empty() {
        return Ok(());
    }

    let hook_error = |e: Error| rusqlite_migration::HookError::Hook(e.to_string());
    let mut updates = Vec::new();
    let mut stmt = tx.prepare("SELECT id,query FROM smart_folder")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let raw: String = row.get(1)?;
        // Preserve unsupported or malformed queries without blocking library open.
        let Ok(mut query) = decode(&raw) else {
            continue;
        };
        let mut changed = false;
        visit(&mut query, |_, _, kind, id| {
            if kind != Kind::Folder
                && let Some(target) = targets.get(id)
            {
                id.clone_from(target);
                changed = true;
            }
            Ok(())
        })
        .map_err(hook_error)?;
        if changed {
            updates.push((row.get::<_, String>(0)?, encode(query).map_err(hook_error)?));
        }
    }
    let mut update = tx.prepare("UPDATE smart_folder SET query=?2 WHERE id=?1")?;
    for (id, query) in updates {
        update.execute([id, query])?;
    }
    Ok(())
}

pub(super) fn read<'a>(
    conn: &Connection,
    raw: &str,
    current_tag: impl Fn(&str) -> Option<&'a str>,
) -> Result<(SearchInput, Vec<SmartFolderReference>), Error> {
    let mut query = decode(raw)?;
    let mut missing = Vec::new();
    let mut tags = conn.prepare_cached(
        "SELECT d.catalog_id FROM tag_definition_dependency d JOIN tag t ON t.id=d.local_tag_id WHERE d.local_tag_id=?1",
    )?;
    visit(&mut query, |condition, term, kind, id| {
        if kind == Kind::Folder {
            match folders::ensure_folder(conn, id) {
                Ok(()) => return Ok(()),
                Err(Error::UnknownFolder) => (),
                Err(error) => return Err(error),
            }
        } else if let Some(shared_id) = tags.query_row([&*id], |row| row.get(0)).optional()? {
            *id = current_tag(id).map(str::to_owned).unwrap_or(shared_id);
            return Ok(());
        }
        missing.push(SmartFolderReference {
            condition,
            term,
            kind,
            id: id.clone(),
        });
        Ok(())
    })?;
    Ok((query, missing))
}

pub(super) fn save(
    tx: &Transaction<'_>,
    library_id: &str,
    mut query: SearchInput,
    catalog: &CatalogInspection,
    previous: Option<&str>,
) -> Result<(String, bool), Error> {
    // An edit can keep old dangling references, including dismissed tags. New
    // dangling references would otherwise save a different search from the input.
    let previously_missing: BTreeSet<_> = if let Some(raw) = previous {
        read(tx, raw, |_| None)?
            .1
            .into_iter()
            .map(|entry| (entry.kind, entry.id))
            .collect()
    } else {
        BTreeSet::new()
    };
    let mut resolved = BTreeMap::<String, String>::new();
    let mut tags_changed = false;
    visit(&mut query, |_, _, kind, id| {
        if previously_missing.contains(&(kind, id.clone())) {
            return Ok(());
        }
        if kind == Kind::Folder {
            return folders::ensure_folder(tx, id);
        }
        if let Some(local) = resolved.get(id) {
            id.clone_from(local);
            return Ok(());
        }
        let tag = catalog
            .tags
            .iter()
            .find(|tag| tag.id == *id)
            .ok_or(Error::UnknownTag)?;
        let local_mappings = || {
            catalog
                .mappings
                .iter()
                .filter(|mapping| mapping.library_id == library_id)
        };
        let existing = local_mappings()
            .filter(|mapping| mapping.catalog_id == *id)
            .map(|mapping| mapping.local_tag_id.as_str())
            .min();
        let (local, changed) = tag_definitions::bind_smart_folder_tag(
            tx,
            &content_definition(tag),
            existing,
            |candidate| !local_mappings().any(|mapping| mapping.local_tag_id == candidate),
        )?;
        tags_changed |= changed;
        resolved.insert(id.clone(), local.clone());
        *id = local;
        Ok(())
    })?;
    Ok((encode(query)?, tags_changed))
}
