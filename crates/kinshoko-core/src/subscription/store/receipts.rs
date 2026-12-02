use std::collections::{BTreeMap, HashMap};

use rusqlite::params;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{SourceId, Store, StoreError};
use crate::library::Error;
use crate::session::{Hold, WorkspaceLensError};
use crate::tag_catalog::CatalogError;
use crate::workspace::WorkspaceCard;
use crate::{RegisteredLibrary, WorkspaceSession};

const MAX_WORKS: usize = 100;
pub(in crate::subscription) const MAX_PAGES: u32 = 65_536;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorkPages {
    pub work_id: String,
    pub page_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Received {
    pub work_id: String,
    pub libraries: Vec<ReceiptLibrary>,
    pub coverage: Coverage,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReceiptLibrary {
    pub library_id: String,
    pub name: Option<String>,
    pub pages: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Coverage {
    Known { missing: Vec<u32> },
    Unverified,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ResolveTarget {
    pub work_id: String,
    pub page_count: u32,
    pub page: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Resolution {
    Open { card: WorkspaceCard },
    Unavailable,
}

#[derive(Debug)]
pub enum ResolveError {
    Store(StoreError),
    Workspace(WorkspaceLensError),
}

#[derive(Debug, PartialEq, Eq)]
struct Candidate {
    page: u32,
    library_id: String,
    image_id: String,
}

pub(in crate::subscription) struct WorkClaim<'a> {
    store: &'a Store,
    key: (SourceId, String),
}

impl Drop for WorkClaim<'_> {
    fn drop(&mut self) {
        self.store
            .claims
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.key);
        self.store.released.notify_all();
    }
}

impl Store {
    pub(in crate::subscription) fn claim(&self, source: SourceId, work_id: &str) -> WorkClaim<'_> {
        let key = (source, work_id.to_owned());
        let claims = self.claims.lock().unwrap_or_else(|e| e.into_inner());
        let mut claims = self
            .released
            .wait_while(claims, |claims| claims.contains(&key))
            .unwrap_or_else(|e| e.into_inner());
        claims.insert(key.clone());
        WorkClaim { store: self, key }
    }

    /// One response per distinct input work, in first-occurrence order.
    pub fn collected(
        &self,
        source: SourceId,
        works: &[WorkPages],
        registry: &[RegisteredLibrary],
    ) -> Result<Vec<Received>, StoreError> {
        let mut index = HashMap::new();
        let mut accumulators = Vec::new();
        let mut total = 0;
        for work in works {
            if let Some(&(_, count)) = index.get(work.work_id.as_str()) {
                if work.page_count != count {
                    return Err(StoreError::InvalidWorkPages);
                }
                continue;
            }
            check_count(&work.work_id, work.page_count)?;
            total += work.page_count;
            if accumulators.len() == MAX_WORKS || total > MAX_PAGES {
                return Err(StoreError::InvalidWorkPages);
            }
            index.insert(work.work_id.as_str(), (accumulators.len(), work.page_count));
            accumulators.push(Receipt::new(work));
        }
        if accumulators.is_empty() {
            return Ok(Vec::new());
        }
        let ids = serde_json::json!(index.keys().collect::<Vec<_>>()).to_string();
        let conn = self.conn();
        let mut stmt = conn.prepare_cached(
            "SELECT work_id, library_id, page, source_page_verified FROM received_page
               WHERE source = ?1 AND work_id IN (SELECT value FROM json_each(?2))
             UNION ALL
             SELECT work_id, library_id, page, 0 FROM superseded_received_page
               WHERE source = ?1 AND work_id IN (SELECT value FROM json_each(?2))
             ORDER BY work_id, library_id, page",
        )?;
        let mut rows = stmt.query(params![source.as_str(), ids])?;
        while let Some(row) = rows.next()? {
            let work_id: String = row.get(0)?;
            let (offset, _) = index[work_id.as_str()];
            accumulators[offset].add(row.get(1)?, row.get(2)?, row.get(3)?);
        }
        let names: HashMap<_, _> = registry.iter().map(|lib| (&lib.id, &lib.name)).collect();
        Ok(accumulators
            .into_iter()
            .map(|row| row.finish(&names))
            .collect())
    }

    fn candidates(
        &self,
        source: SourceId,
        target: &ResolveTarget,
    ) -> Result<Vec<Candidate>, StoreError> {
        let conn = self.conn();
        let mut stmt = conn.prepare_cached(
            "SELECT page, library_id, image_id FROM received_page
             WHERE source = ?1 AND work_id = ?2 AND page < ?3
               AND (?4 IS NULL OR page = ?4)
               AND (source_page_verified OR (page = 0 AND ?3 = 1))
             ORDER BY page, library_id",
        )?;
        let candidates = stmt.query_map(
            params![
                source.as_str(),
                target.work_id,
                target.page_count,
                target.page
            ],
            |row| {
                Ok(Candidate {
                    page: row.get(0)?,
                    library_id: row.get(1)?,
                    image_id: row.get(2)?,
                })
            },
        )?;
        Ok(candidates.collect::<Result<_, _>>()?)
    }

    /// Resolve only against a stable workspace lens and recheck the ledger afterwards.
    pub fn resolve_collected_reference(
        &self,
        session: &WorkspaceSession,
        source: SourceId,
        target: &ResolveTarget,
        safe: bool,
    ) -> Result<Resolution, ResolveError> {
        check_count(&target.work_id, target.page_count).map_err(ResolveError::Store)?;
        if target.page.is_some_and(|page| page >= target.page_count) {
            return Err(ResolveError::Store(StoreError::InvalidWorkPages));
        }
        for _ in 0..2 {
            let grant = session
                .grant_expecting(safe)
                .map_err(|error| ResolveError::Workspace(error.into()))?;
            let candidates = self
                .candidates(source, target)
                .map_err(ResolveError::Store)?;
            let card = session
                .with_lens(safe, Hold::Stable, |workspace, device, catalog| {
                    let registration: HashMap<_, _> = device
                        .libraries()
                        .iter()
                        .enumerate()
                        .map(|(index, lib)| (lib.id.as_str(), index))
                        .collect();
                    let mut ordered: Vec<_> = candidates
                        .iter()
                        .filter(|candidate| {
                            registration.contains_key(candidate.library_id.as_str())
                        })
                        .collect();
                    ordered.sort_by_key(|candidate| {
                        (
                            candidate.page,
                            registration[candidate.library_id.as_str()],
                            candidate.library_id.as_str(),
                        )
                    });
                    for candidate in ordered {
                        let card = match workspace.card(
                            device,
                            catalog,
                            &candidate.library_id,
                            &candidate.image_id,
                            safe,
                        ) {
                            Ok(card) => card,
                            Err(CatalogError::Library(Error::UnknownImage)) => continue,
                            Err(error) => return Err(error),
                        };
                        if card.sources.iter().any(|entry| {
                            entry.matches && !entry.deleted && entry.unavailable.is_none()
                        }) {
                            return Ok(Some(card));
                        }
                    }
                    Ok(None)
                })
                .map_err(ResolveError::Workspace)?;
            if candidates
                == self
                    .candidates(source, target)
                    .map_err(ResolveError::Store)?
                && session.is_grant_current(&grant)
            {
                return Ok(card.map_or(Resolution::Unavailable, |card| Resolution::Open { card }));
            }
        }
        Ok(Resolution::Unavailable)
    }
}

fn check_count(work_id: &str, count: u32) -> Result<(), StoreError> {
    if work_id.is_empty() || count == 0 || count > MAX_PAGES {
        return Err(StoreError::InvalidWorkPages);
    }
    Ok(())
}

#[cfg(test)]
mod tests;

struct Receipt<'a> {
    work: &'a WorkPages,
    libraries: BTreeMap<String, Vec<u32>>,
    present: Vec<bool>,
    ambiguous: bool,
}

