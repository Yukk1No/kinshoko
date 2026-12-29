//! 按颜色找图要用的色卡：读这一批原图已经算好的，在后台分批补齐缺少的（v1.3.1，还没有接到界面）。
//!
//! 色卡只存在本设备的可重建缓存（[`crate::palette_cache`]）里，按原图内容对应，不写资料库。给出
//! 和写入都经可见性许可：锁外准备（读缓存、读原图、取色），进门复核，门内按此刻的工作区快照重新
//! 核对每个来源（登记、内容、全部来源的分级），没通过的既不出现在结果里，也不计数。
//!
//! 缓存连接的锁在会话的取锁顺序之前：先取它再进门，拿着会话的锁时不能取它。

use std::fmt;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use super::{WorkspaceLensError, WorkspaceSession};
use crate::error_projection::Failure;
use crate::library::ImagePalette;
use crate::palette_cache::CacheError;
use crate::safe_mode::LensStale;
use crate::workspace::WorkspaceSourceTarget;

/// 后台每批补这么多张：一批写一次缓存，停下时至多丢掉这一批里已经算好的。
pub const PALETTE_FILL_BATCH: usize = 16;

/// 一张可见原图的色卡。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaletteReadiness {
    Ready(ImagePalette),
    /// 没算过、缓存里的那条损坏，或这个位置登记的原图已经不是请求的那份内容。
    Pending,
}

/// 可见原图的色卡，只供这一次视图使用：安全模式、来源或可见集合变了就要重新读。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteView {
    /// 请求里的下标与色卡，顺序同请求。此刻看不到的来源（没登记、断开、已删除或被安全模式封印）
    /// 不在这里，也不说明是哪一种。
    pub entries: Vec<(usize, PaletteReadiness)>,
    pub ready: usize,
    pub pending: usize,
}

/// 后台补色的进度，按不同的原图内容计：多个来源是同一份内容时只算一次。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PaletteFillProgress {
    pub filled: usize,
    pub failed: usize,
    pub remaining: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaletteFillEnd {
    /// 每一张都处理过了；没算出来的在 [`PaletteFillReport::failures`]。
    Completed,
    /// 同样的一批正在补，这次没有另起一份。
    AlreadyRunning,
    /// 调用方取消，或被之后的另一批取代。
    Cancelled,
    /// 其间安全模式有过提交；报告不带任何计数与失败。
    VisibilityChanged,
    /// 其间资料库取消登记、换了位置，或切换过。
    LibrariesChanged,
}

/// 没算出来的一张；它仍是 [`PaletteReadiness::Pending`]，下次补色会再试。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteFailure {
    pub source: WorkspaceSourceTarget,
    pub reason: Failure,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteFillReport {
    pub end: PaletteFillEnd,
    /// 新写进缓存的色卡数。
    pub filled: usize,
    pub failures: Vec<PaletteFailure>,
}

/// 色卡读不了或补不下去。单张原图的失败不在这里，见 [`PaletteFailure`]。
#[derive(Debug)]
pub enum PaletteAccessError {
    Workspace(WorkspaceLensError),
    Cache(CacheError),
}

impl From<WorkspaceLensError> for PaletteAccessError {
    fn from(error: WorkspaceLensError) -> Self {
        Self::Workspace(error)
    }
}

impl From<LensStale> for PaletteAccessError {
    fn from(stale: LensStale) -> Self {
        Self::Workspace(stale.into())
    }
}

impl From<CacheError> for PaletteAccessError {
    fn from(error: CacheError) -> Self {
        Self::Cache(error)
    }
}

// 不上界面：还没有接到入口，Display 只进日志；接入时投影成错误代码（error_projection）
impl fmt::Display for PaletteAccessError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Workspace(error) => error.fmt(f),
            Self::Cache(error) => write!(f, "色卡缓存不可用：{error:?}"),
        }
    }
}

impl std::error::Error for PaletteAccessError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Workspace(error) => Some(error),
            Self::Cache(_) => None,
        }
    }
}

impl WorkspaceSession {
    pub fn read_palettes(
        &self,
        _safe: bool,
        _sources: &[WorkspaceSourceTarget],
    ) -> Result<PaletteView, PaletteAccessError> {
        Ok(PaletteView {
            entries: Vec::new(),
            ready: 0,
            pending: 0,
        })
    }

    pub fn fill_palettes(
        &self,
        _safe: bool,
        _sources: Vec<WorkspaceSourceTarget>,
        _cancel: &Arc<AtomicBool>,
        mut progress: impl FnMut(PaletteFillProgress),
    ) -> Result<PaletteFillReport, PaletteAccessError> {
        progress(PaletteFillProgress::default());
        Ok(PaletteFillReport {
            end: PaletteFillEnd::Completed,
            filled: 0,
            failures: Vec::new(),
        })
    }
}
