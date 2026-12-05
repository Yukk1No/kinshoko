//! 工作区的图片墙浏览与单张卡片。
use super::*;

mod matches;
use matches::{Matches, TrackedFilters};

/// 一组浏览结果里的一张卡片。占位图不属于结果，按页现取，所以这里的 `card` 不带它
/// （`placeholder` 为 `None`）。
struct BrowseRow {
    card: WorkspaceCard,
}

/// One confirmed query result, with a compact byte-identity index over its individual pages.
/// The index borrows the identity strings through row/page coordinates.
struct BrowseResult {
    rows: Vec<BrowseRow>,
    by_id: Vec<(usize, usize)>,
}

impl BrowseResult {
    fn new(rows: Vec<BrowseRow>) -> Self {
        let mut result = Self {
            rows,
            by_id: Vec::new(),
        };
        let mut by_id: Vec<_> = result
            .rows
            .iter()
            .enumerate()
            .flat_map(|(row, item)| {
                (0..item.card.set.as_ref().map_or(1, |set| set.pages.len()))
                    .map(move |page| (row, page))
            })
            .collect();
        by_id.sort_unstable_by(|&a, &b| result.image(a).id.cmp(&result.image(b).id));
        result.by_id = by_id;
        result
    }

    fn image(&self, (row, page): (usize, usize)) -> &WorkspaceCard {
        let card = &self.rows[row].card;
        card.set.as_ref().map_or(card, |set| &set.pages[page])
    }

    fn review(&self, ids: &std::collections::HashSet<String>) -> Vec<WorkspaceCard> {
        let mut hits: Vec<_> = ids
            .iter()
            .filter_map(|id| {
                let at = self
                    .by_id
                    .binary_search_by(|&position| self.image(position).id.cmp(id))
                    .ok()?;
                Some(self.by_id[at])
            })
            .collect();
        hits.sort_unstable();
        hits.into_iter()
            .map(|position| self.image(position).clone())
            .collect()
    }
}

/// 最近几组排好的浏览结果，键与游标里的相同（#288）：同一组结果翻页、从头重读只切片。
/// 键里含修订号、范围与条件，修订号一变旧结果就再也取不到，不需要另外失效。留几组而不是一组，
/// 免得两处用不同条件交替浏览时互相挤掉。特殊条件的键还包含各库匹配项的指纹。
#[derive(Default)]
pub(super) struct BrowseCache {
    results: std::collections::VecDeque<(String, std::sync::Arc<BrowseResult>)>,
    builds: usize,
}
impl BrowseCache {
    const KEEP: usize = 4;
    fn get(&mut self, key: &str) -> Option<std::sync::Arc<BrowseResult>> {
        let at = self.results.iter().position(|(k, _)| k == key)?;
        let hit = self.results.remove(at)?;
        self.results.push_front(hit);
        self.results.front().map(|(_, rows)| rows.clone())
    }
    fn put(&mut self, key: String, rows: std::sync::Arc<BrowseResult>) {
        self.results.push_front((key, rows));
        self.results.truncate(Self::KEEP);
    }
}

