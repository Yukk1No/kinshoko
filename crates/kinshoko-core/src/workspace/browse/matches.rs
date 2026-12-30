use super::*;
use crate::library::{Library, provider::Membership};
use crate::workspace::smart_folders::SmartFolderRead;
use std::borrow::Cow;
use std::sync::Arc;

pub(super) struct SourceFilter {
    library: Arc<Library>,
    scope: BrowseScope,
    tree: ConditionTree,
    pub(super) membership: Arc<Membership>,
}

#[derive(Default)]
pub(super) struct TrackedFilters(
    pub(super) BTreeMap<String, SourceFilter>,
    Option<SmartFolderRead>,
);

impl TrackedFilters {
    /// Prove full membership per online library, before copies are grouped by original.
    fn covers_live_sources(&self, snapshot: &Snapshot) -> bool {
        !self.0.is_empty()
            && snapshot.providers.iter().all(|provider| {
                if provider.registration.unavailable.is_some() {
                    return true;
                }
                let Some(filter) = self.0.get(&provider.registration.library.id) else {
                    return false;
                };
                let ids = &filter.membership.ids;
                // A restored library can have the same numeric revisions but other live IDs.
                // Compare counts only when both reads identify the same inventory.
                if let Some(live) = &provider.live
                    && provider.same_reader(&filter.library)
                    && let Some(complete) = ids.covers_all_live(live.cursor)
                {
                    return complete;
                }
                let live = || provider.images.iter().filter(|image| !image.deleted);
                ids.len() == live().count() && live().all(|image| ids.contains(&image.id))
            })
    }

    pub(super) fn confirm(&self) -> Result<(), CatalogError> {
        for source in self.0.values() {
            let now = source
                .library
                .tracked_matches(&source.scope, &source.tree)?;
            if now.fingerprint != source.membership.fingerprint {
                return Err(Error::CursorExpired.into());
            }
        }
        if let Some(saved) = &self.1 {
            saved.confirm()?;
        }
        Ok(())
    }
}

pub(super) struct Matches {
    pub(super) filters: TrackedFilters,
    pub(super) offset: usize,
    pub(super) key: String,
    pub(super) rows: Arc<BrowseResult>,
    pub(super) cache_on_confirm: bool,
    /// 有颜色条件时，这个位置的色卡算完了多少。
    pub(super) palettes: Option<PaletteCoverage>,
}

/// 认清了的位置：智能文件夹的条件已展开，跟踪的匹配项已读出，都算在键里。
pub(super) struct Place<'q> {
    pub(super) query: Cow<'q, WorkspaceQuery>,
    pub(super) filters: TrackedFilters,
    pub(super) key: String,
}

pub(super) fn result_key(parts: impl Serialize) -> Result<String, CatalogError> {
    Ok(digest(&serde_json::to_vec(&parts)?))
}

fn place_key(
    revision: &str,
    query: &WorkspaceQuery,
    conditions: &ConditionTree,
) -> Result<String, CatalogError> {
    result_key((revision, &query.scope, conditions, query.stack_sets))
}

// Ordinary cursors check the key first. Color keys depend on the pool version,
// so both numbers must be valid before we can even resolve the key.
fn parse_page<'a>(raw: &'a str, known: Option<&str>) -> Result<(&'a str, usize), Error> {
    let (key, offset) = raw.split_once(':').ok_or(Error::InvalidCursor)?;
    if known.is_some_and(|expected| expected != key) {
        return Err(Error::CursorExpired);
    }
    Ok((key, offset.parse().map_err(|_| Error::InvalidCursor)?))
}

pub(super) fn color_cursor(raw: &str) -> Result<(&str, usize, u32), Error> {
    let (page, version) = raw.rsplit_once(':').ok_or(Error::InvalidCursor)?;
    let (key, offset) = parse_page(page, None)?;
    Ok((
        key,
        offset,
        version.parse().map_err(|_| Error::InvalidCursor)?,
    ))
}

