//! 备份与恢复共用的操作许可（#325）：同一时间最多一张许可，进度与最近一次备份结果只有许可持有者能写。
//!
//! 调用方得到的保证：
//!
//! - [`OperationSlot::try_begin`] 返回 `Ok` 时许可已经领到；之后再调用它都得到 [`Busy`]，直到许可归还。
//! - [`OperationSlot::try_register`] 允许预览在备份或导出期间补登记；登记结束前不能开始新操作。
//! - 许可在 [`BackupOperation`] drop 时归还：正常结束、提前返回错误、可展开的 panic 都一样，不会永久忙。
//! - [`OperationSlot::wait_idle`] 等到操作和预览补登记都结束，不轮询。
//!
//! 只用 `std`，不依赖 Tauri：不启动应用也能测试。持有 `state` 时不调用任何外部代码（推送、托盘）。

use crate::sync::lock;
use kinshoko_core::backup::{BackupProgress, BackupReport};
use std::sync::{Arc, Condvar, Mutex};

/// 正在做的是哪一种。只有备份对外报进度：恢复期间界面与托盘不显示“正在备份”。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum OperationKind {
    Backup,
    Restore,
    /// 导出备份文件：进度另记在 `BackupState`，按字节。
    Export,
    Install,
}

/// 已经有一次备份或恢复在做；附上它的种类，命令据此选错误代码。
#[derive(Debug)]
pub(super) struct Busy(pub OperationKind);

/// 备份与恢复共用的操作位：同一时间只发出一张 [`BackupOperation`]。
/// 进度与最近一次备份结果也存在这里，只有许可持有者能写。
#[derive(Default)]
pub(super) struct OperationSlot {
    state: Mutex<SlotState>,
    idle: Condvar,
}

#[derive(Default)]
struct SlotState {
    exiting: bool,
    install_waiting_for_backup: bool,
    running: Option<OperationKind>,
    registering: bool,
    progress: Option<BackupProgress>,
    last_report: Option<BackupReport>,
}

/// 预览补登记可以和已有的备份或导出并行，后者先结束时仍要挡住恢复、安装和退出。
struct Registration<'a>(&'a OperationSlot);

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        lock(&self.0.state).registering = false;
        self.0.idle.notify_all();
    }
}

// Only the first tray click can schedule a worker. Keep the reservation
// through app.exit(), which posts an asynchronous request to the event loop.
pub(super) struct ExitRequest {
    slot: Arc<OperationSlot>,
    finished: bool,
}

impl ExitRequest {
    pub fn finish(mut self, run_if_due: impl FnOnce(&Self)) {
        // Wait before taking the plan lock: the running backup needs it to
        // record today's success and release its operation.
        self.slot.wait_idle();
        run_if_due(&self);
        self.finished = true;
        if self.complete_reservation() {
            // A successful installer exits the process itself. Only a failed
            // launch releases Install and lets the tray call app.exit().
            self.slot.wait_idle();
        }
    }

    fn complete_reservation(&self) -> bool {
        let mut state = lock(&self.slot.state);
        // Cancel and return the slot under one lock so a concurrent installer
        // cannot start waiting for a worker that has already gone away.
        if !self.finished {
            state.exiting = false;
        }
        if !state.install_waiting_for_backup {
            return false;
        }
        state.running = Some(OperationKind::Install);
        state.install_waiting_for_backup = false;
        self.slot.idle.notify_all();
        true
    }

    pub fn begin_backup(&self) -> Result<BackupOperation, Busy> {
        self.slot.claim(OperationKind::Backup, true)
    }
}

impl Drop for ExitRequest {
    fn drop(&mut self) {
        // A failed spawn or an unwinding worker must allow another attempt.
        if !self.finished {
            self.complete_reservation();
        }
    }
}

impl OperationSlot {
    // The close worker must not hold the plan lock while an install owns the slot.
    // A successful handoff exits the process. On failure, re-read today's plan.
    pub fn on_window_closed(&self, run_if_due: impl FnOnce()) {
        self.wait_idle();
        run_if_due();
    }

