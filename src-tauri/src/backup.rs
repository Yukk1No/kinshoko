//! 本地备份与恢复（#69）的命令层：规则都在 `kinshoko_core::backup`，这里只接应用：读本设备登记表、
//! 定时检查空闲、退出与关闭主窗口时触发自动备份、推送状态。
//!
//! - 计划（目标、范围、最近一次结果）存在数据根目录的 `backup.json`（见 `crate::data_dirs`）。
//! - 每天第一次退出（关闭主窗口或托盘“退出”）或空闲时自动备份一次；目标不在时记下，界面与托盘
//!   提示，下次再试。
//! - 备份按位置与身份读资料库，不经活动资料库的句柄；读登记表时取切换锁（#49）。恢复出的资料库
//!   只登记、不切换；参考组恢复为新的参考组，推送 `reference-groups` 让列表刷新。
//! - 状态变化推送 `backup-status`（[`BackupStatus`]）。

use crate::app_notice::{AppNotice, publish as publish_notice};
use crate::blocking::command;
use crate::command_error::CommandError;
use crate::sync::lock;
use crate::ui_text::{Text, text};
use kinshoko_core::error_projection::{ErrorKind, StoredReason};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use kinshoko_core::backup::{
    BackupFailure, BackupPlan, BackupPlanView, BackupPreview, BackupReport, BackupSource,
    BackupSources, BackupStatus, BackupTarget, RestoreReport, ScopeSelection, SnapshotList, Stamp,
    compute_scope,
};
use kinshoko_core::reference_groups::ReferenceGroups;
use tauri::{AppHandle, Manager};

mod opened_files;
mod operation;
mod package;
mod restoring;
pub use opened_files::*;
pub use package::*;

use operation::{BackupOperation, ExitRequest, OperationKind, OperationSlot};
pub use restoring::*;
use restoring::{registered_names, restore};

const GROUPS_DIR: &str = "reference-groups";
/// 没有键盘、鼠标、笔输入这么久算空闲。
const IDLE_AFTER_MS: u32 = 10 * 60 * 1000;
const CHECK_EVERY: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct BackupState {
    plan: Mutex<PlanCache>,
    slot: Arc<OperationSlot>,
    /// 启动补登记、重试、移除串行。新恢复和进度推送不等这个锁。
    registration: Mutex<()>,
    /// 正在导出备份文件时的进度与取消标记。
    export: Mutex<Option<kinshoko_core::backup::PackageProgress>>,
    cancel_export: std::sync::atomic::AtomicBool,
    /// 正在恢复时原图写了多少与取消标记。
    restoring: Mutex<Option<kinshoko_core::backup::PackageProgress>>,
    cancel_restore: std::sync::atomic::AtomicBool,
    /// 恢复好、还没登记上的图库，随状态推给界面；待办本身在恢复日志里。
    unregistered: Mutex<Vec<kinshoko_core::backup::UnregisteredRestore>>,
}

/// 现在，带本地时区偏移。
fn now() -> Stamp {
    let local = jiff::ZonedDateTime::now();
    Stamp::new(
        local.timestamp().as_millisecond(),
        local.offset().seconds() / 60,
    )
}

#[derive(Default)]
struct PlanCache {
    loaded: Option<BackupPlan>,
    unavailable_since: Option<Stamp>,
}

impl PlanCache {
    fn load(&mut self, dir: &Path, slot: &OperationSlot) -> std::io::Result<&mut BackupPlan> {
        if self.loaded.as_ref().is_some_and(|p| !p.is_current()) {
            self.loaded = None;
            slot.clear_report();
        }
        if self.loaded.is_none() {
            self.loaded = Some(BackupPlan::open(dir)?);
            self.unavailable_since = None;
        }
        Ok(self.loaded.as_mut().expect("plan loaded"))
    }

