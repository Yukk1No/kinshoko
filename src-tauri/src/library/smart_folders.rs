//! Command adapters for smart-folder configuration.

use super::*;
use kinshoko_core::library::{
    DeletedSmartFolder, EagleSmartFolderReport, SmartFolder, SmartFolderEdit, SmartFolderScope,
};
use kinshoko_core::tag_catalog::CatalogInspection;
use kinshoko_core::workspace::{CommonTag, SmartFolderCount, WorkspaceScope};

#[tauri::command]
pub(super) async fn smart_folders<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
) -> Result<Vec<SmartFolder>, CommandError> {
    verbs::browse(app, library_id, |library| library.smart_folders()).await
}

#[tauri::command]
pub(super) async fn convert_eagle_smart_folders<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    enabled: bool,
) -> Result<Vec<EagleSmartFolderReport>, CommandError> {
    if !enabled {
        return Ok(Vec::new());
    }
    verbs::organize(app, library_id, move |library| {
        library.convert_eagle_smart_folders(enabled)
    })
    .await
}

#[tauri::command]
pub(super) async fn smart_folder_counts<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    safe_mode: bool,
) -> Result<Vec<SmartFolderCount>, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Confirmed,
        move |workspace, device, catalog| {
            workspace.smart_folder_counts(device, catalog, &library_id, safe_mode)
        },
    )
    .await
}

/// `scope` 里常见的标签，各带点选后能找到的张数与几张图；新建智能文件夹还没有条件时用。
#[tauri::command]
pub(super) async fn smart_folder_common_tags<R: Runtime>(
    app: AppHandle<R>,
    scope: WorkspaceScope,
    lang: String,
    limit: u32,
    exact: bool,
    safe_mode: bool,
) -> Result<Vec<CommonTag>, CommandError> {
    let search = app.state::<LibraryState>().search().clone();
    verbs::lens(app, safe_mode, Hold::Stable, move |w, d, c| {
        w.common_tags(
            d,
            c,
            &scope,
            &lang,
            limit.min(24) as usize,
            exact,
            safe_mode,
            search.builtin_approx(),
        )
    })
    .await
}

#[tauri::command]
pub(super) async fn create_smart_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    edit: SmartFolderEdit,
) -> Result<String, CommandError> {
    organize_query(app, library_id, move |library, catalog| {
        library.create_smart_folder(edit, catalog)
    })
    .await
}

#[tauri::command]
pub(super) async fn rename_smart_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    name: String,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.rename_smart_folder(&folder_id, &name)
    })
    .await
}

/// 一次保存名称、位置、范围与条件，四样要么都存、要么都不动。
#[tauri::command]
pub(super) async fn edit_smart_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    expected_token: String,
    edit: SmartFolderEdit,
) -> Result<(), CommandError> {
    organize_query(app, library_id, move |library, catalog| {
        library.edit_smart_folder(&folder_id, expected_token, edit, catalog)
    })
    .await
}

#[tauri::command]
pub(super) async fn move_smart_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    parent: Option<String>,
    containing_folder_id: Option<String>,
    position: u32,
    expected_token: String,
) -> Result<String, CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.move_smart_folder(
            &folder_id,
            parent.as_deref(),
            containing_folder_id.as_deref(),
            position,
            expected_token,
        )
    })
    .await
}

#[tauri::command]
pub(super) async fn delete_smart_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
) -> Result<DeletedSmartFolder, CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.delete_smart_folder(&folder_id)
    })
    .await
}

#[tauri::command]
pub(super) async fn restore_smart_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    deleted: DeletedSmartFolder,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.restore_smart_folder(deleted)
    })
    .await
}

async fn organize_query<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    library_id: String,
    action: impl FnOnce(&Library, CatalogInspection) -> Result<T, kinshoko_core::library::Error>
    + Send
    + 'static,
) -> Result<T, CommandError> {
    let catalog_app = app.clone();
    verbs::organize(app, library_id, move |library| {
        catalog_app
            .state::<LibraryState>()
            .session
            .with_catalog(|catalog| {
                let snapshot = catalog.synchronize(library)?;
                Ok(action(library, snapshot)?)
            })
    })
    .await
}

#[tauri::command]
pub(super) async fn set_smart_folder_scope<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    expected_token: String,
    scope: SmartFolderScope,
) -> Result<String, CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.set_smart_folder_scope(&folder_id, expected_token, scope)
    })
    .await
}
