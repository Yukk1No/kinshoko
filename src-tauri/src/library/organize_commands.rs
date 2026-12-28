//! 编辑、永久删除与文件夹的命令。
//! 命令拒绝在应用壳投影（#869）。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::library::ReferenceGroupsCause;
use kinshoko_core::reference_groups::ReferenceGroups;

/// 预览与整理共用可见性复核（#425）：按需切换可写句柄、等导入收尾，再在锁里复核这些图此刻可见。
/// 成功后的通知要等工作区资源释放，仍在可见性许可里发。
fn with_visible_images<R: Runtime, T>(
    app: &AppHandle<R>,
    library_id: &str,
    image_ids: &[String],
    action: impl FnOnce(&Library) -> Result<T, kinshoko_core::library::Error>,
    on_success: impl FnOnce(&LibraryState),
) -> Result<T, CommandError> {
    let writer = writable(app, library_id)?;
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    state.session.with_visibility(|_| {
        let value = state.session.with_workspace_resources(|w, d, c| {
            w.write_visible_images(d, c, state.safe_mode(), &writer, image_ids, action)
        })?;
        on_success(&state);
        Ok(value)
    })
}

pub(super) fn write_visible<R: Runtime, T>(
    app: &AppHandle<R>,
    library_id: &str,
    image_ids: &[String],
    action: impl FnOnce(&Library) -> Result<T, kinshoko_core::library::Error>,
) -> Result<T, CommandError> {
    with_visible_images(app, library_id, image_ids, action, |state| {
        state.search().invalidate();
        publish(app, AppNotice::LibraryWriteCommitted);
    })
}

/// Recheck every ID in the named library against the workspace before opening
/// the group store. Keep the visibility permit through token validation and use.
fn with_visible_trash<R: Runtime, T>(
    app: &AppHandle<R>,
    library_id: &str,
    ids: &[String],
    action: impl FnOnce(&Library, &ReferenceGroups) -> Result<T, kinshoko_core::library::Error>,
) -> Result<T, CommandError> {
    let writer = writable(app, library_id)?;
    let state = app.state::<LibraryState>();
    state.session.with_visibility(|_| {
        state
            .session
            .with_workspace_resources(|w, d, c| {
                w.write_visible_images(d, c, state.safe_mode(), &writer, ids, |library| {
                    crate::desktop::with_groups(app, |groups| action(library, groups)).transpose()
                })
            })?
            .ok_or_else(groups_not_ready)
    })
}

/// 一次批量整理若干张图，返回重新计算后的详情。
#[tauri::command]
pub(super) async fn edit<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    ids: Vec<String>,
    edits: Vec<ImageEdit>,
) -> Result<Vec<ImageDetail>, CommandError> {
    blocking::command(move || {
        write_visible(&app, &library_id, &ids, |library| {
            library.edit(&ids, &edits)
        })
    })
    .await
}

/// 永久删除的预览（#67）：回收站里这些图会影响哪些参考组，以及执行时要交回的令牌。
/// 参考组读不懂时报错，不当作没用到。
#[tauri::command]
pub(super) async fn preview_permanent_delete<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    ids: Vec<String>,
) -> Result<PermanentDeletePreview, CommandError> {
    blocking::command(move || {
        let preview = |library: &Library| {
            crate::desktop::with_groups(&app, |groups| {
                library.preview_permanent_delete(&ids, groups)
            })
            .ok_or_else(|| {
                kinshoko_core::library::Error::reference_groups(ReferenceGroupsCause::NotReady)
            })?
        };
        with_visible_images(&app, &library_id, &ids, preview, |_| {})
    })
    .await
}

/// 清空回收站的预览（#114）：这个图库回收站里看得见的全部图、受影响的参考组与令牌；
/// 确认后走 `permanent_delete`。
#[tauri::command]
pub(super) async fn preview_empty_trash<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
) -> Result<PermanentDeletePreview, CommandError> {
    blocking::command(move || {
        let library = writable(&app, &library_id)?;
        let state = app.state::<LibraryState>();
        state.session.with_visibility(|_| {
            state
                .session
                .with_workspace_resources(|w, d, c| {
                    crate::desktop::with_groups(&app, |groups| {
                        w.preview_empty_trash(d, c, state.safe_mode(), &library, groups)
                    })
                    .transpose()
                })?
                .ok_or_else(groups_not_ready)
        })
    })
    .await
}