impl<'a> Receipt<'a> {
    fn new(work: &'a WorkPages) -> Self {
        Self {
            work,
            libraries: BTreeMap::new(),
            present: vec![false; work.page_count as usize],
            ambiguous: false,
        }
    }

    fn add(&mut self, library_id: String, page: u32, verified: bool) {
        let pages = self.libraries.entry(library_id).or_default();
        if verified || (self.work.page_count == 1 && page == 0) {
            if let Some(present) = self.present.get_mut(page as usize) {
                *present = true;
                if pages.last() != Some(&page) {
                    pages.push(page);
                }
            }
        } else {
            self.ambiguous = true;
        }
    }

    fn finish(self, names: &HashMap<&String, &String>) -> Received {
        let missing = self
            .present
            .iter()
            .enumerate()
            .filter_map(|(page, present)| (!present).then_some(page as u32))
            .collect::<Vec<_>>();
        let coverage = if self.ambiguous && !missing.is_empty() {
            Coverage::Unverified
        } else {
            Coverage::Known { missing }
        };
        Received {
            work_id: self.work.work_id.clone(),
            libraries: self
                .libraries
                .into_iter()
                .map(|(library_id, pages)| ReceiptLibrary {
                    name: names.get(&library_id).map(|name| (*name).clone()),
                    library_id,
                    pages,
                })
                .collect(),
            coverage,
        }
    }
}