    fn set_target_or_rebuild(
        &mut self,
        dir: &Path,
        slot: &OperationSlot,
        target: Option<&Path>,
    ) -> std::io::Result<()> {
        if let Some(target) = target {
            let plan = self.load(dir, slot)?;
            if plan.target() != Some(target) {
                plan.set_target(Some(target))?;
                slot.clear_report();
            }
            return Ok(());
        }

        // A stale page can still request repair after a status read has
        // cleared unavailable_since. Recheck under the plan lock.
        match self.load(dir, slot) {
            Ok(_) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::InvalidData => {
                self.loaded = Some(BackupPlan::rebuild(dir)?);
                self.unavailable_since = None;
                Ok(())
            }
            Err(e) => Err(e),
        }
    }
}

fn with_plan<T>(
    app: &AppHandle,
    f: impl FnOnce(&mut BackupPlan) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    let state = app.state::<BackupState>();
    let mut cached = lock(&state.plan);
    let plan = cached
        .load(&crate::library::data_dir(app), &state.slot)
        .map_err(plan_error)?;
    let generation = plan.generation();
    let result = f(plan);
    if generation != plan.generation() {
        state.slot.clear_report();
    }
    result
}

fn plan_error(error: std::io::Error) -> CommandError {
    let detail = format!("backup.json: {error}");
    CommandError::new(
        ErrorKind::BackupIo {
            detail: detail.clone(),
        },
        detail,
    )
}

fn groups(app: &AppHandle) -> Result<ReferenceGroups, CommandError> {
    ReferenceGroups::open(&crate::library::data_dir(app).join(GROUPS_DIR))
        .map_err(CommandError::from)
}

impl BackupState {
    pub(crate) fn before_install_exit(&self) {
        self.slot.before_install_exit();
    }

    /// 只带走操作许可，下载时不持有操作位的锁。
    pub(crate) fn begin_install(&self) -> Result<impl Drop + use<>, CommandError> {
        self.slot
            .try_begin(OperationKind::Install)
            .map_err(|busy| backup_or_restore_running(busy.0))
    }

    fn status(&self, dir: &Path) -> BackupStatus {
        let mut cache = lock(&self.plan);
        // A failed plan read is a view only. No writable plan is installed,
        // and independent export and restore progress stays observable.
        let plan = match cache.load(dir, &self.slot) {
            Ok(plan) => plan.view(now()),
            Err(error) => BackupPlanView {
                target: None,
                selection: ScopeSelection::All,
                due: false,
                last_success: None,
                last_snapshot: None,
                last_failure: Some(BackupFailure {
                    at: *cache.unavailable_since.get_or_insert_with(now),
                    reason: plan_error(error).into(),
                    target_unavailable: false,
                }),
            },
        };
        let (running, last_report) = self.slot.snapshot();
        drop(cache);
        let package_export = *lock(&self.export);
        let restoring = *lock(&self.restoring);
        let unregistered = lock(&self.unregistered).clone();
        BackupStatus {
            plan,
            running,
            last_report,
            package_export,
            restoring,
            unregistered,
        }
    }
}

fn status(app: &AppHandle) -> BackupStatus {
    app.state::<BackupState>()
        .status(&crate::library::data_dir(app))
}

/// 推送备份状态，并按状态与界面语言更新托盘提示。
fn publish(app: &AppHandle) {
    let status = status(app);
    let tooltip = if status.running.is_some() {
        text(Text::TrayBackingUp).to_owned()
    } else if status.plan.last_failure.is_some() {
        // 原因是错误代码，按界面语言的文案在备份页里显示；托盘只提醒一句。
        text(Text::TrayBackupFailed).to_owned()
    } else {
        "Kinshoko".to_owned()
    };
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(tooltip));
    }
    publish_notice(app, AppNotice::BackupStatus(Box::new(status)));
}

pub(crate) fn on_notice(app: &AppHandle, notice: &AppNotice) {
    if matches!(notice, AppNotice::InterfaceLanguageChanged(_)) {
        publish(app);
    }
    if matches!(notice, AppNotice::RegistryChanged) && app.try_state::<BackupState>().is_some() {
        let app = app.clone();
        std::thread::spawn(move || restoring::drop_waiting_registered(&app));
    }
}

