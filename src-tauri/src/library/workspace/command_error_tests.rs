use std::panic::Location;
use std::path::Path;

use kinshoko_core::library::{Error, LibraryInfo};
use kinshoko_core::session::WorkspaceLensError;
use kinshoko_core::tag_catalog::{CatalogError, TagCatalog};
use kinshoko_core::workspace::Workspace;
use kinshoko_core::{DeviceLibraries, DeviceLibraryError, DeviceRegistry};
use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeResponse, InvokeResponseBody};
use tauri::test::{
    INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindow, WebviewWindowBuilder};

use super::*;
use crate::command_error::CommandError;

fn fixtures() -> Value {
    serde_json::from_str(include_str!(
        "../../../../crates/kinshoko-core/tests/fixtures/command-errors.json"
    ))
    .unwrap()
}

fn app(device: &Path) -> App<MockRuntime> {
    mock_builder()
        .manage(LibraryState::new(
            device.to_owned(),
            SafeMode::new(true, SafeModeScope::default()),
        ))
        .invoke_handler(tauri::generate_handler![workspace_status])
        .build(mock_context(noop_assets()))
        .unwrap()
}

fn status(
    webview: &WebviewWindow<MockRuntime>,
    safe_mode: bool,
) -> Result<InvokeResponseBody, Value> {
    get_ipc_response(
        webview,
        InvokeRequest {
            cmd: "workspace_status".into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: json!({ "safeMode": safe_mode }).into(),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        },
    )
}

#[test]
fn workspace_status_projects_lens_and_library_errors() {
    let fixtures = fixtures();
    let dir = tempfile::tempdir().unwrap();
    let device = dir.path().join("device");
    let mut unavailable = fixtures["libraryUnavailable"].clone();
    let root = dir.path().join(unavailable["root"].as_str().unwrap());
    let mut registry = DeviceRegistry::open(&device).unwrap();
    registry
        .add(&LibraryInfo {
            id: "offline".into(),
            name: "Offline".into(),
            root: root.clone(),
        })
        .unwrap();
    assert!(matches!(
        DeviceLibraries::read_registered(&registry.libraries()[0]),
        Err(DeviceLibraryError::Unavailable { root: actual, reason: Error::NotALibrary(path) })
          if actual == root && path == root
    ));
    unavailable["root"] = json!(root);
    unavailable["reason"]["path"] = json!(root);

    let app = app(&device);
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let state = app.state::<LibraryState>();
    let typed = state
        .session
        .with_lens_at(false, Hold::Stable, Location::caller(), |_, _, _| Ok(()));
    assert!(matches!(typed, Err(WorkspaceLensError::LensStale(_))));
    assert_eq!(
        status(&webview, false).unwrap_err(),
        fixtures["lensChanged"]
    );
    let reply: Value = status(&webview, true).unwrap().deserialize().unwrap();
    assert_eq!(reply["libraries"][0]["unavailable"], unavailable);
}

fn change_revision(
    name: &str,
    workspace: &mut Workspace,
    device: &mut DeviceLibraries,
    catalog: &mut TagCatalog,
) -> Result<WorkspaceStatus, CatalogError> {
    let status = workspace.status(device, catalog, true)?;
    catalog.create_group(name, None)?;
    Ok(status)
}

#[test]
fn stable_lens_rejects_a_changed_revision_with_the_same_error_code_and_log_text() {
    let dir = tempfile::tempdir().unwrap();
    let app = app(dir.path());
    let state = app.state::<LibraryState>();
    let failure = state
        .session
        .with_lens_at(true, Hold::Stable, Location::caller(), |w, d, c| {
            change_revision("Core", w, d, c)
        })
        .unwrap_err();
    assert!(matches!(failure, WorkspaceLensError::CursorExpired));
    let legacy = kinshoko_core::CommandError::from(failure);

    // A write inside the test action makes the revision change deterministic. The actual
    // status command is read-only. This drives the same Stable verb and Tauri rejection.
    let result: Result<_, CommandError> = tauri::async_runtime::block_on(verbs::lens(
        app.handle().clone(),
        true,
        Hold::Stable,
        |w, d, c| change_revision("Tauri", w, d, c),
    ));
    let failure = result.unwrap_err();
    assert_eq!(failure.to_string(), legacy.to_string());
    let InvokeResponse::Err(error) = InvokeResponse::from(Err::<WorkspaceStatus, _>(failure))
    else {
        panic!("expired cursor must reject");
    };
    assert_eq!(error.0, fixtures()["cursorExpired"]);
}
