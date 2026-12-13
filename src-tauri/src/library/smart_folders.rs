//! Command adapters for smart-folder configuration.

use super::*;
use kinshoko_core::library::{DeletedSmartFolder, EagleSmartFolderReport, SmartFolder};
use kinshoko_core::tag_catalog::CatalogInspection;
use kinshoko_core::workspace::SmartFolderCount;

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

#[tauri::command]
pub(super) async fn create_smart_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    name: String,
    parent: Option<String>,
    containing_folder_id: Option<String>,
    query: SearchInput,
) -> Result<String, CommandError> {
    organize_query(app, library_id, move |library, catalog| {
        library.create_smart_folder(
            &name,
            parent.as_deref(),
            containing_folder_id.as_deref(),
            query,
            catalog,
        )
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

#[tauri::command]
pub(super) async fn update_smart_folder_query<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    query: SearchInput,
) -> Result<(), CommandError> {
    organize_query(app, library_id, move |library, catalog| {
        library.update_smart_folder_query(&folder_id, query, catalog)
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
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.move_smart_folder(
            &folder_id,
            parent.as_deref(),
            containing_folder_id.as_deref(),
            position,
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
