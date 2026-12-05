use super::*;
use crate::error_projection::{ErrorKind, Failure};
use crate::library::{Library, provider::Membership};
use std::sync::Arc;

pub(super) struct SourceFilter {
    library: Arc<Library>,
    scope: BrowseScope,
    tree: ConditionTree,
    pub(super) membership: Arc<Membership>,
}

#[derive(Default)]
pub(super) struct TrackedFilters(pub(super) BTreeMap<String, SourceFilter>);

impl TrackedFilters {
    pub(super) fn confirm(&self) -> Result<(), CatalogError> {
        for source in self.0.values() {
            let now = source
                .library
                .tracked_matches(&source.scope, &source.tree)?;
            if now.fingerprint != source.membership.fingerprint {
                return Err(Error::CursorExpired.into());
            }
        }
        Ok(())
    }
}

pub(super) struct Matches {
    pub(super) filters: TrackedFilters,
    pub(super) offset: usize,
    pub(super) key: String,
    pub(super) rows: std::sync::Arc<BrowseResult>,
    pub(super) cache_on_confirm: bool,
}

impl Workspace {
    /// All cards in the browse result, in browse order, without reading placeholders.
    pub fn select_all(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<Vec<WorkspaceCard>, CatalogError> {
        self.selection_cards(device, catalog, query, safe, None)
    }

    /// Review only these byte identities, including inner pages of collapsed sets.
    /// The result follows wall order and contains individual images with current sources.
    pub fn selection_cards(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
        requested: Option<&std::collections::HashSet<String>>,
    ) -> Result<Vec<WorkspaceCard>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let matches = self.matching_rows(
            device,
            &snapshot,
            &snapshot.status(safe).revision,
            query,
            safe,
        )?;
        let cards = match requested {
            None => matches.rows.window(0, matches.rows.len()),
            Some(ids) => matches.rows.review(ids),
        };
        if self.snapshot(device, catalog)?.status.revision != snapshot.status.revision {
            return Err(Error::CursorExpired.into());
        }
        matches.filters.confirm()?;
        Ok(cards)
    }

    pub(super) fn matching_rows(
        &mut self,
        device: &DeviceLibraries,
        snapshot: &std::sync::Arc<Snapshot>,
        revision: &str,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<Matches, CatalogError> {
        if let WorkspaceScope::Library { library_id, .. } = &query.scope {
            let provider = snapshot
                .providers
                .iter()
                .find(|p| p.registration.library.id == *library_id)
                .ok_or_else(|| {
                    CatalogError::Projected(Box::new(Failure::new(
                        ErrorKind::UnknownLibrary,
                        "本设备没有登记这个资料库；当前查找范围保持原值",
                    )))
                })?;
            if let Some(reason) = &provider.registration.unavailable {
                return Err(CatalogError::Projected(Box::new(reason.clone())));
            }
        }
        let mut key = digest(&serde_json::to_vec(&(
            revision,
            &query.scope,
            &query.conditions,
            query.stack_sets,
        ))?);
        let mut filters = TrackedFilters::default();
        if needs_membership_revision(&query.conditions) {
            for p in &snapshot.providers {
                let Some(scope) = provider_scope(p, &query.scope) else {
                    continue;
                };
                let id = &p.registration.library.id;
                let tree = local_tree(&query.conditions, &snapshot.catalog, id);
                let library = self.provider(device, &p.registration.library)?;
                let membership = library.tracked_matches(&scope, &tree)?;
                if library.provider_revision()? != (p.list, p.revision) {
                    return Err(Error::CursorExpired.into());
                }
                filters.0.insert(
                    id.clone(),
                    SourceFilter {
                        library,
                        scope,
                        tree,
                        membership,
                    },
                );
            }
            let versions: Vec<_> = filters
                .0
                .iter()
                .map(|(id, f)| (id, f.membership.fingerprint))
                .collect();
            key = digest(&serde_json::to_vec(&(key, versions))?);
        }
        let offset = match &query.cursor {
            None => 0,
            Some(cursor) => {
                let (revision, offset) = cursor.split_once(':').ok_or(Error::InvalidCursor)?;
                if revision != key {
                    return Err(Error::CursorExpired.into());
                }
                offset.parse::<usize>().map_err(|_| Error::InvalidCursor)?
            }
        };
        let cached = self.browse_cache.get(&key);
        let hit = cached.is_some();
        let collecting = std::time::Instant::now();
        let rows = match cached {
            Some(rows) => rows,
            None => {
                self.browse_cache.builds += 1;
                let rows = collect_rows(snapshot, query, safe, &filters, |r| {
                    self.provider(device, r)
                })?;
                crate::diagnostics::took("浏览：排出结果", collecting, Some(rows.len()));
                std::sync::Arc::new(rows)
            }
        };
        Ok(Matches {
            offset,
            key,
            rows,
            cache_on_confirm: !hit,
            filters,
        })
    }
}