    // The tray reservation excludes all other callers while the installer
    // lends its slot to the exit worker. Never wait with the plan locked.
    pub fn before_install_exit(&self) {
        let mut state = lock(&self.state);
        debug_assert_eq!(state.running, Some(OperationKind::Install));
        if !state.exiting {
            return;
        }
        state.install_waiting_for_backup = true;
        state.running = None;
        self.idle.notify_all();
        drop(
            self.idle
                .wait_while(state, |s| s.install_waiting_for_backup)
                .unwrap_or_else(|e| e.into_inner()),
        );
    }

    pub fn request_exit(self: &Arc<Self>) -> Option<ExitRequest> {
        let mut state = lock(&self.state);
        if state.exiting {
            return None;
        }
        state.exiting = true;
        Some(ExitRequest {
            slot: self.clone(),
            finished: false,
        })
    }

    /// 正在退出：点过托盘“退出”，可能还在等备份结束。
    pub fn exiting(&self) -> bool {
        lock(&self.state).exiting
    }

    /// 领取许可。返回 `Ok` 时许可已经是调用方的，别的领取得到 `Busy(这张的种类)`。
    /// 备份许可领到时进度为 0/0（与原先 `run` 一开始推送的相同），恢复许可没有进度。
    pub fn try_begin(self: &Arc<Self>, kind: OperationKind) -> Result<BackupOperation, Busy> {
        self.claim(kind, false)
    }

    pub fn try_register(&self) -> Result<impl Drop + '_, Busy> {
        let mut state = lock(&self.state);
        if let Some(kind @ (OperationKind::Restore | OperationKind::Install)) = state.running {
            return Err(Busy(kind));
        }
        if state.exiting {
            return Err(Busy(OperationKind::Backup));
        }
        if state.registering {
            return Err(Busy(OperationKind::Restore));
        }
        state.registering = true;
        Ok(Registration(self))
    }

    fn claim(
        self: &Arc<Self>,
        kind: OperationKind,
        for_exit: bool,
    ) -> Result<BackupOperation, Busy> {
        let mut state = lock(&self.state);
        if let Some(running) = state.running {
            return Err(Busy(running));
        }
        if state.registering {
            return Err(Busy(OperationKind::Restore));
        }
        if state.exiting && !for_exit {
            return Err(Busy(OperationKind::Backup));
        }
        state.running = Some(kind);
        state.progress = match kind {
            OperationKind::Backup => Some(BackupProgress { done: 0, total: 0 }),
            OperationKind::Restore | OperationKind::Export | OperationKind::Install => None,
        };
        Ok(BackupOperation {
            slot: Arc::clone(self),
            kind,
        })
    }

    /// `BackupStatus` 用：此刻的备份进度（恢复或空闲时为 `None`）与最近一次备份结果。
    pub fn snapshot(&self) -> (Option<BackupProgress>, Option<BackupReport>) {
        let state = lock(&self.state);
        (state.progress, state.last_report.clone())
    }

    /// Called under the plan lock when the target or scope changes.
    pub fn clear_report(&self) {
        lock(&self.state).last_report = None;
    }

    /// 托盘“退出”用：阻塞到操作和预览补登记都结束。
    pub fn wait_idle(&self) {
        let state = lock(&self.state);
        drop(
            self.idle
                .wait_while(state, |s| s.running.is_some() || s.registering)
                .unwrap_or_else(|e| e.into_inner()),
        );
    }
}

/// 已领取的许可。不能克隆，可以移进线程；Drop 时清掉进度、归还并唤醒 `wait_idle`。
#[must_use]
pub(super) struct BackupOperation {
    slot: Arc<OperationSlot>,
    kind: OperationKind,
}

impl BackupOperation {
    pub fn kind(&self) -> OperationKind {
        self.kind
    }

