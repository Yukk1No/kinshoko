use super::*;
use crate::error_projection::{ErrorKind, Failure};

pub(super) struct Matches {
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
        Ok(match requested {
            None => matches
                .rows
                .rows
                .iter()
                .map(|row| row.card.clone())
                .collect(),
            Some(ids) => matches.rows.review(ids),
        })
    }

    pub(super) fn matching_rows(
        &mut self,
        device: &DeviceLibraries,
        snapshot: &Snapshot,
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
        let key = digest(&serde_json::to_vec(&(
            revision,
            &query.scope,
            &query.conditions,
            query.stack_sets,
        ))?);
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
        // 按分级查找的结果不复用：来源分级没跨过安全模式范围时不推进修订号。打标失败的记录变了
        // （记下、重试）也不推进修订号，按自动标签未完成查找的结果同样不复用（#475）。
        let reuse = !uncached(&query.conditions);
        let cached = reuse.then(|| self.browse_cache.get(&key)).flatten();
        let hit = cached.is_some();
        let collecting = std::time::Instant::now();
        let rows = match cached {
            Some(rows) => rows,
            None => {
                self.browse_cache.builds += 1;
                let rows = collect_rows(snapshot, query, safe, |r| self.provider(device, r))?;
                crate::diagnostics::took("浏览：排出结果", collecting, Some(rows.len()));
                std::sync::Arc::new(BrowseResult::new(rows))
            }
        };
        Ok(Matches {
            offset,
            key,
            rows,
            cache_on_confirm: reuse && !hit,
        })
    }
}
