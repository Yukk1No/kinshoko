//! 恢复的编排：占操作许可、推送进度、接取消，恢复出的资料库登记到本设备。规则都在
//! [`kinshoko_core::backup::BackupSource::restore`]，这里只接应用。

use super::*;
use kinshoko_core::RestoredLocation;
use kinshoko_core::backup::{
    PendingRestore, RestoreControl, RestoreRequest, RestoreSelection, UnregisteredLibrary,
    UnregisteredRestore, drop_registered, forget_restore, merge_unregistered, pending_restores,
    settle_restores,
};

/// 恢复进度清空并推送；正常结束、出错与 panic 展开都走这里。
struct RestoreEnding<'a>(&'a AppHandle);

impl Drop for RestoreEnding<'_> {
    fn drop(&mut self) {
        *lock(&self.0.state::<BackupState>().restoring) = None;
        publish(self.0);
    }
}

/// 恢复 `source` 给出的备份与快照：同一时间只做一次备份或恢复，恢复出的资料库登记到本设备。
/// `selection` 为 `None` 时恢复整个快照。原图写了多少经 `backup-status` 推送，
/// [`super::cancel_restore`] 可取消；取消时撤回这次写下的一切，以 `restoreCancelled` 结束。
pub(super) fn restore(
    app: &AppHandle,
    source: impl FnOnce(&AppHandle) -> Result<(BackupSource, String), CommandError>,
    into: &std::path::Path,
    selection: Option<&RestoreSelection>,
) -> Result<RestoreReport, CommandError> {
    let op = restore_permit(app)?;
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
        let pending = pending_restores(&groups).map_err(CommandError::from)?;
        check_pending_copy(&pending, &snapshot_id, into, selection)?;
        let catalog = crate::library::content_definitions(app)?;
        let existing = registered_names(app)?;
        let last = std::cell::Cell::new(std::time::Instant::now());
        let batch = source
            .restore(RestoreRequest {
                selection,
                existing: &existing,
                control: RestoreControl {
                    cancelled: &|| {
                        state
                            .cancel_restore
                            .load(std::sync::atomic::Ordering::SeqCst)
                    },
                    committing: &|| {
                        // Zero bytes also means "still preparing". End cancellable
                        // progress explicitly, without waiting for the next tick.
                        *lock(&state.restoring) = None;
                        publish(app);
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
                ..RestoreRequest::new(&snapshot_id, into, &groups, now(), &catalog)
            })
            .map_err(CommandError::from)?;
        let pending = PendingRestore {
            id: batch.id.clone(),
            libraries: batch
                .libraries
                .iter()
                .map(|l| RestoredLocation {
                    id: l.library.id.clone(),
                    root: l.library.root.clone(),
                })
                .collect(),
        };
        // 没登记上不算恢复失败：内容已在盘上，随报告交代，之后按 `restore_id` 重试。
        let unregistered = register(app, &groups, &pending);
        remember(app, &groups, pending, unregistered.clone());
        Ok(batch.report(unregistered))
    })();
    // 先清进度再放许可：放了许可后下一次恢复可能已经开始，不能清掉它的进度。
    drop(ending);
    drop(op);
    publish_notice(app, AppNotice::ReferenceGroupsChanged);
    result
}

/// 旧页面可能没看到后来提交的批次。只核对同一位置、同一恢复点里这次选中的图库，
/// 不凭文件夹名判断，也不在恢复日志锁内读图库。补登记另走 retry_restore_registration。
pub(crate) fn check_pending_copy(
    pending: &[PendingRestore],
    snapshot_id: &str,
    into: &Path,
    selection: Option<&RestoreSelection>,
) -> Result<(), CommandError> {
    for library in pending.iter().flat_map(|batch| &batch.libraries) {
        if library.root.parent() != Some(into) {
            continue;
        }
        let Ok(history) = kinshoko_core::Library::restore_provenance_at(&library.root, &library.id)
        else {
            continue;
        };
        if history.last().is_some_and(|from| {
            from.backup_id == snapshot_id
                && selection.is_none_or(|s| s.libraries.contains(&from.old_library_id))
        }) {
            return Err(CommandError::new(
                ErrorKind::RestoreRegistrationPending,
                "restored copy is awaiting registration",
            ));
        }
    }
    Ok(())
}