    /// 写进度。只有备份许可会写；恢复许可调用是编程错误，发布构建里什么也不做。
    pub fn report(&self, progress: BackupProgress) {
        debug_assert_eq!(
            self.kind,
            OperationKind::Backup,
            "only a backup operation reports progress"
        );
        if self.kind != OperationKind::Backup {
            return;
        }
        lock(&self.slot.state).progress = Some(progress);
    }

    /// 记下这次备份的结果并归还许可。`None`（没有结果）保留上一次的结果；
    /// 出错路径也可以不调用它、直接 drop，效果相同。
    pub fn finish(self, report: Option<BackupReport>) {
        if let Some(report) = report {
            lock(&self.slot.state).last_report = Some(report);
        }
        // 归还只在 `Drop` 里做一次：若在这里先清 `running`，两次取锁之间别的线程能领到新许可，
        // 随后的 `Drop` 会把那张也清掉。
    }
}

impl Drop for BackupOperation {
    fn drop(&mut self) {
        // `lock` 不因锁中毒 panic：展开途中再 panic 会直接终止进程。
        let mut state = lock(&self.slot.state);
        state.running = None;
        state.progress = None;
        drop(state);
        self.slot.idle.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::panic::{AssertUnwindSafe, catch_unwind};
    use std::sync::Barrier;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    /// 等待线程回报的上限：回归时测试失败，而不是一直挂着。
    const GIVE_UP: Duration = Duration::from_secs(10);

    fn slot() -> Arc<OperationSlot> {
        Arc::new(OperationSlot::default())
    }

    fn report(id: &str) -> BackupReport {
        BackupReport {
            snapshot_id: id.to_string(),
            complete: true,
            copied: 1,
            copied_bytes: 2,
            reused: 3,
            skipped: Vec::new(),
            problems: Vec::new(),
            removed_snapshots: Vec::new(),
        }
    }

    fn progress(done: u32, total: u32) -> BackupProgress {
        BackupProgress { done, total }
    }

    #[test]
    fn concurrent_exit_requests_reserve_the_slot_once_until_process_exit() {
        let slot = slot();
        let active = slot.try_begin(OperationKind::Export).unwrap();
        let barrier = Arc::new(Barrier::new(8));
        let requests: Vec<_> = (0..8)
            .map(|_| {
                let slot = slot.clone();
                let barrier = barrier.clone();
                thread::spawn(move || {
                    barrier.wait();
                    slot.request_exit()
                })
            })
            .collect();
        let winners = requests
            .into_iter()
            .filter_map(|h| h.join().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(winners.len(), 1);
        drop(active);
        for kind in [
            OperationKind::Backup,
            OperationKind::Restore,
            OperationKind::Export,
            OperationKind::Install,
        ] {
            assert!(slot.try_begin(kind).is_err(), "{kind:?} overtook exit");
        }
        assert!(slot.request_exit().is_none());
    }

    #[test]
    fn tray_exit_waits_for_registration_even_after_export_finishes() {
        let slot = slot();
        let export = slot.try_begin(OperationKind::Export).unwrap();
        let registration = slot.try_register().unwrap();
        let exit = slot.request_exit().unwrap();
        drop(export);
        let (send, recv) = mpsc::channel();
        let worker = thread::spawn(move || {
            exit.finish(|_| send.send(()).unwrap());
        });
        assert_eq!(
            recv.recv_timeout(Duration::from_millis(50)),
            Err(mpsc::RecvTimeoutError::Timeout)
        );
        drop(registration);
        recv.recv_timeout(GIVE_UP).unwrap();
        worker.join().unwrap();
    }

    #[test]
    fn abandoned_exit_requests_do_not_lock_out_a_retry() {
        let slot = slot();
        drop(slot.request_exit().unwrap());
        let exit = slot.request_exit().unwrap();
        assert!(
            catch_unwind(AssertUnwindSafe(|| {
                exit.finish(|_| panic!("interrupted during exit"));
            }))
            .is_err()
        );
        drop(slot.try_begin(OperationKind::Backup).unwrap());
        assert!(slot.request_exit().is_some());
    }

    #[test]
    fn closing_during_install_rechecks_the_plan_after_failure() {
        use super::super::{BackupJob, now};
        use kinshoko_core::backup::BackupPlan;
        use std::path::Path;

        for already_done in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let mut plan = BackupPlan::open(dir.path()).unwrap();
            plan.set_target(Some(Path::new("A"))).unwrap();
            if already_done {
                plan.record_success(now(), "today").unwrap();
            }
            let slot = slot();
            let install = slot.try_begin(OperationKind::Install).unwrap();
            let (send, recv) = mpsc::channel();
            let worker = thread::spawn(move || {
                slot.on_window_closed(|| {
                    let job = BackupJob::if_due(&plan, &slot, None).unwrap();
                    send.send(job.is_some()).unwrap();
                    if let Some(job) = job {
                        job.finish(&mut plan, now(), Ok(Ok(report("closed"))));
                    }
                    assert!(BackupJob::if_due(&plan, &slot, None).unwrap().is_none());
                });
            });
            assert_eq!(
                recv.recv_timeout(Duration::from_millis(50)),
                Err(mpsc::RecvTimeoutError::Timeout)
            );
            drop(install);
            assert_eq!(recv.recv_timeout(GIVE_UP).unwrap(), !already_done);
            worker.join().unwrap();
        }
    }

    #[test]
    fn exit_rechecks_the_plan_after_the_running_operation_finishes() {
        use super::super::{BackupJob, now};
        use kinshoko_core::backup::BackupPlan;
        use std::path::Path;

        for kind in [
            OperationKind::Export,
            OperationKind::Restore,
            OperationKind::Install,
            OperationKind::Backup,
        ] {
            let dir = tempfile::tempdir().unwrap();
            let mut plan = BackupPlan::open(dir.path()).unwrap();
            plan.set_target(Some(Path::new("A"))).unwrap();
            let plan = Arc::new(Mutex::new(plan));
            let slot = slot();
            let active = slot.try_begin(kind).unwrap();
            let exit = slot.request_exit().unwrap();
            let (send, recv) = mpsc::channel();
            let worker = {
                let plan = plan.clone();
                let slot = slot.clone();
                thread::spawn(move || {
                    exit.finish(|exit| {
                        let mut plan = lock(&plan);
                        let job = BackupJob::if_due(&plan, &slot, Some(exit)).unwrap();
                        send.send(job.is_some()).unwrap();
                        if let Some(job) = job {
                            job.finish(&mut plan, now(), Ok(Ok(report("exit"))));
                        }
                    });
                })
            };
            assert_eq!(
                recv.recv_timeout(Duration::from_millis(50)),
                Err(mpsc::RecvTimeoutError::Timeout)
            );
            if kind == OperationKind::Backup {
                lock(&plan).record_success(now(), "already done").unwrap();
            }
            drop(active);
            assert_eq!(
                recv.recv_timeout(GIVE_UP).unwrap(),
                kind != OperationKind::Backup
            );
            worker.join().unwrap();
            assert!(!lock(&plan).due(now()));
            assert!(slot.try_begin(OperationKind::Export).is_err());
            assert!(slot.request_exit().is_none());
        }
    }

    #[test]
    fn install_handoff_waits_for_reserved_backup_but_keeps_tray_exit_parked() {
        let slot = slot();
        let install = slot.try_begin(OperationKind::Install).unwrap();
        let exit = slot.request_exit().unwrap();
        let worker = thread::spawn(move || {
            exit.finish(|request| {
                request.begin_backup().unwrap().finish(Some(report("exit")));
            });
        });
        let (send, recv) = mpsc::channel();
        let handoff = slot.clone();
        thread::spawn(move || {
            handoff.before_install_exit();
            send.send(()).unwrap();
        });
        recv.recv_timeout(GIVE_UP).unwrap();
        assert_eq!(slot.snapshot().1.unwrap().snapshot_id, "exit");
        assert!(!worker.is_finished());
        assert!(slot.try_begin(OperationKind::Restore).is_err());
        // ShellExecute failed. Only now may the tray worker call app.exit().
        drop(install);
        worker.join().unwrap();
    }

    #[test]
    fn interrupted_exit_restores_install_exclusivity_and_allows_retry() {
        let slot = slot();
        let install = slot.try_begin(OperationKind::Install).unwrap();
        let exit = slot.request_exit().unwrap();
        let worker = thread::spawn(move || {
            exit.finish(|request| {
                let _backup = request.begin_backup().unwrap();
                panic!("interrupted");
            });
        });
        slot.before_install_exit();
        assert!(worker.join().is_err());
        assert!(matches!(
            slot.try_begin(OperationKind::Backup),
            Err(Busy(OperationKind::Install))
        ));
        drop(install);
        assert!(slot.request_exit().is_some());
    }

    #[test]
    fn install_excludes_every_operation_until_the_claim_is_dropped() {
        use super::super::BackupState;
        use kinshoko_core::error_projection::ErrorKind;

        let state = BackupState::default();
        for kind in [
            OperationKind::Backup,
            OperationKind::Restore,
            OperationKind::Export,
        ] {
            let op = state.slot.try_begin(kind).unwrap();
            let Err(busy) = state.begin_install() else {
                panic!("install started during {kind:?}");
            };
            assert_eq!(busy.kind(), &ErrorKind::BackupOrRestoreRunning);
            drop(op);
            let install = state.begin_install().unwrap();
            assert_eq!(state.slot.snapshot().0, None);
            let Err(busy) = state.slot.try_begin(kind) else {
                panic!("{kind:?} started during install");
            };
            assert_eq!(busy.0, OperationKind::Install);
            assert_eq!(
                super::super::backup_running(busy.0).kind(),
                &ErrorKind::UpdateInstalling
            );
            assert_eq!(
                super::super::backup_or_restore_running(busy.0).kind(),
                &ErrorKind::UpdateInstalling
            );
            drop(install);
            drop(state.slot.try_begin(kind).unwrap());
        }
    }

    #[test]
    fn paused_receipt_cannot_follow_a_target_or_scope_change() {
        use super::super::{BackupJob, no_target, now};
        use kinshoko_core::backup::{BackupPlan, ScopeSelection};
        use std::path::Path;

        for change in ["B", "ABA", "scope", "failure", "write-error"] {
            let dir = tempfile::tempdir().unwrap();
            let mut plan = BackupPlan::open(dir.path()).unwrap();
            plan.set_target(Some(Path::new("A"))).unwrap();
            let slot = slot();
            let job = BackupJob::begin(&plan, &slot, None).unwrap();
            let at = now();
            let (resume, paused) = mpsc::channel();
            let worker = thread::spawn(move || {
                paused.recv_timeout(GIVE_UP).unwrap();
                let outcome = if change == "failure" {
                    Err(no_target())
                } else {
                    Ok(Ok(report("A")))
                };
                (job, outcome)
            });
            match change {
                "scope" => {
                    plan.set_selection(ScopeSelection::Libraries {
                        ids: vec![],
                        include_linked: true,
                    })
                    .unwrap();
                    plan.set_selection(ScopeSelection::All).unwrap();
                }
                "write-error" => std::fs::create_dir(dir.path().join("backup.json.tmp")).unwrap(),
                _ => {
                    plan.set_target(Some(Path::new("B"))).unwrap();
                    if change == "ABA" {
                        plan.set_target(Some(Path::new("A"))).unwrap();
                    }
                }
            }
            resume.send(()).unwrap();
            let (job, outcome) = worker.join().unwrap();
            job.finish(&mut plan, at, outcome);
            assert_eq!(slot.snapshot(), (None, None));
            let view = plan.view(at);
            assert!(view.last_success.is_none());
            if change == "write-error" {
                assert!(view.last_failure.is_some());
            } else {
                assert!(view.last_failure.is_none());
                assert!(view.due);
            }
            assert!(BackupPlan::open(dir.path()).unwrap().due(at));
        }
    }

    #[test]
    fn a_second_begin_is_busy_with_the_first_kind_until_the_first_is_dropped() {
        let slot = slot();
        for (first, second) in [
            (OperationKind::Backup, OperationKind::Restore),
            (OperationKind::Restore, OperationKind::Backup),
            (OperationKind::Backup, OperationKind::Backup),
        ] {
            let op = slot.try_begin(first).expect("空闲时能领取");
            assert_eq!(op.kind(), first);
            let Err(Busy(running)) = slot.try_begin(second) else {
                panic!("已有许可时第二次领取应当忙");
            };
            assert_eq!(running, first);
            drop(op);
            let again = slot.try_begin(second).expect("归还后能再领取");
            assert_eq!(again.kind(), second);
        }
    }

    #[test]
    fn exactly_one_of_eight_concurrent_begins_wins() {
        let slot = slot();
        let barrier = Arc::new(Barrier::new(8));
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let slot = Arc::clone(&slot);
                let barrier = Arc::clone(&barrier);
                let kind = if i % 2 == 0 {
                    OperationKind::Backup
                } else {
                    OperationKind::Restore
                };
                thread::spawn(move || {
                    barrier.wait();
                    slot.try_begin(kind)
                })
            })
            .collect();
        // 全部 join 之后再数、再 drop：线程里先 drop 会让后来的领取也成功。
        let results: Vec<_> = handles
            .into_iter()
            .map(|h| h.join().expect("线程不 panic"))
            .collect();
        let winners: Vec<_> = results.iter().filter_map(|r| r.as_ref().ok()).collect();
        assert_eq!(winners.len(), 1);
        let winner = winners[0].kind();
        for busy in results.iter().filter_map(|r| r.as_ref().err()) {
            assert_eq!(busy.0, winner);
        }
    }

    #[test]
    fn a_backup_starts_at_zero_reports_progress_and_clears_it_when_dropped() {
        let slot = slot();
        let op = slot.try_begin(OperationKind::Backup).unwrap();
        assert_eq!(slot.snapshot().0, Some(progress(0, 0)));
        op.report(progress(3, 10));
        assert_eq!(slot.snapshot().0, Some(progress(3, 10)));
        drop(op);
        assert_eq!(slot.snapshot().0, None);

        // 下一张备份许可从 0/0 开始，不带上一次的进度。
        let next = slot.try_begin(OperationKind::Backup).unwrap();
        assert_eq!(slot.snapshot().0, Some(progress(0, 0)));
        next.finish(None);
        assert_eq!(slot.snapshot().0, None);
    }

    #[test]
    fn a_restore_never_shows_progress() {
        let slot = slot();
        let op = slot.try_begin(OperationKind::Restore).unwrap();
        assert_eq!(slot.snapshot().0, None);
        drop(op);
        assert_eq!(slot.snapshot().0, None);
    }

    #[test]
    #[cfg(debug_assertions)]
    #[should_panic(expected = "only a backup operation reports progress")]
    fn a_restore_reporting_progress_is_a_programming_error() {
        let slot = slot();
        let op = slot.try_begin(OperationKind::Restore).unwrap();
        op.report(progress(1, 2));
    }

    #[test]
    fn finish_records_the_report_and_a_plain_drop_keeps_the_previous_one() {
        let slot = slot();
        slot.try_begin(OperationKind::Backup)
            .unwrap()
            .finish(Some(report("first")));
        assert_eq!(slot.snapshot().1, Some(report("first")));

        // 出错路径：直接 drop，或 finish(None)，都保留上一次的结果。
        drop(slot.try_begin(OperationKind::Backup).unwrap());
        assert_eq!(slot.snapshot().1, Some(report("first")));
        slot.try_begin(OperationKind::Backup).unwrap().finish(None);
        assert_eq!(slot.snapshot().1, Some(report("first")));
        drop(slot.try_begin(OperationKind::Restore).unwrap());
        assert_eq!(slot.snapshot().1, Some(report("first")));

        slot.try_begin(OperationKind::Backup)
            .unwrap()
            .finish(Some(report("second")));
        assert_eq!(slot.snapshot(), (None, Some(report("second"))));
    }

    #[test]
    fn a_panic_while_holding_the_operation_returns_it() {
        let slot = slot();
        let op = slot.try_begin(OperationKind::Backup).unwrap();
        let held = thread::spawn(move || {
            catch_unwind(AssertUnwindSafe(move || {
                op.report(progress(1, 5));
                panic!("备份中途出错");
            }))
            .is_err()
        });
        assert!(held.join().expect("panic 已被 catch_unwind 接住"));
        assert_eq!(slot.snapshot().0, None);
        slot.wait_idle();
        let again = slot
            .try_begin(OperationKind::Restore)
            .expect("panic 后许可已归还");
        assert_eq!(again.kind(), OperationKind::Restore);
    }

    #[test]
    fn wait_idle_returns_at_once_when_nothing_is_running() {
        let slot = slot();
        slot.wait_idle();
        drop(slot.try_begin(OperationKind::Backup).unwrap());
        slot.wait_idle();
    }

    #[test]
    fn wait_idle_blocks_until_the_operation_is_returned() {
        let slot = slot();
        let op = slot.try_begin(OperationKind::Backup).unwrap();
        let released = Arc::new(AtomicBool::new(false));
        let barrier = Arc::new(Barrier::new(2));
        let (done, finished) = mpsc::channel();
        let waiter = {
            let slot = Arc::clone(&slot);
            let released = Arc::clone(&released);
            let barrier = Arc::clone(&barrier);
            thread::spawn(move || {
                barrier.wait();
                slot.wait_idle();
                // 能走到这里，许可一定已经归还：归还前主线程先置了这个标志。
                done.send(released.load(Ordering::SeqCst)).unwrap();
            })
        };
        barrier.wait();
        assert!(
            finished.try_recv().is_err(),
            "许可还在时 wait_idle 不应返回"
        );
        released.store(true, Ordering::SeqCst);
        op.finish(Some(report("done")));
        assert!(
            finished
                .recv_timeout(GIVE_UP)
                .expect("归还后 wait_idle 返回"),
            "wait_idle 在归还之前返回了"
        );
        waiter.join().unwrap();
    }

    #[test]
    fn wait_idle_wakes_every_waiter_when_a_panic_returns_the_operation() {
        let slot = slot();
        let op = slot.try_begin(OperationKind::Restore).unwrap();
        let released = Arc::new(AtomicBool::new(false));
        let barrier = Arc::new(Barrier::new(4));
        let (done, finished) = mpsc::channel();
        let waiters: Vec<_> = (0..3)
            .map(|_| {
                let slot = Arc::clone(&slot);
                let released = Arc::clone(&released);
                let barrier = Arc::clone(&barrier);
                let done = done.clone();
                thread::spawn(move || {
                    barrier.wait();
                    slot.wait_idle();
                    done.send(released.load(Ordering::SeqCst)).unwrap();
                })
            })
            .collect();
        barrier.wait();
        released.store(true, Ordering::SeqCst);
        let panicked = catch_unwind(AssertUnwindSafe(move || {
            let _op = op;
            panic!("恢复中途出错");
        }));
        assert!(panicked.is_err());
        for _ in 0..3 {
            assert!(
                finished
                    .recv_timeout(GIVE_UP)
                    .expect("归还后每个等待者都返回"),
                "wait_idle 在归还之前返回了"
            );
        }
        for waiter in waiters {
            waiter.join().unwrap();
        }
    }
}