impl Workspace {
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
        let total = rows.rows.len() as u32;
        let images = query.stack_sets.then_some(rows.by_id.len() as u32);
        let limit = query.limit.clamp(1, 1000) as usize;
        let next = offset.saturating_add(limit);
        let next_cursor = (next < rows.rows.len()).then(|| format!("{key}:{next}"));
        let cards = rows
            .rows
            .iter()
            .skip(offset)
            .take(limit)
            .map(|row| row.card.clone())
            .collect::<Vec<_>>();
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
            .identities
            .get(&(library_id.into(), image_id.into()))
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
fn collect_rows(
    snapshot: &Snapshot,
    query: &WorkspaceQuery,
    safe: bool,
    filters: &TrackedFilters,
    reader: impl Fn(
        &crate::RegisteredLibrary,
    ) -> Result<std::sync::Arc<crate::library::Library>, CatalogError>,
) -> Result<Vec<BrowseRow>, CatalogError> {
    use std::borrow::Cow;
    let mut matches = BTreeMap::<String, Cow<'_, BTreeSet<String>>>::new();
    for provider in &snapshot.providers {
        let Some(scope) = provider_scope(provider, &query.scope) else {
            continue;
        };
        let id = &provider.registration.library.id;
        if let Some(source) = filters.0.get(id) {
            matches.insert(id.clone(), Cow::Borrowed(&source.membership.ids));
            continue;
        }
        let tree = local_tree(&query.conditions, &snapshot.catalog, id);
        let library = reader(&provider.registration.library)?;
        let found = library.provider_matches(&scope, &tree)?;
        if library.provider_revision()? != (provider.list, provider.revision) {
            return Err(Error::CursorExpired.into());
        }
        matches.insert(id.clone(), Cow::Owned(found));
    }
    let matched = |provider: &Provider, image: &ProviderImage| {
        matches
            .get(&provider.registration.library.id)
            .is_some_and(|ids| ids.contains(&image.id))
    };
    let mut matched_hashes = std::collections::HashSet::<&str>::new();
    for (library_id, image_ids) in &matches {
        for image_id in image_ids.iter() {
            if let Some(hash) = snapshot
                .identities
                .get(&(library_id.clone(), image_id.clone()))
            {
                matched_hashes.insert(hash.as_str());
            }
        }
    }
    let by_sha256 = snapshot.by_sha256();
    let mut rows = Vec::new();
    for id in matched_hashes {
        let adult = snapshot.adult.contains(id);
        if safe && adult {
            continue;
        }
        let Some(entries) = by_sha256.get(id) else {
            continue;
        };
        let sources: Vec<(&Provider, &ProviderImage)> = entries
            .iter()
            .map(|&(p_idx, i_idx)| {
                (
                    &snapshot.providers[p_idx],
                    &snapshot.providers[p_idx].images[i_idx],
                )
            })
            .collect();
        let mut matching = sources.iter().copied().filter(|(p, i)| matched(p, i));
        let Some((provider, image)) = matching.next() else {
            continue;
        };
        let source_library = &provider.registration.library.id;
        // 显示用的那份认出的图集优先；它认不出时看同一份字节的其他来源。
        let set = image
            .set
            .clone()
            .or_else(|| sources.iter().find_map(|(_, i)| i.set.clone()));
        let shown = addition_key(&query.scope, provider, image);
        let newest = matching
            .map(|(p, i)| addition_key(&query.scope, p, i))
            .fold(shown, std::cmp::max);
        rows.push((
            newest,
            set,
            shown,
            BrowseRow {
                card: WorkspaceCard {
                    id: id.to_owned(),
                    width: image.width,
                    height: image.height,
                    adult,
                    placeholder: None,
                    library_id: source_library.clone(),
                    image_id: image.id.clone(),
                    sources: sources
                        .iter()
                        .map(|(p, i)| WorkspaceSource {
                            library_id: p.registration.library.id.clone(),
                            library_name: p.registration.library.name.clone(),
                            image_id: i.id.clone(),
                            deleted: i.deleted,
                            unavailable: p.registration.unavailable.clone(),
                            matches: matched(p, i),
                        })
                        .collect(),
                    set: None,
                },
            },
        ));
    }
    rows.sort_by(|a, b| b.0.cmp(&a.0).then(a.3.card.id.cmp(&b.3.card.id)));
    if !query.stack_sets {
        return Ok(rows.into_iter().map(|(.., row)| row).collect());
    }
    Ok(stack(
        rows.into_iter()
            .map(|(_, set, shown, row)| (set, shown, row.card)),
    ))
}

/// 同一图集的卡片合成一格（#418），占最新那一页的位置；封面是页序最前的一页。一次遍历，O(n)
/// 加各图集内的排序。只剩一页的图集照常是单张。
fn stack<'a>(
    rows: impl Iterator<
        Item = (
            Option<crate::library::image_set::ImageSetPage>,
            AdditionKey<'a>,
            WorkspaceCard,
        ),
    >,
) -> Vec<BrowseRow> {
    // 每格：图集键（单张为空）与各页（页码、加入先后、卡片）。
    type Cell<'a> = (
        Option<String>,
        Vec<(Option<u32>, AdditionKey<'a>, WorkspaceCard)>,
    );
    let mut cells: Vec<Cell<'a>> = Vec::new();
    let mut at = std::collections::HashMap::<String, usize>::new();
    for (set, added, card) in rows {
        match set {
            None => cells.push((None, vec![(None, added, card)])),
            Some(set) => match at.get(&set.key) {
                Some(&i) => cells[i].1.push((set.page, added, card)),
                None => {
                    at.insert(set.key.clone(), cells.len());
                    cells.push((Some(set.key), vec![(set.page, added, card)]));
                }
            },
        }
    }
    cells
        .into_iter()
        .map(|(key, mut pages)| {
            let card = match key {
                Some(key) if pages.len() > 1 => {
                    // 认出页序的在前、按页序；认不出的随后，按加入的先后。
                    pages.sort_by_key(|(page, added, _)| (page.is_none(), *page, *added));
                    let pages: Vec<WorkspaceCard> =
                        pages.into_iter().map(|(.., card)| card).collect();
                    WorkspaceCard {
                        set: Some(WorkspaceImageSet {
                            key,
                            pages: pages.clone(),
                        }),
                        ..pages[0].clone()
                    }
                }
                _ => pages.remove(0).2,
            };
            BrowseRow { card }
        })
        .collect()
}
