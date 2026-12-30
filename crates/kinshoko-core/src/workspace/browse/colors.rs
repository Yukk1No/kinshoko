//! 按颜色找图：一个位置（范围、条件与安全模式都算过之后）的可见图片和它们的色卡。
//!
//! 图片墙、预告张数、颜色分布与取色预览都从同一份 [`ColorPool`] 算出，所以预告几张，点下去就是
//! 几张。色卡先由会话在锁外查进内存（[`Workspace::unread_palettes`]），这里只取用；遇到还没查过
//! 的内容就按游标过期处理，由会话补查再来，不当成没有色卡。
use super::matches::Matches;
use super::*;
use crate::error_projection::Failure;
use crate::library::{ColorQuery, CompactPaletteRow, PaletteSpread};
use crate::palette_cache::PaletteKey;
use crate::palette_table::{Cards, PaletteTable, Seen};
use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, OnceLock};

/// 一个位置里可见的图，每份原图一行（回收站里每份副本一行），顺序同没有颜色条件时的墙。
pub(crate) struct ColorPool {
    base: Arc<BrowseResult>,
    /// 算好的色卡，和它在 `base` 里的行号。
    cards: Vec<CompactPaletteRow>,
    at: Vec<u32>,
    /// 还没算完的行号。
    pending: Vec<u32>,
    version: u32,
    spread: OnceLock<PaletteSpread>,
    bins: OnceLock<Vec<Vec<u64>>>,
}

impl ColorPool {
    fn new(base: Arc<BrowseResult>, table: &Cards, version: u32) -> Result<Self, CatalogError> {
        let mut pool = Self {
            cards: Vec::with_capacity(base.len()),
            at: Vec::with_capacity(base.len()),
            pending: Vec::new(),
            version,
            spread: OnceLock::new(),
            bins: OnceLock::new(),
            base: base.clone(),
        };
        for (row, sha) in base.contents().enumerate() {
            // 登记的内容不是有效的 SHA-256：永远算不出色卡。
            let seen =
                PaletteKey::from_sha256(sha).map_or(Seen::Pending, |key| table.seen(&key, version));
            match seen {
                Seen::Ready(card) => {
                    pool.cards.push(*card);
                    pool.at.push(row as u32);
                }
                Seen::Pending => pool.pending.push(row as u32),
                Seen::Unknown => return Err(Error::CursorExpired.into()),
            }
        }
        Ok(pool)
    }

    pub(crate) fn coverage(&self) -> PaletteCoverage {
        PaletteCoverage {
            ready: self.cards.len() as u32,
            pending: self.pending.len() as u32,
            version: self.version,
        }
    }

    /// 命中的行，按评分从高到低，同分保持原来的先后。
    fn ranked(&self, query: &ColorQuery) -> Vec<Source> {
        let mut hits: Vec<_> = query.scan(&self.cards).collect();
        hits.sort_by(|(_, a), (_, b)| b.total_cmp(a));
        hits.into_iter()
            .map(|(i, _)| self.base.source(self.at[i] as usize))
            .collect()
    }

    /// 用这组条件浏览会得到几张。没有颜色时就是这个位置的全部。
    pub(crate) fn count(&self, query: Option<&ColorQuery>) -> u32 {
        query.map_or(self.base.len(), |query| {
            query.indexed_count(&self.cards, &self.bins)
        }) as u32
    }

    pub(crate) fn spread(&self) -> &PaletteSpread {
        self.spread
            .get_or_init(|| PaletteSpread::count(&self.cards))
    }

    /// 还没算完的图，墙上靠前的在前；每张先列显示用的来源，再列同一份内容的其他来源。
    pub(crate) fn pending_sources(&self) -> Vec<WorkspaceSourceTarget> {
        self.pending
            .iter()
            .flat_map(|&row| self.base.available_sources(row as usize))
            .collect()
    }
}

/// 最近几个位置，键同没有颜色条件、不叠摞时的浏览结果：翻动颜色时位置不变，只重扫色卡。
#[derive(Default)]
pub(in crate::workspace) struct ColorPlaces {
    table: Arc<PaletteTable>,
    recent: VecDeque<Place>,
}

struct Place {
    key: String,
    base: Arc<BrowseResult>,
    pool: Option<Arc<ColorPool>>,
}

impl ColorPlaces {
    /// 当前位置、整个资料库（详情色卡的张数），和刚离开的那个。
    const KEEP: usize = 3;

    fn get(&mut self, key: &str) -> Option<&mut Place> {
        let at = self.recent.iter().position(|place| place.key == key)?;
        let place = self.recent.remove(at)?;
        self.recent.push_front(place);
        self.recent.front_mut()
    }
}

/// 没有颜色时为 `None`。
pub(crate) fn color_query(filter: &ColorFilter) -> Result<Option<ColorQuery>, CatalogError> {
    if filter.is_empty() {
        return Ok(None);
    }
    ColorQuery::grouped(&filter.all, &filter.any, filter.tolerance)
        .map(Some)
        .map_err(|error| CatalogError::Projected(Box::new(Failure::project(error))))
}

impl Workspace {
    /// 与会话共用内存里的色卡。
    pub(crate) fn use_palettes(&mut self, table: Arc<PaletteTable>) {
        self.colors = ColorPlaces {
            table,
            ..Default::default()
        };
    }

