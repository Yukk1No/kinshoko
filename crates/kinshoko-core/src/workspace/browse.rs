//! 工作区的图片墙浏览与单张卡片。
use super::*;

// A hash has no colon. Length-prefix the library so even opaque IDs are unambiguous.
pub(super) fn copy_id(lib: &str, image: &ProviderImage) -> String {
    format!("{}:{}:{}{}", image.sha256, lib.len(), lib, image.id)
}
pub(super) fn byte_id(id: &str) -> &str {
    id.split_once(':').map_or(id, |(sha, _)| sha)
}

mod common_tags;
mod matches;
mod pack;
mod page;
use matches::{Matches, TrackedFilters};
pub use page::PendingPage;

mod result;
pub(super) use result::BrowseResult;
use result::{BrowseRow, ProviderMatch, Source};

/// 最近几组排好的浏览结果，键与游标里的相同（#288）：同一组结果翻页、从头重读只切片。
/// 键里含修订号、范围与条件，修订号一变旧结果就再也取不到，不需要另外失效。留几组而不是一组，
/// 免得两处用不同条件交替浏览时互相挤掉。特殊条件的键还包含各库匹配项的指纹。
#[derive(Default)]
pub(super) struct BrowseCache {
    small: ResultHistory,
    large: ResultHistory,
    builds: usize,
}
type ResultHistory = std::collections::VecDeque<(String, std::sync::Arc<BrowseResult>)>;

impl BrowseCache {
    pub(super) fn clear_results(&mut self) {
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
            catalog,
            &snapshot,
            &snapshot.status(safe).revision,
            query,
            safe,
        )?;
        let frozen = selection::FrozenSelection::from_browse(matched.rows.clone())?;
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

/// 条件里有没有修订号管不到的项：按有效分级匹配的（点选的分级，或文字也匹配某档分级的名称），
/// 或自动标签未完成。
fn needs_membership_revision(tree: &ConditionTree) -> bool {
    tree.conditions
        .iter()
        .flat_map(|c| &c.any)
        .any(|term| match term {
            Term::Rating { .. }
            | Term::TaggingUnfinished
            | Term::Folder { .. }
            | Term::SourceLink { .. }
            | Term::Collected { .. } => true,
            Term::Text { ratings, .. } => !ratings.is_empty(),
            Term::Tag { .. } | Term::Group { .. } => false,
        })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub(super) enum EffectiveSort {
    DeletedDesc,
    Spec(SortSpec),
}

impl EffectiveSort {
    pub(super) fn is_default_live(self) -> bool {
        matches!(
            self,
            Self::Spec(SortSpec {
                field: SortField::ImportedAt,
                direction: SortDirection::Desc,
            })
        )
    }

    fn is_ascending(self) -> bool {
        matches!(
            self,
            Self::Spec(SortSpec {
                direction: SortDirection::Asc,
                ..
            })
        )
    }
}

pub(super) fn effective_sort(scope: &WorkspaceScope, sort: Option<SortSpec>) -> EffectiveSort {
    match sort {
        Some(spec) => EffectiveSort::Spec(spec),
        None if matches!(
            scope,
            WorkspaceScope::Trash
                | WorkspaceScope::Library {
                    scope: BrowseScope::Trash,
                    ..
                }
        ) =>
        {
            EffectiveSort::DeletedDesc
        }
        None => EffectiveSort::Spec(SortSpec::default()),
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct AdditionKey<'a> {
    deleted_at: Option<i64>,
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
        deleted_at: match scope {
            WorkspaceScope::Trash
            | WorkspaceScope::Library {
                scope: BrowseScope::Trash,
                ..
            } => image.deleted_at,
            _ => None,
        },
        imported_at: match scope {
            WorkspaceScope::All | WorkspaceScope::Trash => image.imported_at,
            WorkspaceScope::Library { .. } | WorkspaceScope::SmartFolder { .. } => 0,
        },
        library_id: &provider.registration.library.id,
        seq: image.seq,
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SortPrimary<'a> {
    Deleted(Option<i64>, i64),
    ImportedAt(i64),
    Filename(&'a str),
    FileSize(i64),
    Resolution(u64),
}

impl Ord for SortPrimary<'_> {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        match (self, other) {
            (Self::Deleted(a_del, a_imp), Self::Deleted(b_del, b_imp)) => {
                a_del.cmp(b_del).then_with(|| a_imp.cmp(b_imp))
            }
            (Self::ImportedAt(a), Self::ImportedAt(b)) => a.cmp(b),
            (Self::Filename(a), Self::Filename(b)) => a.cmp(b),
            (Self::FileSize(a), Self::FileSize(b)) => a.cmp(b),
            (Self::Resolution(a), Self::Resolution(b)) => a.cmp(b),
            _ => unreachable!("all rows in a query share one EffectiveSort"),
        }
    }
}

impl PartialOrd for SortPrimary<'_> {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct SortKey<'a> {
    primary: SortPrimary<'a>,
    library_id: &'a str,
    seq: i64,
}

fn sort_key<'a>(
    sort: EffectiveSort,
    scope: &WorkspaceScope,
    provider: &'a Provider,
    image: &'a ProviderImage,
) -> SortKey<'a> {
    let primary = match sort {
        EffectiveSort::DeletedDesc => SortPrimary::Deleted(
            image.deleted_at,
            match scope {
                WorkspaceScope::All | WorkspaceScope::Trash => image.imported_at,
                WorkspaceScope::Library { .. } | WorkspaceScope::SmartFolder { .. } => 0,
            },
        ),
        EffectiveSort::Spec(SortSpec {
            field: SortField::ImportedAt,
            ..
        }) => SortPrimary::ImportedAt(image.imported_at),
        EffectiveSort::Spec(SortSpec {
            field: SortField::Filename,
            ..
        }) => SortPrimary::Filename(&image.original_name),
        EffectiveSort::Spec(SortSpec {
            field: SortField::FileSize,
            ..
        }) => SortPrimary::FileSize(image.size),
        EffectiveSort::Spec(SortSpec {
            field: SortField::Resolution,
            ..
        }) => SortPrimary::Resolution(u64::from(image.width) * u64::from(image.height)),
    };
    SortKey {
        primary,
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
        WorkspaceScope::Trash => Some(BrowseScope::Trash),
        WorkspaceScope::Library { library_id, scope }
            if *library_id == provider.registration.library.id =>
        {
            Some(scope.clone())
        }
        WorkspaceScope::SmartFolder { library_id, .. }
            if *library_id == provider.registration.library.id =>
        {
            Some(BrowseScope::All)
        }
        WorkspaceScope::Library { .. } | WorkspaceScope::SmartFolder { .. } => None,
    }
}