/// 应用启动时调用：管理状态，开始每分钟检查一次“空闲且到期”。
pub fn manage(app: &AppHandle) {
    app.manage(BackupState::default());
    // Before opening the main window, undo only recorded new identities from interrupted restores.
    if let Err(error) = groups(app).and_then(|groups| {
        kinshoko_core::backup::recover_restores(&groups).map_err(CommandError::from)
    }) {
        let _ = with_plan(app, |plan| {
            if let Err(error) = plan.record_problem(
                now(),
                StoredReason::Code(ErrorKind::RestorePendingRollback {
                    cause: Box::new(error.into()),
                }),
                false,
            ) {
                plan.report_save_failure(now(), plan_error(error).into());
            }
            Ok(())
        });
    }
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("kinshoko-backup-idle".into())
        .spawn(move || {
            // 图库可能在没连上的网络盘上，不在启动路径里等。
            if let Err(error) = restoring::register_waiting(&app) {
                // 不上界面：后台补登记失败记入运行日志。
                crate::run_log::warn("补登记恢复出的图库", error);
            }
            loop {
                std::thread::sleep(CHECK_EVERY);
                if idle() {
                    run_if_due(&app, None);
                }
            }
        });
}

#[cfg(windows)]
fn idle() -> bool {
    crate::desktop::win32::idle_ms().is_some_and(|ms| ms >= IDLE_AFTER_MS)
}

#[cfg(not(windows))]
fn idle() -> bool {
    false
}

fn run_if_due(app: &AppHandle, exit: Option<&ExitRequest>) {
    let job = with_plan(app, |plan| {
        BackupJob::if_due(plan, &app.state::<BackupState>().slot, exit)
    });
    match job {
        Ok(Some(job)) => run(app, job),
        Err(e) if matches!(e.kind(), ErrorKind::BackupIo { .. }) => publish(app),
        _ => {}
    }
}

/// Read the preference on the close worker. The event loop must never wait for ShellState.
pub fn on_main_window_closed(app: &AppHandle, hint: crate::shell::TrayHint) {
    let app = app.clone();
    std::thread::spawn(move || {
        let stay = app
            .state::<crate::shell::ShellState>()
            .0
            .lock()
            .map(|shell| shell.settings.close_to_tray())
            .unwrap_or(true);
        if !stay {
            quit(&app);
            return;
        }
        crate::shell::show_tray_hint_once(&app, hint);
        app.state::<BackupState>()
            .slot
            .on_window_closed(|| run_if_due(&app, None));
    });
}

/// 点过托盘“退出”，进程正要结束。
pub fn quitting(app: &AppHandle) -> bool {
    app.state::<BackupState>().slot.exiting()
}

/// 托盘“退出”：今天还没备份就先备份（或等正在进行的备份结束），再结束进程。
pub fn quit(app: &AppHandle) {
    let Some(exit) = app.state::<BackupState>().slot.request_exit() else {
        return;
    };
    let app = app.clone();
    if let Err(error) = std::thread::Builder::new()
        .name("kinshoko-backup-exit".into())
        .spawn(move || {
            exit.finish(|exit| run_if_due(&app, Some(exit)));
            app.exit(0);
        })
    {
        crate::run_log::warn("backup exit", error);
    }
}

/// 结束一次备份：先归还许可，再推一次 `backup-status`。正常结束与 panic 展开都走这里，
/// 界面不会停在“正在备份 n/m”。
struct Ending<'a> {
    app: &'a AppHandle,
    job: Option<BackupJob>,
}

impl Drop for Ending<'_> {
    fn drop(&mut self) {
        drop(self.job.take());
        publish(self.app);
    }
}

type Outcome = Result<Result<BackupReport, kinshoko_core::backup::BackupError>, CommandError>;

struct BackupJob {
    op: BackupOperation,
    generation: uuid::Uuid,
    target: PathBuf,
    selection: ScopeSelection,
}

impl BackupJob {
    fn if_due(
        plan: &BackupPlan,
        slot: &Arc<OperationSlot>,
        exit: Option<&ExitRequest>,
    ) -> Result<Option<Self>, CommandError> {
        if !plan.due(now()) {
            return Ok(None);
        }
        Self::begin(plan, slot, exit).map(Some)
    }

