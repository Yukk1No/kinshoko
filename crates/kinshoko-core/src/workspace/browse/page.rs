use super::*;

impl Workspace {
    pub(super) fn with_selection<T>(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
        project: impl FnOnce(&BrowseResult) -> Result<T, CatalogError>,
    ) -> Result<T, CatalogError> {
        let window = self.browse_window(device, catalog, query, safe)?;
        let value = project(&window.matches.rows)?;
        self.confirm_page(device, catalog, window.matches.into_proof(window.revision))?;
        Ok(value)
    }

    /// 浏览一页：[`Self::browse_rows`]、读占位图、[`Self::confirm`] 连着做。应用壳在锁外读占位图，
    /// 分开调用这三步。
    pub fn browse(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<WorkspacePage, CatalogError> {
        let mut pending = self.browse_rows(device, catalog, query, safe)?;
        pending.fill_placeholders(&self.gate);
        self.confirm(device, catalog, pending)
    }
    /// 浏览一页的行，还不带占位图（#313）：只切出当页的卡片，占位图由调用方在锁外读
    /// （[`PendingPage::fill_placeholders`]），读完交给 [`Self::confirm`] 复核。
    pub fn browse_rows(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<PendingPage, CatalogError> {
        Ok(self
            .browse_window(device, catalog, query, safe)?
            .materialize(query))
    }

    pub(crate) fn browse_window(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<BrowseWindow, CatalogError> {
        // 分段耗时（#288、#313）：记进运行日志，与应用壳的总耗时对照。
        let started = std::time::Instant::now();
        let snapshot = self.snapshot(device, catalog)?;
        crate::diagnostics::took("浏览：取快照", started, None);
        let status = snapshot.status(safe);
        let matches =
            self.matching_rows(device, catalog, &snapshot, &status.revision, query, safe)?;
        Ok(BrowseWindow {
            matches,
            status,
            revision: snapshot.status.revision.clone(),
        })
    }

    /// 读完占位图再复核一次，复用结果时也一样：这期间某张图被封印，就不能带着旧的 `adult` 和
    /// 占位图交出去。Includes registration, catalog and changes in providers that did not match
    /// this query.
    pub fn confirm(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        pending: PendingPage,
    ) -> Result<WorkspacePage, CatalogError> {
        self.confirm_page(device, catalog, pending.proof)?;
        Ok(pending.page)
    }

    pub(crate) fn confirm_page(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        pending: PageProof,
    ) -> Result<(), CatalogError> {
        if self.snapshot(device, catalog)?.status.revision != pending.revision {
            return Err(Error::CursorExpired.into());
        }
        pending.filters.confirm()?;
        if let Some((key, rows)) = pending.built {
            self.browse_cache.put(key, rows);
        }
        Ok(())
    }
}

pub(crate) struct BrowseWindow {
    matches: Matches,
    status: WorkspaceStatus,
    revision: String,
}

impl Matches {
    fn into_proof(self, revision: String) -> PageProof {
        PageProof {
            revision,
            filters: self.filters,
            built: self.cache_on_confirm.then_some((self.key, self.rows)),
        }
    }
}

impl BrowseWindow {
    pub(crate) fn materialize(self, query: &WorkspaceQuery) -> PendingPage {
        let Matches {
            offset,
            ref key,
            ref rows,
            palettes,
            ..
        } = self.matches;
        let total = rows.len() as u32;
        let images = query.stack_sets.then_some(rows.images() as u32);
        let limit = query.limit.clamp(1, 1000) as usize;
        let next = offset.saturating_add(limit);
        let next_cursor = (next < rows.len()).then(|| match palettes {
            None => format!("{key}:{next}"),
            // 之后几页仍用这一批色卡排出的顺序。
            Some(palettes) => format!("{key}:{next}:{}", palettes.version),
        });
        let cards = rows.window(offset, limit);
        PendingPage {
            proof: self.matches.into_proof(self.revision),
            page: WorkspacePage {
                cards,
                total,
                images,
                next_cursor,
                palettes,
                status: self.status,
            },
            known: query.known_placeholders.iter().cloned().collect(),
        }
    }
}

/// 浏览的一页，还不带占位图（#313），见 [`Workspace::browse_rows`]。
pub struct PendingPage {
    pub(crate) proof: PageProof,
    pub(crate) page: WorkspacePage,
    known: BTreeSet<String>,
}

pub(crate) struct PageProof {
    revision: String,
    filters: TrackedFilters,
    built: Option<(String, std::sync::Arc<BrowseResult>)>,
}

impl PageProof {
    pub(super) fn new(snapshot: &Snapshot, filters: TrackedFilters) -> Self {
        Self {
            revision: snapshot.status.revision.clone(),
            filters,
            built: None,
        }
    }
}

impl PendingPage {
    /// Leave the sorted rows out of the browse cache, for reads beside the wall whose results
    /// nobody pages through.
    pub(crate) fn uncached(mut self) -> Self {
        self.proof.built = None;
        self
    }

    /// 只为这一页读占位图：按显示用的来源分组，每个资料库一条查询，用 `gate` 长期握着的只读句柄，
    /// 不拿全局锁；调用方已有的不读。句柄不在手里或读不出时这些卡片不带占位图
    /// （界面退回中性底色），不影响这一页。
    pub fn fill_placeholders(&mut self, gate: &ImageGate) {
        let cards = &mut self.page.cards;
        let mut found = std::collections::HashMap::new();
        let mut groups = std::collections::HashMap::<&str, Vec<&str>>::new();
        for card in cards.iter().chain(stacked_pages(cards)) {
            if !self.known.contains(&card.id) {
                groups
                    .entry(&card.library_id)
                    .or_default()
                    .push(byte_id(&card.id));
            }
        }
        for registration in &self.page.status.libraries {
            let source = &registration.library;
            let Some(shas) = groups.remove(source.id.as_str()) else {
                continue;
            };
            let Some(library) = gate.held(source) else {
                continue;
            };
            if let Ok(placeholders) = library.placeholders(&shas) {
                found.extend(placeholders);
            }
        }
        for card in cards.iter_mut() {
            card.placeholder = found.get(byte_id(&card.id)).cloned();
            if let Some(set) = &mut card.set {
                for page in set.pages.iter_mut().take(STACK_PLACEHOLDER_PAGES) {
                    page.placeholder = found.get(&page.id).cloned();
                }
            }
        }
    }
}

/// 各摞里带占位图的页，封面除外。
fn stacked_pages(cards: &[WorkspaceCard]) -> impl Iterator<Item = &WorkspaceCard> {
    cards.iter().flat_map(|card| {
        card.set
            .iter()
            .flat_map(|set| set.pages.iter().take(STACK_PLACEHOLDER_PAGES))
            .filter(move |page| page.id != card.id)
    })
}
