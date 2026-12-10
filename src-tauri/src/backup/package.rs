//! 备份文件（备份包，ADR 0018–0021）的命令：存为一个文件、打开文件预览、按勾选恢复。
//! 都不读也不改自动备份计划；与备份、恢复共用一张操作许可，同一时间只做一件。
//! 偏好设置只取出成偏好设置包，由界面交给原有的偏好设置恢复流程（替换确认、回退日志不变）。

use super::operation::OperationKind;
use super::*;
use kinshoko_core::backup::{
    BackupPackage, BackupPackageView, ExtractedSettings, NameRequest, OpenedPackage, PackageExport,
    PackageExportReport, PackageProgress, PlannedName, RestoreSelection, compute_scope_without,
    restored_copies,
};
use kinshoko_core::package::{
    FAT32_MAX_FILE, PACKAGE_EXTENSION, PackageKind, PackageReader, VolumeLimits,
};
use std::collections::BTreeSet;
use std::sync::atomic::Ordering;
use tauri_plugin_dialog::DialogExt;

/// 偏好设置包取出到数据根下的这个文件夹，按包身份命名。
const SETTINGS_DIR: &str = "backup-file-settings";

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

/// 目标卷的剩余空间与单文件上限（FAT 系列为 4 GiB − 1）。
fn volume_limits(dir: &Path) -> VolumeLimits {
    #[cfg(windows)]
    {
        let fat = crate::desktop::win32::volume_file_system(dir)
            .is_some_and(|fs| fs.eq_ignore_ascii_case("FAT32") || fs.eq_ignore_ascii_case("FAT"));
        VolumeLimits {
            free_bytes: crate::desktop::win32::available_disk_bytes(dir),
            max_file_size: fat.then_some(FAT32_MAX_FILE),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (dir, FAT32_MAX_FILE);
        VolumeLimits::default()
    }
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
        let dir = path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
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
                volume: volume_limits(dir),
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
        let registry = crate::library::registered(&app)?;
        let copies = restored_copies(&registry, &groups(&app)?, package.snapshot_id());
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

/// 取出备份文件里的偏好设置包（核对过大小与哈希），交给偏好设置的恢复流程；“重试设置”也走这里，
/// 不再搬运图库。
#[tauri::command]
pub async fn backup_file_settings(
    app: AppHandle,
    path: PathBuf,
    package_id: String,
) -> Result<ExtractedSettings, CommandError> {
    command(move || {
        let package = open_same(&path, &package_id)?;
        let bytes = package
            .settings()
            .map_err(CommandError::from)?
            .ok_or_else(|| {
                CommandError::from(kinshoko_core::backup::BackupError::Package(
                    kinshoko_core::package::PackageError::Damaged("settings".into()),
                ))
            })?;
        let dir = crate::library::data_dir(&app).join(SETTINGS_DIR);
        std::fs::create_dir_all(&dir).map_err(CommandError::system)?;
        let file = dir.join(format!(
            "{}.kinshoko-settings",
            package_id
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
                .collect::<String>()
        ));
        std::fs::write(&file, &bytes).map_err(CommandError::system)?;
        let preview =
            kinshoko_core::application_settings_backup::ApplicationSettingsBackup::inspect(&file)?;
        Ok(ExtractedSettings {
            path: file,
            fingerprint: preview.fingerprint,
        })
    })
    .await
}
