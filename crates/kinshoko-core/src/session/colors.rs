//! 按颜色找图的读取（v1.3.1）：预告张数、颜色分布与看图取色的预览，和带颜色条件的浏览
//! （[`WorkspaceSession::browse`]）用同一个位置、同一批色卡、同一套评分。
//!
//! 顺序固定：先在一切锁与许可之外把这个位置没查过的色卡读进内存，再在资源锁里取位置，锁外扫描，
//! 最后进可见性许可按修订号复核。读缓存要排在许可之前（[`super::palettes`]），所以持着许可重试
//! 之前也先出门补查一次。

use std::panic::Location;

use super::browse::cursor_expired;
use super::palettes::{ATTEMPTS, retry};
use super::{Grant, Hold, VisibilityPermit, WorkspaceLensError, WorkspaceSession};
use crate::library::ColorTolerance;
use crate::workspace::{
    ColorCounts, ColorFilter, ColorPool, ColorPreview, ColorSpread, PaletteCoverage, PendingPage,
    WorkspaceQuery, WorkspaceSourceTarget, color_query,
};

impl WorkspaceSession {
    /// 把 `query` 的位置还没查过的色卡从缓存读进内存；没有颜色条件时什么都不做。不能拿着会话的锁
    /// 或许可调用。
    pub(crate) fn prepare_colors(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
    ) -> Result<(), WorkspaceLensError> {
        match &query.colors {
            Some(filter) if !filter.is_empty() => self.read_place(safe, query),
            _ => Ok(()),
        }
    }

    #[track_caller]
    fn read_place(&self, safe: bool, query: &WorkspaceQuery) -> Result<(), WorkspaceLensError> {
        let site = Location::caller();
        let keys = retry(
            || {
                self.with_lens_at(safe, Hold::Read, site, |workspace, device, catalog| {
                    workspace.unread_palettes(device, catalog, query, safe)
                })
            },
            cursor_expired,
        )?;
        if !keys.is_empty() {
            self.learn_palettes(&keys)?;
        }
        Ok(())
    }

    /// 先不持许可做一次；其间图库有变化就持许可再做，挡住连续的发布。`colored` 时每次先补查
    /// 色卡：补查到进门之间又收进新图，就出门再补。
    pub(super) fn settled<T>(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
        colored: bool,
        grant: &Grant,
        mut attempt: impl FnMut(Option<&VisibilityPermit<'_>>) -> Result<T, WorkspaceLensError>,
    ) -> Result<T, WorkspaceLensError> {
        let retries = if colored { ATTEMPTS } else { 1 };
        let mut n = 0;
        loop {
            if colored {
                self.read_place(safe, query)?;
            }
            // 防饥饿重试：持许可挡住连续发布，也复核最初请求的视角。
            let result = if n == 0 {
                attempt(None)
            } else {
                VisibilityPermit::commit_grant(self, grant, WorkspaceLensError::from, |permit| {
                    attempt(Some(permit))
                })
            };
            match result {
                Err(e) if n < retries && query.cursor.is_none() && cursor_expired(&e) => n += 1,
                result => return result,
            }
        }
    }

    /// 从这个位置的色卡算出一个值，复核之后才给出。
    #[track_caller]
    fn read_colors<T>(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
        read: impl Fn(&ColorPool) -> T,
    ) -> Result<(T, PaletteCoverage), WorkspaceLensError> {
        let site = Location::caller();
        let grant = self.grant_expecting(safe)?;
        // 位置不随翻页变。
        let place = WorkspaceQuery {
            cursor: None,
            known_placeholders: Vec::new(),
            ..query.clone()
        };
        self.settled(safe, &place, true, &grant, |held| {
            let (pool, proof) =
                self.with_lens_at(safe, Hold::Read, site, |workspace, device, catalog| {
                    workspace.color_pool(device, catalog, &place, safe)
                })?;
            let value = read(&pool);
            let finish = |_: &VisibilityPermit<'_>| {
                self.with_lens_at(safe, Hold::Read, site, |workspace, device, catalog| {
                    workspace.confirm_page(device, catalog, proof)
                })?;
                Ok((value, pool.coverage()))
            };
            match held {
                Some(permit) => finish(permit),
                None => {
                    VisibilityPermit::commit_grant(self, &grant, WorkspaceLensError::from, finish)
                }
            }
        })
    }

    /// 在 `query` 的位置（范围、条件、色卡批次）里，每组颜色条件各命中几张，顺序同 `filters`。
    ///
    /// 每一组都是换上去之后的整组条件：`query` 自己的颜色条件不参加，所以叠加、去掉与换掉一种
    /// 颜色都由调用方把结果写全。空的一组得到这个位置的全部张数。
    pub fn count_colors(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
        filters: &[ColorFilter],
    ) -> Result<ColorCounts, WorkspaceLensError> {
        // Every slot belongs to one read_colors attempt (one place and palette version).
        // Preserve duplicates within a group: required colours need separate slots.
        let mut slots = std::collections::HashMap::new();
        let mut unique = Vec::new();
        let mut order = Vec::with_capacity(filters.len());
        for filter in filters {
            let mut all = filter.all.clone();
            let mut any = filter.any.clone();
            all.sort_unstable();
            any.sort_unstable();
            let slot = slots
                .entry((all, any, filter.tolerance))
                .or_insert_with(|| unique.len());
            if *slot == unique.len() {
                unique.push(color_query(filter)?);
            }
            order.push(*slot);
        }
        let (counts, palettes) = self.read_colors(safe, query, |pool| {
            let counts: Vec<_> = unique.iter().map(|q| pool.count(q.as_ref())).collect();
            order.iter().map(|&i| counts[i]).collect()
        })?;
        Ok(ColorCounts { counts, palettes })
    }

    /// `query` 的位置里各种颜色有多少张；`query` 的颜色条件不参加。
    pub fn color_spread(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
    ) -> Result<ColorSpread, WorkspaceLensError> {
        let (spread, palettes) = self.read_colors(safe, query, |pool| pool.spread().clone())?;
        Ok(ColorSpread {
            hues: spread.hues.to_vec(),
            greys: spread.greys.to_vec(),
            palettes,
        })
    }

    /// `query` 的位置里和 `color` 同色的有几张，和最接近的 `limit` 张。按单张给，不叠摞；`query` 的
    /// 颜色条件不参加，已有的占位图（`known_placeholders`）照样不重复给。
    pub fn color_preview(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
        color: [u8; 3],
        tolerance: ColorTolerance,
        limit: u32,
    ) -> Result<ColorPreview, WorkspaceLensError> {
        let query = WorkspaceQuery {
            colors: Some(ColorFilter {
                all: vec![color],
                any: Vec::new(),
                tolerance,
            }),
            cursor: None,
            limit,
            stack_sets: false,
            ..query.clone()
        };
        let page = self.browse_aside(safe, &query, PendingPage::fill_placeholders)?;
        Ok(ColorPreview {
            count: page.total,
            cards: page.cards,
            palettes: page.palettes.unwrap_or_default(),
        })
    }

    /// `query` 的位置里还没有色卡的图，交给 [`Self::fill_palettes`]：墙上靠前的在前，同一份内容的
    /// 几个可用来源挨在一起。总是按最新的一批算。
    pub fn uncoloured_sources(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
    ) -> Result<Vec<WorkspaceSourceTarget>, WorkspaceLensError> {
        let latest = WorkspaceQuery {
            palette_version: None,
            ..query.clone()
        };
        let (sources, _) = self.read_colors(safe, &latest, ColorPool::pending_sources)?;
        Ok(sources)
    }
}
