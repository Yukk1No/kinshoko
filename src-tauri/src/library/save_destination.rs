//! Save actions resolve one identity-checked provider under a short registry lock.
//! The returned Arc stays with the work; browsing never selects its destination.

use super::*;
use kinshoko_core::CommandError;
use kinshoko_core::{ImportTaskSnapshot, library::SaveDestination};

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

/// A fixed owner is retained through content writes and optional definition publication.
fn save<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    publish_definitions: bool,
    f: impl FnOnce(&Library) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    let library = fixed_library(app, destination)?;
    let bound = library
        .for_destination(destination)
        .map_err(CommandError::from)?;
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
    publication
}

fn publish_definitions<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
) -> Result<(), CommandError> {
    let state = app.state::<LibraryState>();
    let validated = library
        .validate_destination(&SaveDestination {
            library_id: library.info().id.clone(),
            folder_id: None,
        })
        .map_err(|error| {
            CommandError::caused_by(
                error,
                |cause| ErrorKind::ProcessedDefinitionsNotSaved { cause },
                |error| format!("内容处理结果已保留，资料库标签定义未更新：{error}。可在统一标签目录重试保存定义。"),
            )
        });
    validated.and_then(|()| {
        state
            .session
            .with_catalog(|catalog| catalog.publish_library_definitions(library))
        .map_err(|error| {
            CommandError::caused_by(
                error,
                |cause| ErrorKind::SavedDefinitionsNotSaved { cause },
                |error| {
                    format!(
                        "内容已保存，资料库标签定义未更新：{error}。可在统一标签目录重试保存定义。"
                    )
                },
            )
        })
    })
}
fn complete<R: Runtime>(app: &AppHandle<R>, owner: &str, id: &str, warning: Option<CommandError>) {
    let state = app.state::<LibraryState>();
    match with_libraries(&state, |device| {
        device.complete_import_publication(owner, id, warning)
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
                    let warning = publish_definitions(&worker, &library).err();
                    complete(&worker, &library.info().id, &task_id, warning);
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
            Some(CommandError::caused_by(
                error,
                |cause| ErrorKind::ImportPublicationNotStarted { cause },
                |error| {
                    format!(
                        "导入任务已启动，标签定义发布未启动：{error}。内容处理完毕后，可在统一标签目录重试保存定义。"
                    )
                },
            )),
        );
    }
    Ok(id)
}

#[tauri::command]
pub(super) async fn import_tasks<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<ImportTaskSnapshot>, CommandError> {
    blocking(move || import_preview::receipts(&app)).await
}
#[tauri::command]
pub(super) async fn dismiss_import<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    task_id: String,
) -> Result<(), CommandError> {
    blocking(move || {
        let state = app.state::<LibraryState>();
        state.session.with_visibility(|permit| {
            permit.revoke_import_preview();
            state
                .session
                .with_libraries(|device| device.dismiss_import(&library_id, &task_id))
                .map_err(CommandError::from)
        })
    })
    .await
}
