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
    action(library)
}

/// 截图收藏固定一次目标（#149）：显式目标只核对，缺省按截图收藏的记忆与登记顺序解析。
/// 与 [`with_fixed_library`] 同样在切换锁下短取登记表，交回按身份核对过的独立句柄。
pub fn fixed_capture_destination<R: Runtime>(
    app: &AppHandle<R>,
    explicit: Option<&SaveDestination>,
) -> Result<kinshoko_core::FixedCaptureDestination, CommandError> {
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    let fixed = with_libraries(&state, |device| device.capture_destination(explicit))?;
    state.configure_library(&fixed.library);
    Ok(fixed)
}

/// 按此刻的安全视角读这个资料库（#149 收藏回执的投影）：在切换锁下按登记身份取句柄并配置视角。
pub fn viewing_library<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
) -> Result<Arc<Library>, CommandError> {
    fixed_library(
        app,
        &SaveDestination {
            library_id: library_id.to_owned(),
            folder_id: None,
        },
    )
}

/// 收藏的内容已提交：发布它带来的定义并通知界面。定义发布失败时内容仍在，由调用方作为警告公开。
pub fn publish_collected<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
) -> Result<(), CommandError> {
    publish_saved(app, library)
}

/// 显式收藏成功后记下截图收藏的目标（#149）；按登记身份复核，库刚被取消登记时不记。
/// 返回写后的全部记忆。
pub fn remember_capture_destination<R: Runtime>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
) -> Result<kinshoko_core::SaveMemory, CommandError> {
    let state = app.state::<LibraryState>();
    with_libraries(&state, |device| {
        device.remember_capture_destination(destination)?;
        Ok(device.save_memory())
    })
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