    // Both begin and finish run under the plan lock. The copy itself never does.
    fn begin(
        plan: &BackupPlan,
        slot: &Arc<OperationSlot>,
        exit: Option<&ExitRequest>,
    ) -> Result<Self, CommandError> {
        let op = match exit {
            Some(request) => request.begin_backup(),
            None => slot.try_begin(OperationKind::Backup),
        }
        .map_err(|busy| backup_running(busy.0))?;
        Ok(Self {
            op,
            generation: plan.generation(),
            target: plan.target().ok_or_else(no_target)?.to_owned(),
            selection: plan.selection().clone(),
        })
    }

    fn finish(self, plan: &mut BackupPlan, started: Stamp, outcome: Outcome) {
        if self.generation != plan.generation() {
            return;
        }
        let (recorded, report) = match outcome {
            Ok(Ok(report)) if report.complete => (
                plan.record_success(started, &report.snapshot_id),
                Some(report),
            ),
            Ok(Ok(report)) => (
                plan.record_problem(now(), incomplete(&report), false),
                Some(report),
            ),
            Ok(Err(e)) => (plan.record_failure(now(), e), None),
            Err(e) => (plan.record_problem(now(), e.into(), false), None),
        };
        match recorded {
            Ok(()) => self.op.finish(report),
            Err(error) => plan.report_save_failure(now(), plan_error(error).into()),
        }
    }
}

fn run(app: &AppHandle, job: BackupJob) {
    debug_assert_eq!(job.op.kind(), OperationKind::Backup);
    let mut ending = Ending {
        app,
        job: Some(job),
    };
    publish(app);
    let started = now();
    let outcome = (|| {
        let job = ending.job.as_ref().expect("active backup");
        let registry = crate::library::registered(app)?;
        let groups = groups(app)?;
        let scope = compute_scope(
            &registry,
            &groups.list().map_err(CommandError::from)?,
            &job.selection,
        );
        let catalog = crate::library::content_definitions(app)?;
        let mut last = std::time::Instant::now();
        let result = BackupTarget::new(&job.target).run_with_catalog(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &groups,
            },
            &catalog,
            started,
            &mut |progress| {
                job.op.report(progress);
                if last.elapsed() > Duration::from_millis(250) || progress.done == progress.total {
                    last = std::time::Instant::now();
                    publish(app);
                }
            },
        );
        Ok(result)
    })();
    let state = app.state::<BackupState>();
    let mut cached = lock(&state.plan);
    if let Some(plan) = cached.loaded.as_mut() {
        ending
            .job
            .take()
            .expect("active backup")
            .finish(plan, started, outcome);
    }
}

/// 手动备份忙时仍报 `BackupRunning`：恢复在进行时也一样（#325 已确认的既有行为）。
fn backup_running(running: OperationKind) -> CommandError {
    if running == OperationKind::Install {
        return crate::updater::UpdateRejection::Installing.into();
    }
    CommandError::new(ErrorKind::BackupRunning, "正在备份，请等这次完成")
}

/// 恢复忙时不区分正在做的是备份还是恢复，沿用既有错误代码。
fn backup_or_restore_running(running: OperationKind) -> CommandError {
    if running == OperationKind::Install {
        return crate::updater::UpdateRejection::Installing.into();
    }
    CommandError::new(
        ErrorKind::BackupOrRestoreRunning,
        "正在备份或恢复，请等这次完成",
    )
}

fn configured_target(app: &AppHandle) -> Result<BackupTarget, CommandError> {
    let path = with_plan(app, |p| Ok(p.target().map(PathBuf::from)))?.ok_or_else(no_target)?;
    Ok(BackupTarget::new(&path))
}

fn no_target() -> CommandError {
    CommandError::new(ErrorKind::NoBackupTarget, "还没有选择备份目标")
}

#[tauri::command]
pub async fn backup_status(app: AppHandle) -> Result<BackupStatus, CommandError> {
    command(move || Ok(status(&app))).await
}

