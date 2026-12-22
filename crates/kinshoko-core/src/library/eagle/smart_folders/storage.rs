//! Reconcile each Eagle source in one transaction, keeping local edits and tombstones.

use super::{EagleSmartFolderReport, Metadata, Node, rules};
use crate::library::{Error, folders::valid_name, now_ms, smart_folders};
use jiff::tz::TimeZone;
use rusqlite::{Transaction, params};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug)]
struct Existing {
    id: String,
    parent: Option<String>,
    edited: bool,
    source_query_hash: String,
}

struct Source<'a, 'db> {
    tx: &'a Transaction<'db>,
    id: &'a str,
    zone: &'a TimeZone,
    previous: BTreeMap<String, Existing>,
    order: BTreeMap<Option<String>, Vec<String>>,
    visited: BTreeSet<String>,
    tags_changed: &'a mut bool,
    reparented: &'a mut Vec<String>,
}

pub(super) fn reconcile(
    tx: &Transaction,
    zone: &TimeZone,
    tags_changed: &mut bool,
) -> Result<(), Error> {
    let sources: Vec<(String, String)> = tx.prepare(
        "SELECT id,raw_library_json FROM import_source WHERE kind='eagle' ORDER BY registered_at,id"
    )?.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?.collect::<Result<_, _>>()?;
    let mut reparented = Vec::new();
    for (id, raw) in sources {
        let metadata: Metadata = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
            .map_err(Error::SmartFolderQuery)?;
        // A child hidden by a local tombstone must not be moved back into view
        // if Eagle moves that child out of the deleted subtree on reimport.
        let previous = tx
            .prepare_cached(&format!(
                "{} SELECT e.external_id,f.id,f.parent_id,(f.edited_at IS NOT NULL OR a.id IS NULL),e.source_query_hash
             FROM eagle_smart_folder e JOIN smart_folder f ON f.id=e.smart_folder_id
             LEFT JOIN active a ON a.id=f.id WHERE e.source_id=?1",
                smart_folders::ACTIVE,
            ))?
            .query_map([&id], |row| {
                Ok((
                    row.get(0)?,
                    Existing {
                        id: row.get(1)?,
                        parent: row.get(2)?,
                        edited: row.get(3)?,
                        source_query_hash: row.get(4)?,
                    },
                ))
            })?
            .collect::<Result<_, _>>()?;
        let mut source = Source {
            tx,
            id: &id,
            zone,
            previous,
            order: BTreeMap::new(),
            visited: BTreeSet::new(),
            tags_changed,
            reparented: &mut reparented,
        };
        source.sync(metadata.smart_folders.as_deref().unwrap_or_default(), None)?;
        source.finish()?;
    }
    // A retained local edge can point back into the incoming tree. Validate
    // the final graph, since another source may still move the target.
    for id in reparented {
        for (column, error) in [
            ("scope_smart_id", Error::SmartFolderScopeCycle),
            ("parent_id", Error::SmartFolderCycle),
        ] {
            let sql = format!(
                "WITH RECURSIVE ancestors(id) AS (
              SELECT {column} FROM smart_folder WHERE id=?1
              UNION SELECT f.{column} FROM smart_folder f JOIN ancestors a ON a.id=f.id
            ) SELECT 1 FROM ancestors WHERE id=?1"
            );
            if tx.prepare_cached(&sql)?.exists([&id])? {
                return Err(error);
            }
        }
    }
    Ok(())
}

impl Source<'_, '_> {
    fn sync(&mut self, nodes: &[Node], parent: Option<&str>) -> Result<(), Error> {
        for node in nodes {
            if node.id.trim().is_empty() || !self.visited.insert(node.id.clone()) {
                return Err(Error::SmartFolderQuery(serde::de::Error::custom(
                    "missing or repeated Eagle smart folder ID",
                )));
            }
            let existing = self.previous.remove(&node.id);
            let local_id = match existing {
                Some(existing) if existing.edited => {
                    self.mark_present(node)?;
                    existing.id
                }
                prior => self.upsert(node, parent, prior)?,
            };
            self.sync(&node.children, Some(&local_id))?;
        }
        Ok(())
    }