/// 一组浏览结果：每个来源各自跑完整的查找，再按字节身份合并，按指定顺序排序。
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
    let sort = effective_sort(&query.scope, query.sort);
    let ordinary = query.conditions.conditions.is_empty();
    if query.scope == WorkspaceScope::All
        && (ordinary || !filters.0.is_empty())
        && let EffectiveSort::Spec(SortSpec {
            field: SortField::ImportedAt,
            direction,
        }) = sort
    {
        let compact: Option<Vec<_>> = snapshot
            .providers
            .iter()
            .map(|p| {
                if p.registration.unavailable.is_some() {
                    return Some(ProviderMatch::Outside);
                }
                if ordinary {
                    return Some(ProviderMatch::Live);
                }
                let ids = &filters.0.get(&p.registration.library.id)?.membership.ids;
                (!matches!(ids.as_ref(), MatchIds::Listed(_)))
                    .then(|| ProviderMatch::Compact(ids.clone()))
            })
            .collect();
        if let Some(providers) = compact {
            return Ok(BrowseResult::from_order(
                snapshot.clone(),
                providers,
                safe,
                query.stack_sets,
                direction == SortDirection::Asc,
            ));
        }
    }
    let ascending = sort.is_ascending();
    let mut providers = Vec::with_capacity(snapshot.providers.len());
    // Record the chosen source and leading matching sort key together. In particular, a
    // shared original can be displayed from one library and sorted by another library.
    let mut matched = FastMap::default();
    let mut copies = Vec::new();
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
                &snapshot.conditions_for(&query.conditions, id, safe),
            )?;
            if library.provider_revision()? != (provider.list, provider.revision) {
                return Err(Error::CursorExpired.into());
            }
            ProviderMatch::Filtered(std::sync::Arc::new(found))
        };
        let mut record = |i, image: &'s ProviderImage| {
            let source = (p, i);
            let key = sort_key(sort, &query.scope, provider, image);
            if query.scope == WorkspaceScope::Trash {
                if !safe || !snapshot.adult.contains(&image.sha256) {
                    copies.push((key, image.sha256.as_str(), source));
                }
                return;
            }
            let (leading, shown) = matched
                .entry(image.sha256.as_str())
                .or_insert((key, source));
            *leading = if ascending {
                (*leading).min(key)
            } else {
                (*leading).max(key)
            };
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
    // A trash row is one independently restorable copy, even with set stacking on.
    if query.scope == WorkspaceScope::Trash {
        copies.sort_unstable_by(|(a_key, a_sha, _), (b_key, b_sha, _)| {
            let ord = if ascending {
                a_key.cmp(b_key)
            } else {
                b_key.cmp(a_key)
            };
            ord.then_with(|| a_sha.cmp(b_sha))
        });
        let rows = copies
            .into_iter()
            .map(|(_, _, source)| BrowseRow::Image(source))
            .collect();
        return Ok(BrowseResult::trash(snapshot.clone(), providers, rows));
    }
    let mut sorted: Vec<_> = matched
        .into_iter()
        .filter(|(sha, _)| !safe || !snapshot.adult.contains(sha))
        .collect();
    sorted.sort_unstable_by(|(a_sha, (a_key, _)), (b_sha, (b_key, _))| {
        let ord = if ascending {
            a_key.cmp(b_key)
        } else {
            b_key.cmp(a_key)
        };
        ord.then_with(|| a_sha.cmp(b_sha))
    });
    let rows = if query.stack_sets {
        stack(sorted.into_iter().map(|(_, (_, shown @ (p, i)))| {
            let provider = &snapshot.providers[p];
            let image = &provider.images[i];
            let set = snapshot.image_set_page(image);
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

impl Snapshot {
    // Match WallOrder: prefer this copy, then the first source in provider order.
    // Only membership is inherited. The caller still owns the source and its tags.
    pub(super) fn image_set_page<'a>(
        &'a self,
        image: &'a ProviderImage,
    ) -> Option<&'a crate::library::image_set::ImageSetPage> {
        image.set.as_ref().or_else(|| {
            self.order
                .duplicates
                .get(&image.sha256)?
                .iter()
                .find_map(|&(p, i)| self.providers[p].images[i].set.as_ref())
        })
    }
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