    /// 这个位置里还没有从缓存查过色卡的内容。只看范围与条件，不看颜色、游标与叠摞。
    pub(crate) fn unread_palettes(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<Vec<PaletteKey>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let (_, key, base) = self.color_place(device, catalog, &snapshot, query, safe)?;
        // 建成过色卡池，说明每一张都查过；查过的不会忘。指针移动时每次都走这里，不再逐张核对。
        if self
            .colors
            .get(&key)
            .is_some_and(|place| place.pool.is_some())
        {
            return Ok(Vec::new());
        }
        let table = self.colors.table.lock();
        let keys: HashSet<_> = base
            .contents()
            .filter_map(PaletteKey::from_sha256)
            .filter(|key| !table.knows(key))
            .collect();
        Ok(keys.into_iter().collect())
    }

    /// 这个位置的色卡，和给出结果之前要复核的凭据。
    pub(crate) fn color_pool(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<(Arc<ColorPool>, PageProof), CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let (filters, key, base) = self.color_place(device, catalog, &snapshot, query, safe)?;
        let pool = self.pool_at(&key, base, query.palette_version)?;
        let proof = PageProof::new(&snapshot, filters);
        Ok((pool, proof))
    }

    /// 带颜色条件的墙：先有位置，再匹配与排序，最后叠摞；分页由调用方切。
    pub(super) fn colored_rows(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        snapshot: &Arc<Snapshot>,
        query: &WorkspaceQuery,
        colors: &ColorQuery,
        safe: bool,
    ) -> Result<Matches, CatalogError> {
        // 游标记着它是哪一批色卡排出来的：`键:位置:批`。
        let cursor = query
            .cursor
            .as_deref()
            .map(|cursor| {
                let mut parts = cursor.splitn(3, ':');
                let key = parts.next()?;
                let offset = parts.next()?.parse::<usize>().ok()?;
                let version = parts.next()?.parse::<u32>().ok()?;
                Some((key, offset, version))
            })
            .map(|parsed| parsed.ok_or(Error::InvalidCursor))
            .transpose()?;
        let version = cursor.map_or(query.palette_version, |(_, _, version)| Some(version));
        let (filters, place, base) = self.color_place(device, catalog, snapshot, query, safe)?;
        let pool = self.pool_at(&place, base, version)?;
        let stacked = query.stack_sets && query.scope != WorkspaceScope::Trash;
        let filter = query.colors.clone().unwrap_or_default();
        let key = digest(&serde_json::to_vec(&(
            place,
            pool.version,
            sorted(filter.all),
            sorted(filter.any),
            filter.tolerance,
            stacked,
        ))?);
        let offset = match cursor {
            Some((expected, _, _)) if expected != key => return Err(Error::CursorExpired.into()),
            Some((_, offset, _)) => offset,
            None => 0,
        };
        let cached = self.browse_cache.get(&key);
        let cache_on_confirm = cached.is_none();
        let rows = cached.unwrap_or_else(|| {
            let hits = pool.ranked(colors);
            let rows = if stacked {
                stack(hits.into_iter().map(|shown @ (p, i)| {
                    let provider = &snapshot.providers[p];
                    let image = &provider.images[i];
                    let set = snapshot.image_set_page(image);
                    (set, addition_key(&query.scope, provider, image), shown)
                }))
            } else {
                hits.into_iter().map(BrowseRow::Image).collect()
            };
            Arc::new(pool.base.pick(rows))
        });
        Ok(Matches {
            filters,
            offset,
            key,
            rows,
            cache_on_confirm,
            palettes: Some(pool.coverage()),
        })
    }

    /// 没有颜色条件、不叠摞时的墙。算出来后当场复核，成立才留下。
    fn color_place(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        snapshot: &Arc<Snapshot>,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<(TrackedFilters, String, Arc<BrowseResult>), CatalogError> {
        let place = WorkspaceQuery {
            scope: query.scope.clone(),
            conditions: query.conditions.clone(),
            ..Default::default()
        };
        let revision = snapshot.status(safe).revision;
        let resolved = self.resolve_place(device, catalog, snapshot, &revision, &place, safe)?;
        if let Some(known) = self.colors.get(&resolved.key) {
            return Ok((resolved.filters, resolved.key, known.base.clone()));
        }
        let base = match self.browse_cache.get(&resolved.key) {
            Some(rows) => rows,
            None => {
                let rows = self.sorted_rows(
                    device,
                    snapshot,
                    &revision,
                    &resolved.query,
                    safe,
                    &resolved.filters,
                )?;
                if self.snapshot(device, catalog)?.status.revision != snapshot.status.revision {
                    return Err(Error::CursorExpired.into());
                }
                resolved.filters.confirm()?;
                rows
            }
        };
        self.colors.recent.push_front(Place {
            key: resolved.key.clone(),
            base: base.clone(),
            pool: None,
        });
        self.colors.recent.truncate(ColorPlaces::KEEP);
        Ok((resolved.filters, resolved.key, base))
    }

    fn pool_at(
        &mut self,
        key: &str,
        base: Arc<BrowseResult>,
        version: Option<u32>,
    ) -> Result<Arc<ColorPool>, CatalogError> {
        let table = self.colors.table.clone();
        let cards = table.lock();
        // 上次运行时留下的编号可能比现在的还新。
        let version = version.map_or(cards.version(), |asked| asked.min(cards.version()));
        let place = self.colors.get(key);
        if let Some(pool) = place.as_ref().and_then(|place| place.pool.as_ref())
            && pool.version == version
        {
            return Ok(pool.clone());
        }
        let pool = Arc::new(ColorPool::new(base, &cards, version)?);
        if let Some(place) = place {
            place.pool = Some(pool.clone());
        }
        Ok(pool)
    }
}

fn sorted(mut colors: Vec<[u8; 3]>) -> Vec<[u8; 3]> {
    colors.sort_unstable();
    colors
}
