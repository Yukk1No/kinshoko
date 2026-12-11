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
    BackupPlan, BackupPreview, BackupReport, BackupSource, BackupSources, BackupStatus,
    BackupTarget, RestoreReport, ScopeSelection, SnapshotSummary, Stamp, compute_scope,
};
use kinshoko_core::reference_groups::ReferenceGroups;
use tauri::{AppHandle, Manager};

mod opened_files;
mod operation;
mod package;
pub use opened_files::*;
pub use package::*;

use operation::{BackupOperation, OperationKind, OperationSlot};

const GROUPS_DIR: &str = "reference-groups";
/// 没有键盘、鼠标、笔输入这么久算空闲。
const IDLE_AFTER_MS: u32 = 10 * 60 * 1000;
const CHECK_EVERY: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct BackupState {
    plan: Mutex<Option<BackupPlan>>,
    slot: Arc<OperationSlot>,
    /// 正在导出备份文件时的进度与取消标记。
    export: Mutex<Option<kinshoko_core::backup::PackageProgress>>,
    cancel_export: std::sync::atomic::AtomicBool,
    /// 正在恢复时原图写了多少与取消标记。
    restoring: Mutex<Option<kinshoko_core::backup::PackageProgress>>,
    cancel_restore: std::sync::atomic::AtomicBool,
}

/// 现在，带本地时区偏移。
fn now() -> Stamp {
    let local = jiff::ZonedDateTime::now();
    Stamp::new(
        local.timestamp().as_millisecond(),
        local.offset().seconds() / 60,
    )
}

fn with_plan<T>(
    app: &AppHandle,
    f: impl FnOnce(&mut BackupPlan) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    let state = app.state::<BackupState>();
    let mut plan = lock(&state.plan);
    if plan.is_none() {
        *plan =
            Some(BackupPlan::open(&crate::library::data_dir(app)).map_err(CommandError::system)?);
    }
    f(plan.as_mut().expect("计划已读取"))
}

fn groups(app: &AppHandle) -> Result<ReferenceGroups, CommandError> {
    ReferenceGroups::open(&crate::library::data_dir(app).join(GROUPS_DIR))
        .map_err(CommandError::from)
}

fn status(app: &AppHandle) -> Result<BackupStatus, CommandError> {
    let plan = with_plan(app, |p| Ok(p.view(now())))?;
    let state = app.state::<BackupState>();
    let (running, last_report) = state.slot.snapshot();
    let package_export = *lock(&state.export);
    let restoring = *lock(&state.restoring);
    Ok(BackupStatus {
        plan,
        running,
        last_report,
        package_export,
        restoring,
    })
}

/// 推送备份状态，并按状态与界面语言更新托盘提示。
fn publish(app: &AppHandle) {
    if let Ok(status) = status(app) {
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
}

pub(crate) fn on_notice(app: &AppHandle, notice: &AppNotice) {
    if matches!(notice, AppNotice::InterfaceLanguageChanged(_)) {
        publish(app);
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
            plan.record_problem(
                now(),
                StoredReason::Code(ErrorKind::RestorePendingRollback {
                    cause: Box::new(error.into()),
                }),
                false,
            )
            .map_err(CommandError::system)
        });
    }
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("kinshoko-backup-idle".into())
        .spawn(move || {
            loop {
                std::thread::sleep(CHECK_EVERY);
                if idle() {
                    run_if_due(&app);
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

fn due(app: &AppHandle) -> bool {
    with_plan(app, |p| Ok(p.due(now()))).unwrap_or(false)
}

/// 到期且能领到许可就备份一次；已有备份或恢复在做时跳过。
fn run_if_due(app: &AppHandle) {
    if !due(app) {
        return;
    }
    let slot = Arc::clone(&app.state::<BackupState>().slot);
    if let Ok(op) = slot.try_begin(OperationKind::Backup) {
        run(app, op);
    }
}

/// 主窗口关闭（画师眼里的“退出”）：今天还没备份就在后台备份，进程留在托盘。
pub fn on_main_window_closed(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || run_if_due(&app));
}

/// 托盘“退出”：今天还没备份就先备份（或等正在进行的备份结束），再结束进程。
pub fn quit(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        run_if_due(&app);
        app.state::<BackupState>().slot.wait_idle();
        app.exit(0);
    });
}

/// 结束一次备份：先归还许可，再推一次 `backup-status`。正常结束与 panic 展开都走这里，
/// 界面不会停在“正在备份 n/m”。
struct Ending<'a> {
    app: &'a AppHandle,
    op: Option<BackupOperation>,
}

