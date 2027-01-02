//! 对账结果、导入与 Eagle 资料库定位的命令。

use super::*;
use crate::command_error::CommandError;
use crate::ui_text::{Text, text};

/// 这个资料库这次打开时的对账结果；还没打开时打开它。
#[tauri::command]
pub(super) async fn recovery<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
) -> Result<RecoveryReport, CommandError> {
    verbs::registry(app, move |device| {
        Ok(device.write(&library_id)?.recovery().clone())
    })
    .await
}

#[tauri::command]
pub(super) async fn acknowledge_recovery<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    receipt_id: String,
) -> Result<(), CommandError> {
    verbs::registry(app, move |device| {
        device
            .write(&library_id)?
            .acknowledge_recovery(&receipt_id)
            .map_err(DeviceLibraryError::Library)
    })
    .await
}

/// 开始导入，立即返回任务 id；进度与结果经 `library-event` 推送。`folders` 是重试时原来那次所选的文件夹。
#[tauri::command]
pub(super) async fn start_import<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    source: ImportSource,
    folders: Option<Vec<ImportFolder>>,
    options: Option<ImportOptions>,
    destination: Option<kinshoko_core::library::SaveDestination>,
) -> Result<String, CommandError> {
    let paths = source.paths.len().min(u32::MAX as usize) as u32;
    let destination = import_destination(library_id.clone(), destination)?;
    let worker = app.clone();
    let id = blocking::command(move || {
        save_destination::begin(
            &worker,
            destination,
            source,
            folders.unwrap_or_default(),
            options.unwrap_or_default(),
        )
    })
    .await?;
    crate::run_log::record(LogEvent::ImportStarted {
        library: library_no(&app, &library_id),
        paths,
    });
    Ok(id)
}

/// 来源预检只读取文件夹，所有入口在开始 Eagle 任务前使用同一个选择步骤。
#[tauri::command]
pub(super) async fn import_contains_eagle(source: ImportSource) -> Result<bool, CommandError> {
    blocking::command(move || Ok(source.contains_eagle())).await
}

/// 来源预检：选中的路径里哪些是 Kinshoko 备份，原样返回；它们经恢复还原，不当散图导入。
#[tauri::command]
pub(super) async fn import_backups(source: ImportSource) -> Result<Vec<PathBuf>, CommandError> {
    blocking::command(move || Ok(source.backups())).await
}

#[tauri::command]
pub(super) async fn cancel_import<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    task_id: String,
) -> Result<(), crate::command_error::CommandError> {
    verbs::registry(app, move |libraries| {
        libraries.cancel_import(&library_id, &task_id)
    })
    .await
}

#[tauri::command]
pub(super) async fn undo_import_batch<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    task_id: String,
) -> Result<kinshoko_core::library::ImportUndoResult, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        state.session.with_visibility(|permit| {
            let result = state
                .session
                .with_workspace_resources(|workspace, device, catalog| {
                    crate::desktop::with_groups(&app, |groups| {
                        workspace.undo_import_batch(
                            device,
                            catalog,
                            state.safe_mode().current().on,
                            &library_id,
                            &task_id,
                            groups,
                        )
                    })
                    .transpose()
                })?
                .ok_or_else(groups_not_ready)?;
            if result.undone_count > 0 {
                permit.revoke_import_preview();
                state.search().invalidate();
                publish(&app, AppNotice::LibraryWriteCommitted);
            }
            Ok(result)
        })
    })
    .await
}

#[tauri::command]
pub(super) async fn pick_folder<R: Runtime>(
    window: tauri::Window<R>,
) -> Result<Option<PathBuf>, CommandError> {
    blocking::command(move || {
        Ok(file_dialog(&window)
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok()))
    })
    .await
}

#[tauri::command]
pub(super) async fn pick_files<R: Runtime>(
    window: tauri::Window<R>,
) -> Result<Vec<PathBuf>, CommandError> {
    blocking::command(move || {
        Ok(file_dialog(&window)
            .add_filter(
                text(Text::FilterImages),
                &["jpg", "jpeg", "png", "webp", "gif"],
            )
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .collect())
    })
    .await
}

/// 查找本机 Eagle 资料库；文件读取与磁盘扫描放在阻塞任务里。
#[tauri::command]
pub(super) async fn discover_eagle_libraries() -> Result<Vec<EagleLibraryCandidate>, CommandError> {
    blocking::command(|| Ok(discover_eagle(&EagleDiscoveryOptions::default()))).await
}

/// 画师确认导入报告里疑似搬家的 Eagle 位置；确认后前端再导入这个位置。
#[tauri::command]
pub(super) async fn confirm_eagle_location<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    path: PathBuf,
    choice: kinshoko_core::library::EagleLocationChoice,
) -> Result<(), CommandError> {
    verbs::fixed_library(app, library_id, false, move |_app, library| {
        library.confirm_eagle_location(&path, choice)?;
        Ok(())
    })
    .await
}