impl Workspace {
    pub(super) fn page_matches(
        &mut self,
        filters: TrackedFilters,
        key: String,
        offset: usize,
        palettes: Option<PaletteCoverage>,
        build: impl FnOnce(&mut Self, &TrackedFilters) -> Result<Arc<BrowseResult>, CatalogError>,
    ) -> Result<Matches, CatalogError> {
        let cached = self.browse_cache.get(&key);
        let cache_on_confirm = cached.is_none();
        let rows = match cached {
            Some(rows) => rows,
            None => build(self, &filters)?,
        };
        Ok(Matches {
            filters,
            offset,
            key,
            rows,
            cache_on_confirm,
            palettes,
        })
    }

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
        self.with_selection(device, catalog, query, safe, |rows| {
            Ok(match requested {
                None => rows.window(0, rows.len()),
                Some(ids) => rows.review(ids),
            })
        })
    }

    /// Return a bounded number of individual images in the frozen wall order.
    /// The browse cursor pins the result even when a chunk ends inside a stack.
    pub fn selection_chunk(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
        start: Option<[usize; 2]>,
    ) -> Result<SelectionChunk, CatalogError> {
        if query.cursor.is_none() {
            return Err(Error::InvalidCursor.into());
        }
        self.with_selection(device, catalog, query, safe, |rows| {
            rows.selection_chunk(
                start.unwrap_or_default(),
                query.limit.clamp(1, 4096) as usize,
            )
        })
    }

    pub(super) fn matching_rows(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        snapshot: &Arc<Snapshot>,
        revision: &str,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<Matches, CatalogError> {
        if let Some(filter) = &query.colors
            && let Some(colors) = color_query(filter)?
        {
            return self.colored_rows(device, catalog, snapshot, query, &colors, safe);
        }
        let place = self.resolve_place(device, catalog, snapshot, revision, query, safe)?;
        self.place_rows(device, snapshot, revision, place, safe)
    }

    pub(super) fn place_rows(
        &mut self,
        device: &DeviceLibraries,
        snapshot: &Arc<Snapshot>,
        revision: &str,
        place: Place<'_>,
        safe: bool,
    ) -> Result<Matches, CatalogError> {
        let Place {
            query,
            filters,
            key,
        } = place;
        let offset = match &query.cursor {
            None => 0,
            Some(raw) => parse_page(raw, Some(&key))?.1,
        };
        self.page_matches(filters, key, offset, None, |workspace, filters| {
            let collecting = std::time::Instant::now();
            let rows = workspace.sorted_rows(device, snapshot, revision, &query, safe, filters)?;
            crate::diagnostics::took("浏览：排出结果", collecting, Some(rows.len()));
            Ok(rows)
        })
    }

    pub(super) fn resolve_place<'q>(
        &mut self,
        device: &DeviceLibraries,
        catalog: &TagCatalog,
        snapshot: &Arc<Snapshot>,
        revision: &str,
        query: &'q WorkspaceQuery,
        safe: bool,
    ) -> Result<Place<'q>, CatalogError> {
        let addressed = query
            .scope
            .library_id()
            .map(|id| snapshot.addressed_provider(id))
            .transpose()?;
        let (query, proof, day) = if let (WorkspaceScope::SmartFolder { id, .. }, Some(provider)) =
            (&query.scope, addressed)
        {
            let library = self.provider(device, &provider.registration.library)?;
            let (query, proof, day) =
                self.smart_folder_query(snapshot, catalog, library, id, query, safe)?;
            (Cow::Owned(query), Some(proof), Some(day))
        } else {
            (Cow::Borrowed(query), None, None)
        };
        let mut key = place_key(revision, &query, &query.conditions)?;
        if let Some(day) = day {
            key = result_key((key, day))?;
        }
        let saved_conditions = proof.is_some() && !query.conditions.conditions.is_empty();
        let mut filters = TrackedFilters(BTreeMap::new(), proof);
        // A whole-library tree the sequence index answers is tracked too: its compact
        // membership lets the wall skip the image-by-image merge.
        let track_membership = saved_conditions
            || needs_membership_revision(&query.conditions)
            || (query.scope == WorkspaceScope::All
                && crate::library::provider::MatchIds::compactable(&query.conditions));
        let searches_paths = query
            .conditions
            .conditions
            .iter()
            .flat_map(|condition| &condition.any)
            .any(|term| matches!(term, Term::Text { .. }));
        if track_membership || searches_paths {
            for p in &snapshot.providers {
                let Some(scope) = provider_scope(p, &query.scope) else {
                    continue;
                };
                let id = &p.registration.library.id;
                let library = self.provider(device, &p.registration.library)?;
                if !track_membership && !library.has_untracked_eagle_source()? {
                    continue;
                }
                let tree = snapshot.conditions_for(&query.conditions, id, safe);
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
        }
        if track_membership || !filters.0.is_empty() {
            let versions: Vec<_> = filters
                .0
                .iter()
                .map(|(id, f)| (id, f.membership.fingerprint))
                .collect();
            key = result_key((key, versions))?;
        }
        Ok(Place {
            query,
            filters,
            key,
        })
    }

    fn sorted_rows(
        &mut self,
        device: &DeviceLibraries,
        snapshot: &Arc<Snapshot>,
        revision: &str,
        query: &WorkspaceQuery,
        safe: bool,
        filters: &TrackedFilters,
    ) -> Result<Arc<BrowseResult>, CatalogError> {
        let ordinary = query.scope == WorkspaceScope::All && query.conditions.conditions.is_empty();
        let slot = 1 + u8::from(safe) * 2 + u8::from(query.stack_sets);
        let complete = query.scope == WorkspaceScope::All && filters.covers_live_sources(snapshot);
        if complete {
            let key = place_key(revision, query, &ConditionTree::default())?;
            if let Some(rows) = self.browse_cache.get(&key) {
                return Ok(rows);
            }
        }
        if (ordinary || complete)
            && let Some(rows) = BrowseResult::restore(&self.conn, slot, snapshot)
        {
            return Ok(Arc::new(rows));
        }
        self.browse_cache.builds += 1;
        let rows = collect_rows(snapshot, query, safe, filters, |r| self.provider(device, r))?;
        if ordinary {
            rows.store(&self.conn, slot);
        }
        Ok(Arc::new(rows))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_paging_cursor_formats_and_error_precedence() {
        assert_eq!(parse_page("k:42", Some("k")).unwrap(), ("k", 42));
        assert!(matches!(
            parse_page("old:bad", Some("k")),
            Err(Error::CursorExpired)
        ));
        assert!(matches!(
            parse_page("k:2:3", Some("k")),
            Err(Error::InvalidCursor)
        ));
        assert_eq!(color_cursor("k:2:3").unwrap(), ("k", 2, 3));
        for invalid in ["k", "k:2", "k:bad:3", "k:2:3:4", "k:2:4294967296"] {
            assert!(matches!(color_cursor(invalid), Err(Error::InvalidCursor)));
        }
    }
}
