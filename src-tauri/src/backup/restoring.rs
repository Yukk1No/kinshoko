//! 恢复的编排：占操作许可、推送进度、接取消，恢复出的资料库登记到本设备。规则都在
//! [`kinshoko_core::backup::BackupSource::restore`]，这里只接应用。

use super::*;
use kinshoko_core::RestoredLocation;
use kinshoko_core::backup::{
    RestoreControl, RestoreRequest, RestoreSelection, pending_restores, settle_restores,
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
            .restore(RestoreRequest {
                selection,
                existing: &existing,
                control: RestoreControl {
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
                ..RestoreRequest::new(&snapshot_id, into, &groups, now(), &catalog)
            })
            .map_err(CommandError::from)?;
        let restored: Vec<RestoredLocation> = report
            .libraries
            .iter()
            .map(|l| RestoredLocation {
                id: l.library.id.clone(),
                root: l.library.root.clone(),
            })
            .collect();
        // 登记失败时内容仍留在盘上，下次启动由 `register_pending` 补登记。
        crate::library::register_restored(app, &restored)?;
        if let Err(error) = settle(app, &groups) {
            crate::run_log::warn("记下恢复出的图库已登记", error);
        }
        Ok(report)
    })();
    // 先清进度再放许可：放了许可后下一次恢复可能已经开始，不能清掉它的进度。
    drop(ending);
    drop(op);
    publish_notice(app, AppNotice::ReferenceGroupsChanged);
    result
}

/// 补登记上次恢复好、却没登记上的图库（登记表写不进去，或登记前进程就结束了）。只按恢复时记下的
/// 身份与位置登记，不读备份。补不上的只记日志，留到下次启动。
pub(crate) fn register_pending<R: tauri::Runtime>(app: &AppHandle<R>, groups: &ReferenceGroups) {
    let result = (|| -> Result<(), CommandError> {
        let pending = pending_restores(groups).map_err(CommandError::from)?;
        if pending.is_empty() {
            return Ok(());
        }
        for batch in pending {
            if let Err(error) = crate::library::register_restored(app, &batch.libraries) {
                crate::run_log::warn("补登记恢复出的图库", error);
            }
        }
        settle(app, groups)
    })();
    if let Err(error) = result {
        crate::run_log::warn("补登记恢复出的图库", error);
    }
}

fn settle<R: tauri::Runtime>(
    app: &AppHandle<R>,
    groups: &ReferenceGroups,
) -> Result<(), CommandError> {
    let registered = crate::library::registered(app)?;
    settle_restores(groups, &|id| registered.iter().any(|l| l.id == id)).map_err(CommandError::from)
}

/// 本机已登记的图库名：恢复出的图库不与它们重名。
pub(super) fn registered_names(app: &AppHandle) -> Result<Vec<String>, CommandError> {
    Ok(crate::library::registered(app)?
        .into_iter()
        .map(|l| l.name)
        .collect())
}