/// 登记一批恢复好的图库，登记上的销账；返回没登记上的与原因。不读备份。
fn register<R: tauri::Runtime>(
    app: &AppHandle<R>,
    groups: &ReferenceGroups,
    batch: &PendingRestore,
) -> Option<UnregisteredRestore> {
    let failed = crate::library::register_restored(app, groups, batch);
    settle(app, groups);
    if failed.is_empty() {
        return None;
    }
    Some(UnregisteredRestore {
        restore_id: batch.id.clone(),
        libraries: failed
            .into_iter()
            .map(|(library, mut reason)| {
                crate::run_log::warn("登记恢复出的图库", &reason);
                // 只在内容已经提交的回执里改写登记表错误，日志保留原始原因。
                if matches!(reason.kind, ErrorKind::Registry { .. }) {
                    reason.kind = ErrorKind::RestoreRegistrationPending;
                }
                UnregisteredLibrary {
                    name: library
                        .root
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    id: library.id,
                    root: library.root,
                    reason,
                }
            })
            .collect(),
    })
}

/// 已登记的销账，暂存没清完的接着清。
fn settle<R: tauri::Runtime>(app: &AppHandle<R>, groups: &ReferenceGroups) {
    let settled = crate::library::registered(app).and_then(|registered| {
        settle_restores(groups, &|id| registered.iter().any(|l| l.id == id))
            .map_err(CommandError::from)
    });
    if let Err(error) = settled {
        // 待办多留一阵不要紧：已登记的再登记一次什么也不改。
        crate::run_log::warn("记下恢复出的图库已登记", error);
    }
}

/// 补登记以前恢复好、却没登记上的图库（登记表写不进去，或登记前进程就结束了），返回仍没登记上的。
pub(crate) fn register_pending<R: tauri::Runtime>(
    app: &AppHandle<R>,
    groups: &ReferenceGroups,
) -> Result<(Vec<PendingRestore>, Vec<UnregisteredRestore>), CommandError> {
    let pending = PendingRestore::with_pending(groups, log_damaged, std::convert::identity)
        .map_err(CommandError::from)?;
    if pending.is_empty() {
        // 全部登记过、只剩暂存没清完的批次在这里收尾。
        settle(app, groups);
    }
    let left = pending
        .iter()
        .filter_map(|batch| register(app, groups, batch))
        .collect();
    Ok((pending, left))
}

/// 补一次登记，情况有变就推给界面：启动后，以及打开备份文件时。
pub(super) fn register_waiting(app: &AppHandle) -> Result<(), CommandError> {
    let state = app.state::<BackupState>();
    let _registration = lock(&state.registration);
    let groups = groups(app)?;
    let (tried, left) = register_pending(app, &groups)?;
    // 启动时不占恢复的许可（可能等网络盘很久），所以并进去，不整份替换。
    // 先读日志再锁名单：恢复全程占着日志的锁，进度回调又要读名单，反过来会互相等死。
    let changed = merge_waiting(&state, &groups, &tried, left)?;
    drop_waiting_registered(app);
    if changed {
        publish(app);
    }
    Ok(())
}

/// 画师从“打开图库”自己登记了的，不再列为等登记，也销账：以后从列表移除时不会又被补登记回来。
/// 要取切换锁、读写日志，不在通知的发布线程上调用。
pub(super) fn drop_waiting_registered(app: &AppHandle) {
    let state = app.state::<BackupState>();
    if lock(&state.unregistered).is_empty() {
        return;
    }
    let outcome = (|| {
        // 先读登记表再锁名单：两把锁不同时拿着。
        let registered = crate::library::registered(app)?;
        let changed = drop_registered(&mut lock(&state.unregistered), &|id| {
            registered.iter().any(|l| l.id == id)
        });
        if changed {
            publish(app);
            settle(app, &groups(app)?);
        }
        Ok::<_, CommandError>(())
    })();
    if let Err(error) = outcome {
        crate::run_log::warn("核对等登记的图库", error);
    }
}

fn log_damaged(path: &Path, error: kinshoko_core::backup::BackupError) {
    // 不上界面：坏件原位保留，运行日志给出维修位置。
    crate::run_log::warn(
        "恢复记录待修复",
        format_args!("{}: {error}", path.display()),
    );
}

