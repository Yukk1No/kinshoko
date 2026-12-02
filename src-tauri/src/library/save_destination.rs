//! Save actions resolve one identity-checked provider under a short registry lock.
//! The returned Arc stays with the work; browsing never selects its destination.

use super::*;
use crate::command_error::CommandError;
use kinshoko_core::{DefinitionPublicationError, ImportTaskSnapshot, library::SaveDestination};

pub(super) fn fixed_library<R: Runtime>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
) -> Result<Arc<Library>, CommandError> {
    with_fixed_library(app, destination, Ok)
}

fn with_fixed_library<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    action: impl FnOnce(Arc<Library>) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    let library = with_libraries(&state, |device| device.write(&destination.library_id))?;
    library
        .validate_destination(destination)
        .map_err(CommandError::from)?;
    state.configure_library(&library);
    library.set_safe_mode(saved_safe_mode(app));
    action(library)
}

/// 导入（文件、参考组包）到哪里：没给保存目标时是资料库的根；给了就必须属于这个资料库。
pub fn import_destination(
    library_id: String,
    destination: Option<SaveDestination>,
) -> Result<SaveDestination, CommandError> {
    let destination = destination.unwrap_or(SaveDestination {
        library_id: library_id.clone(),
        folder_id: None,
    });
    if destination.library_id != library_id {
        return Err(CommandError::new(
            ErrorKind::SaveTargetMismatch,
            "保存目标资料库与任务归属不一致",
        ));
    }
    Ok(destination)
}

/// A fixed owner is retained through content writes and optional definition publication.
fn save<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    publish_definitions: bool,
    f: impl FnOnce(&Library) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    let library = fixed_library(app, destination)?;
    let bound = library.for_destination(destination)?;
    let value = f(&bound)?;
    if publish_definitions {
        publish_saved(app, &library)?;
    } else {
        publish(app, AppNotice::LibraryWriteCommitted);
    }
    Ok(value)
}
pub fn with_destination<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    f: impl FnOnce(&Library) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    save(app, destination, false, f)
}
pub fn with_destination_published<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    f: impl FnOnce(&Library) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    save(app, destination, true, f)
}
pub(super) fn publish_saved<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
) -> Result<(), CommandError> {
    let publication = publish_definitions(app, library);
    // The content commit has already landed even if its definitions could not be saved.
    publish(app, AppNotice::LibraryWriteCommitted);
    publication.map_err(|error| {
        let text = error.to_string();
        CommandError::new(error.into(), text)
    })
}

fn publish_definitions<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
) -> Result<(), DefinitionPublicationError> {
    let state = app.state::<LibraryState>();
    library
        .validate_destination(&SaveDestination {
            library_id: library.info().id.clone(),
            folder_id: None,
        })
        .map_err(DefinitionPublicationError::Processed)?;
    // Same catalog lock and logged site as `session.with_catalog`, but the failure keeps its type.
    state
        .session
        .search()
        .with_catalog(|catalog| catalog.publish_library_definitions(library))
        .map_err(DefinitionPublicationError::Saved)
}
fn complete<R: Runtime>(
    app: &AppHandle<R>,
    owner: &str,
    id: &str,
    failure: Option<DefinitionPublicationError>,
) {
    let state = app.state::<LibraryState>();
    match with_libraries(&state, |device| {
        device.complete_import_publication(owner, id, failure)
    }) {
        Ok(true) => publish(app, AppNotice::LibraryWriteCommitted),
        Ok(false) => (),
        Err(error) => crate::run_log::error("无法记录原导入任务的收尾结果", error),
    }
}
pub(super) fn begin<R: Runtime>(
    app: &AppHandle<R>,
    destination: SaveDestination,
    source: ImportSource,
    options: ImportOptions,
) -> Result<String, CommandError> {
    let state = app.state::<LibraryState>();
    let (library, events, id) = with_fixed_library(app, &destination, |library| {
        // Subscribe to the fixed writer before its task starts, under the same transition lock.
        let events = library.events();
        let id = with_libraries(&state, |device| {
            device.start_import_to_with_publication(destination.clone(), source, options)
        })?;
        Ok((library, events, id))
    })?;
    let (worker, task_id) = (app.clone(), id.clone());
    if let Err(error) = std::thread::Builder::new()
        .name("kinshoko-import-owner".into())
        .spawn(move || {
            for event in events {
                if let LibraryEvent::TaskFinished { task_id: id, .. } = event
                    && id == task_id
                {
                    let failure = publish_definitions(&worker, &library).err();
                    complete(&worker, &library.info().id, &task_id, failure);
                    break;
                }
            }
        })
    {
        // Content work has already started. Return its real ID and record the unavailable follow-up.
        complete(
            app,
            &destination.library_id,
            &id,
            Some(DefinitionPublicationError::NotStarted(error)),
        );
    }
    Ok(id)
}

#[tauri::command]
pub(super) async fn import_tasks<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<ImportTaskSnapshot>, CommandError> {
    blocking::command(move || import_preview::receipts(&app)).await
}
#[tauri::command]
pub(super) async fn dismiss_import<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    task_id: String,
) -> Result<(), crate::command_error::CommandError> {
    crate::blocking::command(move || {
        let state = app.state::<LibraryState>();
        state.session.with_visibility(|permit| {
            permit.revoke_import_preview();
            state
                .session
                .with_libraries(|device| device.dismiss_import(&library_id, &task_id))
                .map_err(crate::command_error::CommandError::from)
        })
    })
    .await
}
