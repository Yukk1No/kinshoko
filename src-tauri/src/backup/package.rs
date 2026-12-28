//! 备份文件（备份包，ADR 0018–0021）的命令：存为一个文件、打开文件预览、按勾选恢复。
//! 都不读也不改自动备份计划；导出与恢复共用操作许可，打开预览只在补登记时占位。
//! 偏好设置那一段由偏好设置的预览与恢复命令按字节读（[`settings_section`]），替换确认、回退日志不变，
//! 不另存文件。

use super::operation::{Busy, OperationKind, OperationSlot};
use super::*;
use kinshoko_core::backup::{
    BackupError, BackupPackage, BackupPackageView, NameRequest, OpenedPackage, PackageExport,
    PackageExportReport, PackageProgress, PlannedName, RestoreSelection, compute_scope_without,
    restored_copies,
};
use kinshoko_core::package::{PACKAGE_EXTENSION, PackageError, PackageKind, PackageReader};
use std::collections::BTreeSet;
use std::sync::atomic::Ordering;
use tauri_plugin_dialog::DialogExt;

/// 选备份文件：`save` 时是“存为”，`file_name` 是建议的文件名（界面按语言给出）。
#[tauri::command]
pub async fn pick_backup_file(
    app: AppHandle,
    save: bool,
    file_name: Option<String>,
) -> Result<Option<PathBuf>, CommandError> {
    command(move || {
        let picker = app
            .dialog()
            .file()
            .add_filter(text(Text::FilterBackupFile), &[PACKAGE_EXTENSION]);
        Ok(if save {
            picker
                .set_file_name(format!(
                    "{}.{PACKAGE_EXTENSION}",
                    file_name.as_deref().unwrap_or("Kinshoko")
                ))
                .blocking_save_file()
        } else {
            picker.blocking_pick_file()
        }
        .and_then(|file| file.into_path().ok()))
    })
    .await
}

/// 进度清空并推送；正常结束、出错与 panic 展开都走这里。
struct ExportEnding<'a>(&'a AppHandle);

impl Drop for ExportEnding<'_> {
    fn drop(&mut self) {
        *lock(&self.0.state::<BackupState>().export) = None;
        publish(self.0);
    }
}

/// 把 `libraries`（`None` 为全部图库）连同关联参考组与偏好设置存成备份文件 `path`。进度经
/// `backup-status` 推送，[`cancel_backup_file_export`] 可取消；失败或取消时不留下文件。
#[tauri::command]
pub async fn export_backup_file(
    app: AppHandle,
    path: PathBuf,
    libraries: Option<Vec<String>>,
) -> Result<PackageExportReport, CommandError> {
    let state = app.state::<BackupState>();
    let op = state
        .slot
        .try_begin(OperationKind::Export)
        .map_err(|busy| backup_or_restore_running(busy.0))?;
    state.cancel_export.store(false, Ordering::SeqCst);
    *lock(&state.export) = Some(PackageProgress {
        done_bytes: 0,
        total_bytes: 0,
    });
    command(move || {
        let _op = op;
        let _ending = ExportEnding(&app);
        publish(&app);
        let registry = crate::library::registered(&app)?;
        let groups = groups(&app)?;
        // 按名单存时，名单外打不开的图库不因参考组关联被补选回来（否则整份备份读不到它而失败）。
        let unusable: BTreeSet<String> = match &libraries {
            None => BTreeSet::new(),
            Some(ids) => kinshoko_core::DeviceLibraries::inspect_registrations(&registry)
                .into_iter()
                .filter(|r| r.unavailable.is_some() && !ids.contains(&r.library.id))
                .map(|r| r.library.id)
                .collect(),
        };
        let selection = match libraries {
            None => ScopeSelection::All,
            Some(ids) => ScopeSelection::Libraries {
                ids,
                include_linked: true,
            },
        };
        let scope = compute_scope_without(
            &registry,
            &groups.list().map_err(CommandError::from)?,
            &selection,
            &unusable,
        );
        let catalog = crate::library::content_definitions(&app)?;
        let settings = crate::library::settings_package_bytes(&app)?;
        let state = app.state::<BackupState>();
        let mut last = std::time::Instant::now();
        kinshoko_core::backup::export_backup_package(
            &PackageExport {
                scope: &scope,
                sources: &BackupSources {
                    libraries: &registry,
                    groups: &groups,
                },
                catalog: Some(&catalog),
                settings: Some(&settings),
                at: now(),
                volume: crate::package::volume_limits(&path),
            },
            &path,
            &|| state.cancel_export.load(Ordering::SeqCst),
            &mut |progress| {
                *lock(&state.export) = Some(progress.into());
                if last.elapsed() > Duration::from_millis(250) {
                    last = std::time::Instant::now();
                    publish(&app);
                }
            },
        )
        .map_err(CommandError::from)
    })
    .await
}