impl Drop for Ending<'_> {
    fn drop(&mut self) {
        drop(self.op.take());
        publish(self.app);
    }
}

/// 按计划备份一次（在调用方的线程上）。许可必须由调用方先领到。
fn run(app: &AppHandle, op: BackupOperation) {
    let mut ending = Ending { app, op: Some(op) };
    debug_assert_eq!(
        ending.op.as_ref().expect("备份许可在结束前置空").kind(),
        OperationKind::Backup
    );
    publish(app);
    let started = now();
    let outcome = (|| {
        let (target, selection) = with_plan(app, |p| {
            Ok((p.target().map(PathBuf::from), p.selection().clone()))
        })?;
        let Some(target) = target else {
            return Err(no_target());
        };
        let registry = crate::library::registered(app)?;
        let groups = groups(app)?;
        let scope = compute_scope(
            &registry,
            &groups.list().map_err(CommandError::from)?,
            &selection,
        );
        let catalog = crate::library::content_definitions(app)?;
        let mut last = std::time::Instant::now();
        let result = BackupTarget::new(&target).run_with_catalog(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &groups,
            },
            &catalog,
            started,
            &mut |progress| {
                ending
                    .op
                    .as_ref()
                    .expect("备份许可在结束前置空")
                    .report(progress);
                if last.elapsed() > Duration::from_millis(250) || progress.done == progress.total {
                    last = std::time::Instant::now();
                    publish(app);
                }
            },
        );
        Ok(result)
    })();
    let report = with_plan(app, |plan| {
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
        recorded.map(|()| report).map_err(CommandError::system)
    });
    let report = report.ok().flatten();
    ending
        .op
        .take()
        .expect("备份许可在结束前置空")
        .finish(report);
}

/// 手动备份忙时仍报 `BackupRunning`：恢复在进行时也一样（#325 已确认的既有行为）。
fn backup_running(_running: OperationKind) -> CommandError {
    CommandError::new(ErrorKind::BackupRunning, "正在备份，请等这次完成")
}

/// 恢复忙时不区分正在做的是备份还是恢复，沿用既有错误代码。
fn backup_or_restore_running(_running: OperationKind) -> CommandError {
    CommandError::new(
        ErrorKind::BackupOrRestoreRunning,
        "正在备份或恢复，请等这次完成",
    )
}

fn no_target() -> CommandError {
    CommandError::new(ErrorKind::NoBackupTarget, "还没有选择备份目标")
}

#[tauri::command]
pub async fn backup_status(app: AppHandle) -> Result<BackupStatus, CommandError> {
    command(move || status(&app)).await
}

/// 选择（`None` 为清除）备份目标目录。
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
        with_plan(&app, |p| {
            p.set_target(target.as_deref())
                .map_err(CommandError::system)
        })?;
        publish(&app);
        status(&app)
    })
    .await
}

#[tauri::command]
pub async fn set_backup_selection(
    app: AppHandle,
    selection: ScopeSelection,
) -> Result<BackupStatus, CommandError> {
    command(move || {
        with_plan(&app, |p| {
            p.set_selection(selection).map_err(CommandError::system)
        })?;
        publish(&app);
        status(&app)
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
    let op = app
        .state::<BackupState>()
        .slot
        .try_begin(OperationKind::Backup)
        .map_err(|busy| backup_running(busy.0))?;
    let _join = std::thread::Builder::new()
        .name("kinshoko-backup-manual".into())
        .spawn(move || run(&app, op))
        .map_err(CommandError::system)?;
    Ok(())
}

/// 备份目标里的完整快照，新的在前。
#[tauri::command]
pub async fn backup_snapshots(app: AppHandle) -> Result<Vec<SnapshotSummary>, CommandError> {
    command(move || {
        let target =
            with_plan(&app, |p| Ok(p.target().map(PathBuf::from)))?.ok_or_else(no_target)?;
        BackupTarget::new(&target)
            .snapshots()
            .map_err(CommandError::from)
    })
    .await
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
            |app| {
                let target =
                    with_plan(app, |p| Ok(p.target().map(PathBuf::from)))?.ok_or_else(no_target)?;
                Ok((
                    BackupSource::Folder(BackupTarget::new(&target)),
                    snapshot_id,
                ))
            },
            &into,
            None,
        )
    })
    .await
}