/// 选择备份目标目录。`None` 只请求重建损坏的计划，不能清除已有目标。
#[tauri::command]
pub async fn set_backup_target(
    app: AppHandle,
    target: Option<PathBuf>,
) -> Result<BackupStatus, CommandError> {
    command(move || {
        if let Some(t) = &target
            && !t.is_dir()
        {
            return Err(CommandError::new(
                ErrorKind::BackupTargetMissing {
                    path: t.display().to_string(),
                },
                format!("备份目标不在：{}", t.display()),
            ));
        }
        let state = app.state::<BackupState>();
        let result = lock(&state.plan).set_target_or_rebuild(
            &crate::library::data_dir(&app),
            &state.slot,
            target.as_deref(),
        );
        publish(&app);
        result.map_err(plan_error)?;
        Ok(status(&app))
    })
    .await
}

#[tauri::command]
pub async fn set_backup_selection(
    app: AppHandle,
    selection: ScopeSelection,
) -> Result<BackupStatus, CommandError> {
    command(move || {
        let result = with_plan(&app, |p| p.set_selection(selection).map_err(plan_error));
        publish(&app);
        result?;
        Ok(status(&app))
    })
    .await
}

/// 执行前的范围与容量：会一起带上的关联参考组与外库、没覆盖的内容、要新写入的量。
#[tauri::command]
pub async fn backup_preview(
    app: AppHandle,
    selection: ScopeSelection,
) -> Result<BackupPreview, CommandError> {
    command(move || {
        let registry = crate::library::registered(&app)?;
        let groups = groups(&app)?;
        let scope = compute_scope(
            &registry,
            &groups.list().map_err(CommandError::from)?,
            &selection,
        );
        let destination = with_plan(&app, |p| Ok(p.target().map(PathBuf::from)))?;
        let target = BackupTarget::new(destination.as_deref().unwrap_or_else(|| Path::new("")));
        let available = destination.is_some() && target.available();
        let estimate = target
            .estimate(
                &scope,
                &BackupSources {
                    libraries: &registry,
                    groups: &groups,
                },
            )
            .map_err(CommandError::from)?;
        #[cfg(windows)]
        let target_free_bytes = if available {
            crate::desktop::win32::available_disk_bytes(target.dir())
        } else {
            None
        };
        #[cfg(not(windows))]
        let target_free_bytes = None;
        Ok(BackupPreview {
            scope,
            estimate,
            target_available: available,
            target_free_bytes,
        })
    })
    .await
}

/// 马上备份一次（手动），在后台进行；进度与结果经 `backup-status` 推送。
/// 命令返回成功时许可已经领到，这次备份不会被退出等待漏掉。
#[tauri::command]
pub async fn start_backup(app: AppHandle) -> Result<(), CommandError> {
    command(move || {
        let job = with_plan(&app, |plan| {
            BackupJob::begin(plan, &app.state::<BackupState>().slot, None)
        })?;
        std::thread::Builder::new()
            .name("kinshoko-backup-manual".into())
            .spawn(move || run(&app, job))
            .map_err(CommandError::system)?;
        Ok(())
    })
    .await
}

/// 备份目标里的日期，新的在前；读不了的另列。
#[tauri::command]
pub async fn backup_snapshots(app: AppHandle) -> Result<SnapshotList, CommandError> {
    command(move || Ok(configured_target(&app)?.snapshot_list()?)).await
}

/// 从快照恢复出独立的资料库（放在 `into` 下，登记到本设备但不切换）与参考组，并返回自动运行的
/// 往返检查结果。不覆盖现有的资料库与参考组。
#[tauri::command]
pub async fn restore_backup(
    app: AppHandle,
    snapshot_id: String,
    into: PathBuf,
) -> Result<RestoreReport, CommandError> {
    command(move || {
        restore(
            &app,
            |app| Ok((BackupSource::Folder(configured_target(app)?), snapshot_id)),
            &into,
            None,
        )
    })
    .await
}

