//! 工作区的图片墙浏览与单张卡片。
use super::*;

mod matches;
use matches::{Matches, TrackedFilters};

mod result;
use result::{BrowseResult, BrowseRow, ProviderMatch, Source};

/// 最近几组排好的浏览结果，键与游标里的相同（#288）：同一组结果翻页、从头重读只切片。
/// 键里含修订号、范围与条件，修订号一变旧结果就再也取不到，不需要另外失效。留几组而不是一组，
/// 免得两处用不同条件交替浏览时互相挤掉。特殊条件的键还包含各库匹配项的指纹。
#[derive(Default)]
pub(super) struct BrowseCache {
    small: ResultHistory,
    large: ResultHistory,
    builds: usize,
    frozen: Option<(std::sync::Weak<BrowseResult>, selection::FrozenSelection)>,
}
type ResultHistory = std::collections::VecDeque<(String, std::sync::Arc<BrowseResult>)>;

impl BrowseCache {
    pub(super) fn clear_results(&mut self) {
        self.frozen = None;
        self.small.clear();
        self.large.clear();
    }
    const KEEP: usize = 4;
    fn get(&mut self, key: &str) -> Option<std::sync::Arc<BrowseResult>> {
        for history in [&mut self.small, &mut self.large] {
            if let Some(at) = history.iter().position(|(k, _)| k == key) {
                let hit = history.remove(at)?;
                let rows = hit.1.clone();
                history.push_front(hit);
                return Some(rows);
            }
        }
        None
    }
    fn put(&mut self, key: String, rows: std::sync::Arc<BrowseResult>) {
        // Refining a short text result should not evict and synchronously
        // destroy the large result the artist will return to on clearing it.
        let history = if rows.is_small() {
            &mut self.small
        } else {
            &mut self.large
        };
        history.push_front((key, rows));
        history.truncate(Self::KEEP);
    }
}

impl Workspace {
    /// Visit the same ordered cells used by the wall, including every page of a stack.
    /// A freeze needs neither placeholders nor a whole wall of materialized cards.
    pub(super) fn freeze_rows(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<(selection::FrozenSelection, Generation), CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let matched = self.matching_rows(
            device,
            &snapshot,
            &snapshot.status(safe).revision,
            query,
            safe,
        )?;
        let frozen = if let Some((rows, template)) = &self.browse_cache.frozen
            && rows.ptr_eq(&std::sync::Arc::downgrade(&matched.rows))
        {
            template.fresh_handle()
        } else {
            let mut template = selection::FrozenSelection::default();
            for offset in (0..matched.rows.len()).step_by(128) {
                for row in matched.rows.window(offset, 128) {
                    template.push_row(row)?;
                }
            }
            let frozen = template.fresh_handle();
            self.browse_cache.frozen = Some((std::sync::Arc::downgrade(&matched.rows), template));
            frozen
        };
        if self.snapshot(device, catalog)?.generation != snapshot.generation {
            return Err(Error::CursorExpired.into());
        }
        matched.filters.confirm()?;
        if matched.cache_on_confirm {
            self.browse_cache.put(matched.key, matched.rows);
        }
        Ok((frozen, snapshot.generation.clone()))
    }

