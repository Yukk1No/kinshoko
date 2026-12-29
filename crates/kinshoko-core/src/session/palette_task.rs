//! 后台补色的启动、取消与进度：整个会话同时只有一批，应用壳只负责给它一条线程。
//!
//! 一批由它的位置决定。同一个位置正在补时再启动不会另起；换了位置就取代旧的那批，旧线程晚到的
//! 进度按号码丢掉。安全模式提交、换库或取消登记时 [`WorkspaceSession::fill_palettes`] 自己会在
//! 两张图之间停下；进度按启动时的安全模式计数，所以那之后读到的状态是空的，不带旧的张数。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use ts_rs::TS;

use super::{
    Grant, PaletteAccessError, PaletteFillEnd, PaletteFillProgress, PaletteFillReport,
    WorkspaceLensError, WorkspaceSession, lock,
};
use crate::error_projection::Failure;
use crate::search::ConditionTree;
use crate::workspace::{WorkspaceQuery, WorkspaceScope, WorkspaceSourceTarget};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PaletteFillState {
    /// 还没有启动过，或上一批属于之前的安全模式。
    #[default]
    Idle,
    Running,
    /// 每一张都处理过了；算不出来的计在 `failed`，再启动会重试。
    Completed,
    /// 被取消，或因换库、取消登记而停下；已经写好的留着。
    Cancelled,
    /// 补不下去，原因在 `error`。
    Failed,
}

/// 后台补色到哪一步了。张数按不同的原图内容计。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PaletteFillStatus {
    pub state: PaletteFillState,
    pub filled: u32,
    pub failed: u32,
    pub remaining: u32,
    /// 此刻最新的一批色卡，见 [`crate::workspace::PaletteCoverage::version`]：比界面正在用的新，
    /// 就是有新的色卡可以更新了。
    pub version: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, as = "Option<crate::error_projection::ErrorKind>")]
    pub error: Option<Failure>,
}

#[derive(Default)]
pub(super) struct PaletteTask(Mutex<Option<Batch>>);

struct Batch {
    grant: Grant,
    place: Place,
    cancel: Arc<AtomicBool>,
    status: PaletteFillStatus,
}

type Place = (WorkspaceScope, ConditionTree);

impl Batch {
    fn is_running(&self) -> bool {
        self.status.state == PaletteFillState::Running && !self.cancel.load(Ordering::SeqCst)
    }

    fn stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    fn status(&self) -> PaletteFillStatus {
        let mut status = self.status.clone();
        if status.state == PaletteFillState::Running && !self.is_running() {
            status.state = PaletteFillState::Cancelled;
        }
        status
    }
}

/// 排好了还没开始补的一批，交给 [`WorkspaceSession::run_palette_fill`]。没跑完就放下（线程没起来，
/// 或中途崩溃）算取消，状态不会一直停在“正在补”。
pub struct PaletteFillJob {
    grant: Grant,
    sources: Vec<WorkspaceSourceTarget>,
    /// 同时是这一批的身份。
    cancel: Arc<AtomicBool>,
}

impl Drop for PaletteFillJob {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::SeqCst);
    }
}

impl WorkspaceSession {
    /// 为 `query` 的位置（范围与条件，不看颜色与游标）排一批补色，取代正在补的另一批。
    ///
    /// 同一个位置正在补，或没有要补的，得到 `None`：不用另起线程。
    pub fn start_palette_fill(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
    ) -> Result<Option<PaletteFillJob>, WorkspaceLensError> {
        let grant = self.grant_expecting(safe)?;
        let place = (query.scope.clone(), query.conditions.clone());
        let same =
            |batch: &Batch| batch.is_running() && batch.grant == grant && batch.place == place;
        if lock(&self.palette_task.0).as_ref().is_some_and(same) {
            return Ok(None);
        }
        let sources = self.uncoloured_sources(safe, query)?;
        let mut slot = lock(&self.palette_task.0);
        // 清点的时候另一个请求可能已经起了同样的一批。
        if slot.as_ref().is_some_and(same) {
            return Ok(None);
        }
        if let Some(old) = slot.as_ref() {
            old.stop();
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let contents: std::collections::HashSet<_> =
            sources.iter().map(|source| &source.content_id).collect();
        let (state, remaining) = match contents.len() {
            0 => (PaletteFillState::Completed, 0),
            n => (PaletteFillState::Running, n as u32),
        };
        *slot = Some(Batch {
            grant,
            place,
            cancel: cancel.clone(),
            status: PaletteFillStatus {
                state,
                remaining,
                ..Default::default()
            },
        });
        Ok((remaining > 0).then_some(PaletteFillJob {
            grant,
            sources,
            cancel,
        }))
    }

    /// 补完这一批，会阻塞到补完或停下；只在后台线程调用，不能拿着会话的锁。状态每变一次调用一次
    /// `changed`，不持锁。
    pub fn run_palette_fill(&self, mut job: PaletteFillJob, changed: impl Fn()) {
        let sources = std::mem::take(&mut job.sources);
        let ended = self.fill_palettes(job.grant.on(), sources, &job.cancel, |step| {
            if self.update_batch(&job.cancel, |status| status.advance(step)) {
                changed();
            }
        });
        self.update_batch(&job.cancel, |status| status.finish(ended));
        changed();
    }

    /// 停下正在补的一批，不等它。没有在补时什么都不做。
    pub fn cancel_palette_fill(&self) {
        if let Some(batch) = lock(&self.palette_task.0).as_ref() {
            batch.stop();
        }
    }

    /// 补到哪一步了。`safe` 是界面的安全模式开关，与设置不一致时失败。
    pub fn palette_fill_status(&self, safe: bool) -> Result<PaletteFillStatus, WorkspaceLensError> {
        let grant = self.grant_expecting(safe)?;
        let mut status = lock(&self.palette_task.0)
            .as_ref()
            .filter(|batch| batch.grant == grant)
            .map(Batch::status)
            .unwrap_or_default();
        status.version = self.palettes.table.version();
        Ok(status)
    }

    /// 改这一批的状态；它已经停下或被取代时不改。
    fn update_batch(
        &self,
        cancel: &Arc<AtomicBool>,
        change: impl FnOnce(&mut PaletteFillStatus),
    ) -> bool {
        let mut slot = lock(&self.palette_task.0);
        let current = slot
            .as_mut()
            .filter(|batch| Arc::ptr_eq(&batch.cancel, cancel) && batch.is_running());
        match current {
            Some(batch) => {
                change(&mut batch.status);
                true
            }
            None => false,
        }
    }
}

impl PaletteFillStatus {
    fn advance(&mut self, step: PaletteFillProgress) {
        self.filled = step.filled as u32;
        self.failed = step.failed as u32;
        self.remaining = step.remaining as u32;
    }

    fn finish(&mut self, ended: Result<PaletteFillReport, PaletteAccessError>) {
        match ended {
            Ok(report) => {
                self.filled = report.filled as u32;
                self.failed = report.failures.len() as u32;
                self.state = match report.end {
                    PaletteFillEnd::Completed => PaletteFillState::Completed,
                    PaletteFillEnd::AlreadyRunning
                    | PaletteFillEnd::Cancelled
                    | PaletteFillEnd::VisibilityChanged
                    | PaletteFillEnd::LibrariesChanged => PaletteFillState::Cancelled,
                };
            }
            Err(error) => {
                self.state = PaletteFillState::Failed;
                self.error = Some(Failure::project(error));
            }
        }
    }
}