/// 导入时认出的备份（备份目标、`kinshoko-backup/` 或其中的位置，或手动压成 ZIP 的备份文件夹）
/// 里的日期，新的在前；读不了的另列。
#[tauri::command]
pub async fn backup_source_snapshots(source: PathBuf) -> Result<SnapshotList, CommandError> {
    command(move || {
        BackupSource::open(&source)
            .and_then(|source| source.snapshot_list())
            .map_err(CommandError::from)
    })
    .await
}

/// 把导入时认出的备份里的快照 `snapshot_id` 恢复成新资料库，与 [`restore_backup`] 相同，
/// 不用先把它设为备份目标。
#[tauri::command]
pub async fn restore_backup_source(
    app: AppHandle,
    source: PathBuf,
    snapshot_id: String,
    into: PathBuf,
) -> Result<RestoreReport, CommandError> {
    command(move || {
        restore(
            &app,
            |_| {
                let source = BackupSource::open(&source).map_err(CommandError::from)?;
                Ok((source, snapshot_id))
            },
            &into,
            None,
        )
    })
    .await
}

/// 取消正在进行的恢复；没有在恢复时什么也不做。写完原图、开始发布后不再停下。
#[tauri::command]
pub async fn cancel_restore(app: AppHandle) -> Result<(), CommandError> {
    app.state::<BackupState>()
        .cancel_restore
        .store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

/// 备份没有完成：逐条记下没能备份的部分。
fn incomplete(report: &BackupReport) -> StoredReason {
    StoredReason::Code(ErrorKind::BackupProblems {
        problems: report.problems.iter().map(|p| p.kind.clone()).collect(),
    })
}

#[cfg(test)]
mod plan_status_tests {
    use super::*;
    use kinshoko_core::backup::PackageProgress;

    #[test]
    fn stale_rebuild_after_status_refresh_preserves_the_repaired_plan() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let state = BackupState::default();
        let path = dir.join("backup.json");
        let mut plan = BackupPlan::open(dir).unwrap();
        plan.set_target(Some(dir)).unwrap();
        let original = std::fs::read(&path).unwrap();
        std::fs::write(&path, b"{").unwrap();
        assert!(state.status(dir).plan.last_failure.is_some());

        // Another status read sees the repair before the stale page submits.
        std::fs::write(&path, &original).unwrap();
        let repaired = state.status(dir).plan;
        assert!(repaired.target.is_some());
        lock(&state.plan)
            .set_target_or_rebuild(dir, &state.slot, None)
            .unwrap();
        assert_eq!(state.status(dir).plan, repaired);
        assert_eq!(std::fs::read(&path).unwrap(), original);
        assert_eq!(std::fs::read_dir(dir).unwrap().count(), 1);
    }

    #[test]
    fn damaged_plan_keeps_progress_and_can_be_rebuilt_without_restart() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let state = BackupState::default();
        lock(&state.plan)
            .set_target_or_rebuild(dir, &state.slot, Some(dir))
            .unwrap();
        assert!(state.status(dir).plan.due);
        let progress = Some(PackageProgress {
            done_bytes: 4,
            total_bytes: 8,
        });
        *lock(&state.restoring) = progress;
        *lock(&state.export) = progress;
        let path = dir.join("backup.json");
        std::fs::write(&path, b"{").unwrap();
        let status = state.status(dir);
        assert_eq!(status.restoring, progress);
        assert_eq!(status.package_export, progress);
        assert!(status.plan.last_failure.is_some());
        assert_eq!(state.status(dir).plan, status.plan);
        assert!(
            lock(&state.plan)
                .set_target_or_rebuild(dir, &state.slot, Some(dir))
                .is_err()
        );
        assert_eq!(std::fs::read(&path).unwrap(), b"{");
        lock(&state.plan)
            .set_target_or_rebuild(dir, &state.slot, None)
            .unwrap();
        let rebuilt = state.status(dir);
        assert!(rebuilt.plan.last_failure.is_none());
        assert!(rebuilt.plan.target.is_none());
        assert_eq!(rebuilt.restoring, progress);
        let archive = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .find(|path| path.extension().is_some_and(|ext| ext == "bak"))
            .unwrap();
        assert_eq!(std::fs::read(archive).unwrap(), b"{");
    }
}