    /// 浏览结果重算了几次（#288）：同一组结果的翻页与重读不该增加它。只供测试观察。
    #[doc(hidden)]
    pub fn browse_builds(&self) -> usize {
        self.browse_cache.builds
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
        // 分段耗时（#288、#313）：记进运行日志，与应用壳的总耗时对照。
        let started = std::time::Instant::now();
        let snapshot = self.snapshot(device, catalog)?;
        crate::diagnostics::took("浏览：取快照", started, None);
        let status = snapshot.status(safe);
        let Matches {
            offset,
            key,
            rows,
            cache_on_confirm,
            filters,
        } = self.matching_rows(device, &snapshot, &status.revision, query, safe)?;
        let total = rows.len() as u32;
        let images = query.stack_sets.then_some(rows.images() as u32);
        let limit = query.limit.clamp(1, 1000) as usize;
        let next = offset.saturating_add(limit);
        let next_cursor = (next < rows.len()).then(|| format!("{key}:{next}"));
        let cards = rows.window(offset, limit);
        let sources = snapshot
            .providers
            .iter()
            .filter(|p| {
                // 一摞里露出的页可能来自别的资料库，也要读它的占位图。
                cards
                    .iter()
                    .chain(stacked_pages(&cards))
                    .any(|c| c.library_id == p.registration.library.id)
            })
            .map(|p| p.registration.library.clone())
            .collect();
        Ok(PendingPage {
            page: WorkspacePage {
                cards,
                total,
                images,
                next_cursor,
                status,
            },
            revision: snapshot.status.revision.clone(),
            sources,
            known: query.known_placeholders.iter().cloned().collect(),
            built: cache_on_confirm.then_some((key, rows)),
            filters,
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
        if self.snapshot(device, catalog)?.status.revision != pending.revision {
            return Err(Error::CursorExpired.into());
        }
        pending.filters.confirm()?;
        if let Some((key, rows)) = pending.built {
            self.browse_cache.put(key, rows);
        }
        Ok(pending.page)
    }
    /// 一张图的卡片，与图片墙（[`Self::browse`]）同样构成：id 是字节身份，带全部来源，显示所请求的
    /// 那份来源。给不经图片墙打开的入口用（钉图“在 Kinshoko 中打开”），查看器里的整理据此核对来源。
    /// 没有查找条件，“符合当前查找”只标所请求的来源。
    pub fn card(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        image_id: &str,
        safe: bool,
    ) -> Result<WorkspaceCard, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let hash = snapshot
            .identity(library_id, image_id)
            .ok_or(Error::UnknownImage)?
            .clone();
        let adult = snapshot.adult.contains(&hash);
        if safe && adult {
            return Err(Error::UnknownImage.into());
        }
        let mut shown = None;
        let mut sources = Vec::new();
        if let Some(entries) = snapshot.by_sha256().get(&hash) {
            for &(provider_index, image_index) in entries {
                let provider = &snapshot.providers[provider_index];
                let image = &provider.images[image_index];
                let requested =
                    provider.registration.library.id == library_id && image.id == image_id;
                if requested {
                    shown = Some((provider, image));
                }
                sources.push(WorkspaceSource {
                    library_id: provider.registration.library.id.clone(),
                    library_name: provider.registration.library.name.clone(),
                    image_id: image.id.clone(),
                    deleted: image.deleted,
                    unavailable: provider.registration.unavailable.clone(),
                    matches: requested,
                });
            }
        }
        let (provider, image) = shown.ok_or(Error::UnknownImage)?;
        Ok(WorkspaceCard {
            width: image.width,
            height: image.height,
            placeholder: self
                .provider(device, &provider.registration.library)?
                .placeholders(&[&hash])?
                .remove(&hash),
            adult,
            library_id: library_id.into(),
            image_id: image_id.into(),
            sources,
            id: hash,
            set: None,
        })
    }
}

/// 浏览的一页，还不带占位图（#313），见 [`Workspace::browse_rows`]。
pub struct PendingPage {
    filters: TrackedFilters,
    page: WorkspacePage,
    /// 取这一页时的快照修订号，[`Workspace::confirm`] 按它复核。
    revision: String,
    /// 当页卡片显示用的来源。
    sources: Vec<crate::RegisteredLibrary>,
    /// 调用方已经有占位图的卡片，不再读。
    known: BTreeSet<String>,
    /// 新算出的一组结果，复核通过后才留着复用。
    built: Option<(String, std::sync::Arc<BrowseResult>)>,
}

impl PendingPage {
    /// 只为这一页读占位图：按显示用的来源分组，每个资料库一条查询，用 `gate` 长期握着的只读句柄，
    /// 不拿全局锁；调用方已有的不读。卡片 id 就是原图字节的 SHA-256。句柄不在手里或读不出时这些卡片不带占位图
    /// （界面退回中性底色），不影响这一页。
    pub fn fill_placeholders(&mut self, gate: &ImageGate) {
        let cards = &mut self.page.cards;
        let mut found = std::collections::HashMap::new();
        for source in &self.sources {
            let Some(library) = gate.held(source) else {
                continue;
            };
            // 一摞的封面就是卡片本身；露在下面的几层与它一起读。
            let shas = cards
                .iter()
                .chain(stacked_pages(cards))
                .filter(|c| c.library_id == source.id && !self.known.contains(&c.id))
                .map(|c| c.id.as_str())
                .collect::<Vec<_>>();
            if let Ok(placeholders) = library.placeholders(&shas) {
                found.extend(placeholders);
            }
        }
        for card in cards.iter_mut() {
            card.placeholder = found.get(&card.id).cloned();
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

/// 条件里有没有修订号管不到的项：按有效分级匹配的（点选的分级，或文字也匹配某档分级的名称），
/// 或自动标签未完成。
fn needs_membership_revision(tree: &ConditionTree) -> bool {
    tree.conditions
        .iter()
        .flat_map(|c| &c.any)
        .any(|term| match term {
            Term::Rating { .. } => true,
            Term::Text { ratings, .. } => !ratings.is_empty(),
            Term::TaggingUnfinished => true,
            Term::Tag { .. } => false,
        })
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct AdditionKey<'a> {
    imported_at: i64,
    library_id: &'a str,
    seq: i64,
}

fn addition_key<'a>(
    scope: &WorkspaceScope,
    provider: &'a Provider,
    image: &ProviderImage,
) -> AdditionKey<'a> {
    AdditionKey {
        imported_at: match scope {
            WorkspaceScope::All => image.imported_at,
            WorkspaceScope::Library { .. } => 0,
        },
        library_id: &provider.registration.library.id,
        seq: image.seq,
    }
}

fn provider_scope(provider: &Provider, scope: &WorkspaceScope) -> Option<BrowseScope> {
    if provider.registration.unavailable.is_some() {
        return None;
    }
    match scope {
        WorkspaceScope::All => Some(BrowseScope::All),
        WorkspaceScope::Library { library_id, scope }
            if *library_id == provider.registration.library.id =>
        {
            Some(scope.clone())
        }
        WorkspaceScope::Library { .. } => None,
    }
}

/// 一组浏览结果：每个来源各自跑完整的查找，再按字节身份合并，按最新加入排序。
fn collect_rows<'s>(
    snapshot: &'s std::sync::Arc<Snapshot>,
    query: &WorkspaceQuery,
    safe: bool,
    filters: &TrackedFilters,
    reader: impl Fn(
        &crate::RegisteredLibrary,
    ) -> Result<std::sync::Arc<crate::library::Library>, CatalogError>,
) -> Result<BrowseResult, CatalogError> {
    use crate::library::provider::MatchIds;
    if query.scope == WorkspaceScope::All && !filters.0.is_empty() {
        let compact: Option<Vec<_>> = snapshot
            .providers
            .iter()
            .map(|p| {
                if p.registration.unavailable.is_some() {
                    return Some(ProviderMatch::Outside);
                }
                let ids = &filters.0.get(&p.registration.library.id)?.membership.ids;
                (!matches!(ids.as_ref(), MatchIds::Listed(_)))
                    .then(|| ProviderMatch::Compact(ids.clone()))
            })
            .collect();
        if let Some(providers) = compact {
            return Ok(BrowseResult::compact(
                snapshot.clone(),
                providers,
                safe,
                query.stack_sets,
            ));
        }
    }
    let mut providers = Vec::with_capacity(snapshot.providers.len());
    // Record the chosen source and latest matching addition together. In particular, a
    // shared original can be displayed from one library and sorted by another library.
    let mut matched = FastMap::default();
    for (p, provider) in snapshot.providers.iter().enumerate() {
        let Some(scope) = provider_scope(provider, &query.scope) else {
            providers.push(ProviderMatch::Outside);
            continue;
        };
        let id = &provider.registration.library.id;
        let membership = if scope == BrowseScope::All && query.conditions.conditions.is_empty() {
            ProviderMatch::Live
        } else if let Some(source) = filters.0.get(id) {
            match source.membership.ids.as_ref() {
                MatchIds::Listed(ids) => ProviderMatch::Filtered(ids.clone()),
                _ => ProviderMatch::Compact(source.membership.ids.clone()),
            }
        } else {
            let library = reader(&provider.registration.library)?;
            let found = library.provider_matches(
                &scope,
                &local_tree(&query.conditions, &snapshot.catalog, id),
            )?;
            if library.provider_revision()? != (provider.list, provider.revision) {
                return Err(Error::CursorExpired.into());
            }
            ProviderMatch::Filtered(std::sync::Arc::new(found))
        };
        let mut record = |i, image: &'s ProviderImage| {
            let source = (p, i);
            let added = addition_key(&query.scope, provider, image);
            let (newest, shown) = matched
                .entry(image.sha256.as_str())
                .or_insert((added, source));
            *newest = (*newest).max(added);
            *shown = (*shown).min(source);
        };
        if let ProviderMatch::Filtered(ids) = &membership
            && ids.len() < provider.images.len() / 8
        {
            for id in ids.iter() {
                if let Some((i, image)) = provider.images.locate(id) {
                    record(i, image);
                }
            }
        } else {
            for (i, image) in provider.images.iter().enumerate() {
                if membership.includes(image) {
                    record(i, image);
                }
            }
        }
        providers.push(membership);
    }
    let mut sorted: Vec<_> = matched
        .into_iter()
        .filter(|(sha, _)| !safe || !snapshot.adult.contains(sha))
        .collect();
    sorted.sort_unstable_by(|(a, (a_key, _)), (b, (b_key, _))| {
        b_key.cmp(a_key).then_with(|| a.cmp(b))
    });
    let rows = if query.stack_sets {
        stack(sorted.into_iter().map(|(sha, (_, shown @ (p, i)))| {
            let provider = &snapshot.providers[p];
            let image = &provider.images[i];
            let set = image.set.as_ref().or_else(|| {
                snapshot.by_sha256()[sha]
                    .iter()
                    .find_map(|&(p, i)| snapshot.providers[p].images[i].set.as_ref())
            });
            (set, addition_key(&query.scope, provider, image), shown)
        }))
    } else {
        sorted
            .into_iter()
            .map(|(_, (_, shown))| BrowseRow::Image(shown))
            .collect()
    };
    Ok(BrowseResult::new(snapshot.clone(), providers, rows))
}