    fn upsert(
        &mut self,
        node: &Node,
        parent: Option<&str>,
        existing: Option<Existing>,
    ) -> Result<String, Error> {
        let name = valid_name(&node.name)?;
        let hash = rules::source_hash(&node.conditions)?;
        // Preserve library-local references when only names, hierarchy, or
        // Eagle's display fields changed. A deleted folder can still be undone.
        let (query, report) = if existing
            .as_ref()
            .is_none_or(|prior| prior.source_query_hash != hash)
        {
            let (query, issues) = rules::convert(
                self.tx,
                self.id,
                &node.conditions,
                self.zone,
                self.tags_changed,
            )?;
            (
                Some(smart_folders::encode(query)?),
                Some(serde_json::to_string(&issues).map_err(Error::SmartFolderQuery)?),
            )
        } else {
            (None, None)
        };
        let (id, parent) = if let Some(existing) = existing {
            if existing.parent.as_deref() != parent {
                self.reparented.push(existing.id.clone());
            }
            self.tx.execute(
                "UPDATE smart_folder
                 SET name=?2,query=coalesce(?3,query),
                     scope_smart_id=CASE WHEN parent_id IS NOT ?4 THEN ?4 ELSE scope_smart_id END,
                     scope_folder_id=CASE WHEN parent_id IS NOT ?4 THEN NULL ELSE scope_folder_id END,
                     parent_id=?4,
                     ord=CASE WHEN parent_id IS NOT ?4 THEN ?5 ELSE ord END
                 WHERE id=?1 AND (name IS NOT ?2 OR (?3 IS NOT NULL AND query IS NOT ?3) OR parent_id IS NOT ?4)",
                params![existing.id, name, query, parent, next_ord(self.tx, parent)?],
            )?;
            (existing.id, parent.map(str::to_owned))
        } else {
            let id = uuid::Uuid::now_v7().simple().to_string();
            self.tx.execute(
                "INSERT INTO smart_folder(id,name,parent_id,ord,query,created_at,scope_folder_id,scope_smart_id)
                 VALUES (?1,?2,?3,?4,?5,?6,NULL,?3)",
                params![id, name, parent, next_ord(self.tx, parent)?, query, now_ms()],
            )?;
            (id, parent.map(str::to_owned))
        };
        self.order.entry(parent).or_default().push(id.clone());
        if let Some(report) = report {
            self.tx.execute(
                "INSERT INTO eagle_smart_folder(source_id,external_id,smart_folder_id,report,source_query_hash) VALUES (?1,?2,?3,?4,?5)
                 ON CONFLICT(source_id,external_id) DO UPDATE SET source_deleted=0,report=excluded.report,source_query_hash=excluded.source_query_hash",
                params![self.id, node.id, id, report, hash],
            )?;
        } else {
            self.mark_present(node)?;
        }
        Ok(id)
    }

    fn mark_present(&self, node: &Node) -> Result<(), Error> {
        self.tx.execute(
            "UPDATE eagle_smart_folder SET source_deleted=0 WHERE source_id=?1 AND external_id=?2 AND source_deleted<>0",
            params![self.id, node.id],
        )?;
        Ok(())
    }

    fn finish(self) -> Result<(), Error> {
        for external_id in self.previous.keys() {
            self.tx.execute(
                "UPDATE eagle_smart_folder SET source_deleted=1 WHERE source_id=?1 AND external_id=?2 AND source_deleted<>1",
                params![self.id, external_id],
            )?;
        }
        for (parent, ids) in self.order {
            // Reorder this source's untouched siblings in their existing slots.
            // User-arranged siblings and rows from other sources stay in place.
            let mut current: Vec<String> = self.tx.prepare_cached(
                "SELECT id FROM smart_folder WHERE parent_id IS ?1 AND folder_id IS NULL AND deleted_at IS NULL ORDER BY ord,id"
            )?.query_map([parent], |row| row.get(0))?.collect::<Result<_, _>>()?;
            let managed: BTreeSet<_> = ids.iter().collect();
            let mut desired = ids.iter();
            for slot in &mut current {
                if managed.contains(slot) {
                    slot.clone_from(
                        desired
                            .next()
                            .expect("managed siblings have one slot per ID"),
                    );
                }
            }
            smart_folders::renumber(self.tx, &current)?;
        }
        Ok(())
    }
}

fn next_ord(tx: &Transaction, parent: Option<&str>) -> Result<i64, Error> {
    Ok(tx.query_row("SELECT coalesce(max(ord)+1,0) FROM smart_folder WHERE parent_id IS ?1 AND folder_id IS NULL AND deleted_at IS NULL", [parent], |row| row.get(0))?)
}

pub(super) fn reports(tx: &Transaction) -> Result<Vec<EagleSmartFolderReport>, Error> {
    let mut stmt = tx.prepare(&format!(
        "{} SELECT e.source_id,e.external_id,f.id,f.name,e.source_deleted,e.report
         FROM eagle_smart_folder e JOIN smart_folder f ON f.id=e.smart_folder_id
         JOIN active a ON a.id=f.id ORDER BY e.source_id,f.parent_id,f.ord,f.id",
        smart_folders::ACTIVE,
    ))?;
    let mut rows = stmt.query([])?;
    let mut reports = Vec::new();
    while let Some(row) = rows.next()? {
        reports.push(EagleSmartFolderReport {
            source_id: row.get(0)?,
            external_id: row.get(1)?,
            smart_folder_id: row.get(2)?,
            name: row.get(3)?,
            source_deleted: row.get(4)?,
            issues: serde_json::from_str(row.get_ref(5)?.as_str().map_err(rusqlite::Error::from)?)
                .map_err(Error::SmartFolderQuery)?,
        });
    }
    Ok(reports)
}