/// Preview the requested online libraries under a single visibility permit.
#[tauri::command]
pub(super) async fn preview_empty_trash_batch<R: Runtime>(
    app: AppHandle<R>,
    library_ids: Vec<String>,
) -> Result<Vec<LibraryDeletePreview<CommandError>>, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        state.session.with_visibility(|_| {
            let previews = state
                .session
                .with_workspace_resources(|w, d, c| {
                    crate::desktop::with_groups(&app, |groups| {
                        w.preview_all_trash(d, c, state.safe_mode(), groups)
                    })
                    .transpose()
                })?
                .ok_or_else(groups_not_ready)?;
            Ok(previews
                .into_iter()
                .filter(|(id, _)| library_ids.contains(id))
                .map(|(library_id, preview)| LibraryDeletePreview {
                    library_id,
                    preview: Some(preview),
                    error: None,
                })
                .collect())
        })
    })
    .await
}

/// 按预览的令牌永久删除回收站里的图。预览之后回收站、参考组或安全模式变了时被拒绝，
/// 界面重新预览。整个执行在参考组的锁里，期间参考组不会被改。
#[tauri::command]
pub(super) async fn permanent_delete<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    ids: Vec<String>,
    token: String,
) -> Result<(), CommandError> {
    blocking::command(move || {
        with_visible_trash(&app, &library_id, &ids, |library, groups| {
            library.permanent_delete(&ids, &token, groups)
        })?;
        publish(&app, AppNotice::ReferenceGroupsChanged);
        publish(&app, AppNotice::LibraryWriteCommitted);
        Ok(())
    })
    .await
}

/// 跨图库的永久删除预览（#112）：按图库分组，逐组按需切换可写句柄再预览；某个图库核对不了
/// （断连等）时只在它那一组带上原因，其他组照常返回。
#[tauri::command]
pub(super) async fn preview_permanent_delete_batch<R: Runtime>(
    app: AppHandle<R>,
    targets: Vec<LibraryTarget>,
) -> Result<Vec<LibraryDeletePreview<CommandError>>, CommandError> {
    blocking::command(move || {
        let previews = each_library(
            group_by_library(&targets),
            |batch| -> Result<_, CommandError> {
                with_visible_trash(
                    &app,
                    &batch.library_id,
                    &batch.image_ids,
                    |library, groups| library.preview_permanent_delete(&batch.image_ids, groups),
                )
            },
        );
        Ok(previews
            .into_iter()
            .map(|(batch, result)| match result {
                Ok(preview) => LibraryDeletePreview {
                    library_id: batch.library_id,
                    preview: Some(preview),
                    error: None,
                },
                Err(error) => LibraryDeletePreview {
                    library_id: batch.library_id,
                    preview: None,
                    error: Some(error),
                },
            })
            .collect())
    })
    .await
}

/// 按各图库的预览令牌逐组永久删除（#112）：每组按需切换可写句柄（等导入收尾），一组失败不影响
/// 其他组；返回没有完成的图库与原因，全部完成时为空。
#[tauri::command]
pub(super) async fn permanent_delete_batch<R: Runtime>(
    app: AppHandle<R>,
    groups: Vec<LibraryDeleteToken>,
) -> Result<Vec<LibraryBatchFailure<CommandError>>, CommandError> {
    blocking::command(move || {
        let results = each_library(groups, |group| -> Result<_, CommandError> {
            with_visible_trash(
                &app,
                &group.library_id,
                &group.image_ids,
                |library, usage| library.permanent_delete(&group.image_ids, &group.token, usage),
            )
        });
        if results.iter().any(|(_, result)| result.is_ok()) {
            publish(&app, AppNotice::ReferenceGroupsChanged);
            publish(&app, AppNotice::LibraryWriteCommitted);
        }
        Ok(results
            .into_iter()
            .filter_map(|(group, result)| {
                result.err().map(|error| LibraryBatchFailure {
                    library_id: group.library_id,
                    error,
                })
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub(super) async fn create_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    name: String,
    parent: Option<String>,
) -> Result<String, CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.create_folder(&name, parent.as_deref())
    })
    .await
}

#[tauri::command]
pub(super) async fn rename_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    name: String,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.rename_folder(&folder_id, &name)
    })
    .await
}

/// 删除文件夹及其子文件夹（#114）：图片不删，没有其他文件夹的回到未归类。
/// 返回删掉的内容，界面留着它给“撤销”用（[`restore_folder`]）。
#[tauri::command]
pub(super) async fn delete_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
) -> Result<kinshoko_core::library::DeletedFolders, CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.delete_folder(&folder_id)
    })
    .await
}

/// 撤销删除文件夹（#478）：把 [`delete_folder`] 返回的内容原样放回。
#[tauri::command]
pub(super) async fn restore_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    deleted: kinshoko_core::library::DeletedFolders,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.restore_folder(deleted)
    })
    .await
}

#[tauri::command]
pub(super) async fn move_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    parent: Option<String>,
    position: u32,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.move_folder(&folder_id, parent.as_deref(), position)
    })
    .await
}

#[cfg(test)]
mod tests;