fn merge_waiting(
    state: &BackupState,
    groups: &ReferenceGroups,
    tried: &[PendingRestore],
    left: Vec<UnregisteredRestore>,
) -> Result<bool, CommandError> {
    PendingRestore::with_pending(groups, log_damaged, |pending| {
        let mut current = lock(&state.unregistered);
        let before = current.clone();
        merge_unregistered(&mut current, tried, left, &pending);
        *current != before
    })
    .map_err(CommandError::from)
}

fn remember(
    app: &AppHandle,
    groups: &ReferenceGroups,
    batch: PendingRestore,
    unregistered: Option<UnregisteredRestore>,
) {
    if let Err(error) = merge_waiting(
        &app.state::<BackupState>(),
        groups,
        &[batch],
        unregistered.into_iter().collect(),
    ) {
        crate::run_log::warn("核对等登记的图库", error);
    }
    drop_waiting_registered(app);
}

/// 必须在取切换锁前调用。补登记即使已经读完网络盘，也要在恢复锁内重新核对待办。
pub(crate) fn cancel_restored_registration<R: tauri::Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
) -> Result<(), CommandError> {
    let groups = ReferenceGroups::open(&crate::library::data_dir(app).join(GROUPS_DIR))
        .map_err(CommandError::from)?;
    PendingRestore::cancel_library(&groups, library_id).map_err(CommandError::from)?;
    if let Some(state) = app.try_state::<BackupState>() {
        let changed = drop_registered(&mut lock(&state.unregistered), &|id| id == library_id);
        if changed {
            let status = state.status(&crate::library::data_dir(app));
            publish_notice(app, AppNotice::BackupStatus(Box::new(status)));
        }
    }
    Ok(())
}

/// 重新登记一批恢复好的图库，返回仍没登记上的（`null` 为全部登记好）。只认恢复时记下的身份与位置，
/// 不读备份，也就不会重新解包。
#[tauri::command]
pub async fn retry_restore_registration(
    app: AppHandle,
    restore_id: String,
    library_ids: Vec<String>,
) -> Result<Option<UnregisteredRestore>, CommandError> {
    command(move || {
        let _op = restore_permit(&app)?;
        let state = app.state::<BackupState>();
        let _registration = lock(&state.registration);
        let groups = groups(&app)?;
        let batch = pending_restores(&groups)
            .map_err(CommandError::from)?
            .into_iter()
            .find(|batch| batch.matches_retry(&restore_id, &library_ids))
            .ok_or_else(|| CommandError::from(kinshoko_core::DeviceLibraryError::UnknownLibrary))?;
        let unregistered = register(&app, &groups, &batch);
        remember(&app, &groups, batch, unregistered.clone());
        publish(&app);
        Ok(unregistered)
    })
    .await
}

/// 把一个恢复好、还没登记的图库从列表移除，以后也不再补登记；恢复出的文件夹不删。
#[tauri::command]
pub async fn forget_restore_registration(
    app: AppHandle,
    restore_id: String,
    library_id: String,
) -> Result<(), CommandError> {
    command(move || {
        let _op = restore_permit(&app)?;
        let state = app.state::<BackupState>();
        let _registration = lock(&state.registration);
        forget_restore(&groups(&app)?, &restore_id, &library_id).map_err(CommandError::from)?;
        lock(&state.unregistered).retain_mut(|restore| {
            if restore.restore_id == restore_id {
                restore.libraries.retain(|library| library.id != library_id);
            }
            !restore.libraries.is_empty()
        });
        publish(&app);
        Ok(())
    })
    .await
}

pub(super) fn restore_permit(app: &AppHandle) -> Result<BackupOperation, CommandError> {
    app.state::<BackupState>()
        .slot
        .try_begin(OperationKind::Restore)
        .map_err(|busy| backup_or_restore_running(busy.0))
}

/// 本机已登记的图库名：恢复出的图库不与它们重名。
pub(super) fn registered_names(app: &AppHandle) -> Result<Vec<String>, CommandError> {
    Ok(crate::library::registered(app)?
        .into_iter()
        .map(|l| l.name)
        .collect())
}