/// 同一图集的卡片合成一格（#418），占最新那一页的位置；封面是页序最前的一页。一次遍历，O(n)
/// 加各图集内的排序。只剩一页的图集照常是单张。
fn stack<'a>(
    rows: impl Iterator<
        Item = (
            Option<&'a crate::library::image_set::ImageSetPage>,
            AdditionKey<'a>,
            Source,
        ),
    >,
) -> Vec<BrowseRow> {
    // Single images already are complete rows. Allocate page arrays only for actual sets.
    let mut cells = Vec::new();
    let mut sets = std::collections::HashMap::<
        &str,
        (usize, Vec<(Option<u32>, AdditionKey<'a>, Source)>),
    >::new();
    for (set, added, source) in rows {
        if let Some(set) = set {
            let (_, pages) = sets.entry(&set.key).or_insert_with(|| {
                cells.push(BrowseRow::Image(source));
                (cells.len() - 1, Vec::new())
            });
            pages.push((set.page, added, source));
        } else {
            cells.push(BrowseRow::Image(source));
        }
    }
    for (key, (at, mut pages)) in sets {
        if pages.len() > 1 {
            pages.sort_by_key(|(page, added, _)| (page.is_none(), *page, *added));
            cells[at] = BrowseRow::Set {
                key: key.to_owned(),
                pages: pages.into_iter().map(|(.., source)| source).collect(),
            };
        }
    }
    cells
}