/// 取消正在进行的备份文件导出；没有在导出时什么也不做。
#[tauri::command]
pub async fn cancel_backup_file_export(app: AppHandle) -> Result<(), CommandError> {
    app.state::<BackupState>()
        .cancel_export
        .store(true, Ordering::SeqCst);
    Ok(())
}

/// 打开 Kinshoko 文件（拖入、导入、欢迎页与设置页都经这里）：按根清单的包类型分派，不看扩展名。
/// 分享包交给导入确认；其余按备份文件读，给恢复对话框看包里的图库、参考组与依赖，本机已有的副本，
/// 偏好设置默认勾不勾。不是 Kinshoko 文件、格式太新或损坏时照备份文件的错误报告。
#[tauri::command]
pub async fn open_package(app: AppHandle, path: PathBuf) -> Result<OpenedPackage, CommandError> {
    command(move || {
        let kind = PackageReader::open(&path).and_then(|reader| reader.kind());
        if matches!(kind, Ok(PackageKind::Library)) {
            return Ok(OpenedPackage::Library { path });
        }
        let package = BackupPackage::open(&path).map_err(CommandError::from)?;
        // 恢复好、还没登记上的先再登记一次；仍登记不上的也算已有副本，免得又整份恢复一次。
        refresh_waiting(&app.state::<BackupState>().slot, || register_waiting(&app))?;
        let registry = crate::library::registered(&app)?;
        let mut copies = restored_copies(&registry, &groups(&app)?, package.snapshot_id());
        let waiting = lock(&app.state::<BackupState>().unregistered).clone();
        copies.include_waiting(waiting, package.snapshot_id());
        // 没有登记图库不等于新装：取消登记后偏好仍在，只按偏好本身判断。
        let settings_default = !crate::library::has_custom_preferences(&app)?;
        let view = BackupPackageView {
            path,
            preview: package.preview(),
            copies,
            settings_default,
        };
        Ok(OpenedPackage::Backup {
            view: Box::new(view),
        })
    })
    .await
}

/// 打开备份文件前补一次登记（`register`）。预览只读，备份或导出进行中照样能打开；正在恢复时跳过，
/// 恢复全程占着日志的锁，补登记会一直等到它结束。
fn refresh_waiting(
    slot: &OperationSlot,
    register: impl FnOnce() -> Result<(), CommandError>,
) -> Result<(), CommandError> {
    match slot.try_register() {
        Ok(_permit) => register(),
        Err(Busy(OperationKind::Restore)) => Ok(()),
        Err(Busy(kind)) => Err(backup_or_restore_running(kind)),
    }
}

/// 打开备份文件 `path`，并确认它还是预览时那一份（`package_id`）。
fn open_same(path: &Path, package_id: &str) -> Result<BackupPackage, CommandError> {
    let package = BackupPackage::open(path).map_err(CommandError::from)?;
    if package.preview().package_id != package_id {
        return Err(CommandError::new(
            ErrorKind::SettingsBackupChanged,
            "备份文件已变化，请重新打开",
        ));
    }
    Ok(package)
}