/// 导入时认出的备份（备份目标、`kinshoko-backup/` 或其中的位置，或手动压成 ZIP 的备份文件夹）
/// 里的完整快照，新的在前。
#[tauri::command]
pub async fn backup_source_snapshots(
    source: PathBuf,
) -> Result<Vec<SnapshotSummary>, CommandError> {
    command(move || {
        BackupSource::open(&source)
            .and_then(|source| source.snapshots())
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

/// 恢复进度清空并推送；正常结束、出错与 panic 展开都走这里。
struct RestoreEnding<'a>(&'a AppHandle);

impl Drop for RestoreEnding<'_> {
    fn drop(&mut self) {
        *lock(&self.0.state::<BackupState>().restoring) = None;
        publish(self.0);
    }
}

/// 恢复 `source` 给出的备份与快照：同一时间只做一次备份或恢复，恢复出的资料库登记到本设备。
/// `selection` 为 `None` 时恢复整个快照。原图写了多少经 `backup-status` 推送，[`cancel_restore`]
/// 可取消；取消时撤回这次写下的一切，以 `restoreCancelled` 结束。
fn restore(
    app: &AppHandle,
    source: impl FnOnce(&AppHandle) -> Result<(BackupSource, String), CommandError>,
    into: &std::path::Path,
    selection: Option<&kinshoko_core::backup::RestoreSelection>,
) -> Result<RestoreReport, CommandError> {
    let op = app
        .state::<BackupState>()
        .slot
        .try_begin(OperationKind::Restore)
        .map_err(|busy| backup_or_restore_running(busy.0))?;
    let state = app.state::<BackupState>();
    state
        .cancel_restore
        .store(false, std::sync::atomic::Ordering::SeqCst);
    *lock(&state.restoring) = Some(kinshoko_core::backup::PackageProgress {
        done_bytes: 0,
        total_bytes: 0,
    });
    let ending = RestoreEnding(app);
    publish(app);
    let result = (|| {
        let (source, snapshot_id) = source(app)?;
        let groups = groups(app)?;
        let catalog = crate::library::content_definitions(app)?;
        let existing = registered_names(app)?;
        let last = std::cell::Cell::new(std::time::Instant::now());
        let report = source
            .restore_with(
                &snapshot_id,
                into,
                &groups,
                now(),
                Some(&catalog),
                selection,
                &existing,
                kinshoko_core::backup::RestoreControl {
                    cancelled: &|| {
                        state
                            .cancel_restore
                            .load(std::sync::atomic::Ordering::SeqCst)
                    },
                    progress: &|progress| {
                        *lock(&state.restoring) = Some(progress);
                        // 原图写完的那次一定推送：界面据此收起「取消」。
                        let finished = progress.done_bytes >= progress.total_bytes;
                        if finished || last.get().elapsed() > Duration::from_millis(250) {
                            last.set(std::time::Instant::now());
                            publish(app);
                        }
                    },
                },
            )
            .map_err(CommandError::from)?;
        let roots: Vec<PathBuf> = report
            .libraries
            .iter()
            .map(|l| l.library.root.clone())
            .collect();
        crate::library::register_restored(app, &roots)?;
        Ok(report)
    })();
    // 先清进度再放许可：放了许可后下一次恢复可能已经开始，不能清掉它的进度。
    drop(ending);
    drop(op);
    publish_notice(app, AppNotice::ReferenceGroupsChanged);
    result
}

/// 本机已登记的图库名：恢复出的图库不与它们重名。
fn registered_names(app: &AppHandle) -> Result<Vec<String>, CommandError> {
    Ok(crate::library::registered(app)?
        .into_iter()
        .map(|l| l.name)
        .collect())
}

/// 备份没有完成：逐条记下没能备份的部分。
fn incomplete(report: &BackupReport) -> StoredReason {
    StoredReason::Code(ErrorKind::BackupProblems {
        problems: report.problems.iter().map(|p| p.kind.clone()).collect(),
    })
}