/// 恢复出的图库将叫什么（`libraries` 按恢复顺序）：对话框的预览与真正恢复用同一套规则，默认名
/// 避开本机已登记的图库、`into` 里已有的文件夹与这次的其他图库；画师改的名字重名时标为 `taken`。
#[tauri::command]
pub async fn plan_restore_names(
    app: AppHandle,
    into: Option<PathBuf>,
    libraries: Vec<NameRequest>,
) -> Result<Vec<PlannedName>, CommandError> {
    command(move || {
        Ok(kinshoko_core::backup::plan_restore_names(
            kinshoko_core::interface_lang::current(),
            into.as_deref(),
            &super::registered_names(&app)?,
            &libraries,
        ))
    })
    .await
}

/// 把备份文件里勾选的图库与参考组恢复成独立副本：图库放在 `into` 下，登记到本设备但不切换。
/// 不改自动备份计划，不覆盖现有的图库与参考组；名字按 [`plan_restore_names`]，画师改的名字重名时不做。
#[tauri::command]
pub async fn restore_backup_file(
    app: AppHandle,
    path: PathBuf,
    package_id: String,
    selection: RestoreSelection,
    into: PathBuf,
) -> Result<RestoreReport, CommandError> {
    command(move || {
        restore(
            &app,
            |_| {
                let package = open_same(&path, &package_id)?;
                let snapshot = package.snapshot_id().to_string();
                Ok((BackupSource::Package(Box::new(package)), snapshot))
            },
            &into,
            Some(&selection),
        )
    })
    .await
}

/// 备份文件 `path`（还要是预览时那一份 `package_id`）里的偏好设置包字节，大小与哈希已与根清单核对；
/// 偏好设置的预览与恢复读它，“重试设置”也一样，不再搬运图库。包里没有偏好设置时按损坏报告。
pub fn settings_section(path: &Path, package_id: &str) -> Result<Vec<u8>, CommandError> {
    open_same(path, package_id)?
        .settings()
        .map_err(CommandError::from)?
        .ok_or_else(|| {
            CommandError::from(BackupError::Package(PackageError::Damaged(
                "settings".into(),
            )))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_backup_file_opens_while_another_operation_runs() {
        for (running, registers) in [
            (None, true),
            (Some(OperationKind::Backup), true),
            (Some(OperationKind::Export), true),
            (Some(OperationKind::Restore), false),
        ] {
            let slot = Arc::new(OperationSlot::default());
            let _op = running.map(|kind| slot.try_begin(kind).unwrap());
            let mut registered = false;
            let opened = refresh_waiting(&slot, || {
                registered = true;
                Ok(())
            });
            assert!(opened.is_ok(), "{running:?}");
            assert_eq!(registered, registers, "{running:?}");
        }
    }

    #[test]
    fn registration_stays_exclusive_after_backup_or_export_finishes() {
        for kind in [OperationKind::Backup, OperationKind::Export] {
            let slot = Arc::new(OperationSlot::default());
            let op = slot.try_begin(kind).unwrap();
            refresh_waiting(&slot, || {
                drop(op);
                assert!(slot.try_begin(OperationKind::Restore).is_err());
                assert!(slot.try_begin(OperationKind::Install).is_err());
                Ok(())
            })
            .unwrap();
            drop(slot.try_begin(OperationKind::Restore).unwrap());
        }
    }

    #[test]
    fn preview_does_not_register_during_install_or_reserved_exit() {
        let slot = Arc::new(OperationSlot::default());
        let install = slot.try_begin(OperationKind::Install).unwrap();
        let error = refresh_waiting(&slot, || panic!("install owns the slot")).unwrap_err();
        assert_eq!(error.kind(), &ErrorKind::UpdateInstalling);
        drop(install);
        let _exit = slot.request_exit().unwrap();
        let error = refresh_waiting(&slot, || panic!("exit reserved the slot")).unwrap_err();
        assert_eq!(error.kind(), &ErrorKind::BackupOrRestoreRunning);
    }
}
