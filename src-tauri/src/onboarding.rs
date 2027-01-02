use std::sync::Mutex;

use kinshoko_core::onboarding::{GuideAction, GuideStore, GuideView};
use tauri::{AppHandle, Manager, Runtime};

use crate::{AppNotice, blocking, command_error::CommandError, publish, sync::command_lock};
pub(crate) use kinshoko_core::onboarding::activity::{Action, CaptureResult};
use kinshoko_core::onboarding::activity::{Activity, GuideActivity, GuideWorkspace};

pub(crate) fn record<R: Runtime>(app: &AppHandle<R>, action: Action<'_>) {
    let Some(activity) = app.try_state::<Mutex<Activity>>() else {
        return;
    };
    let changed = crate::sync::lock(&activity).record(action);
    if changed {
        publish(app, AppNotice::GuideActivityChanged);
    }
}

pub(crate) fn awaits_import<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    app.try_state::<Mutex<Activity>>()
        .is_some_and(|activity| crate::sync::lock(&activity).awaits_import(id))
}

#[tauri::command]
pub fn read_guide_activity<R: Runtime>(app: AppHandle<R>) -> GuideActivity {
    crate::sync::lock(&app.state::<Mutex<Activity>>()).view()
}

#[tauri::command]
pub fn report_guide_workspace<R: Runtime>(app: AppHandle<R>, workspace: GuideWorkspace) {
    record(&app, Action::Workspace(workspace));
}

/// Opens the strip under the main window; one that is already open stays as it is.
#[tauri::command]
pub async fn show_guide(app: AppHandle) -> Result<(), CommandError> {
    #[cfg(windows)]
    crate::shell::guide::open_guide(&app).map_err(CommandError::system)?;
    #[cfg(not(windows))]
    let _ = app;
    Ok(())
}

#[tauri::command]
pub async fn hide_guide(app: AppHandle) -> Result<(), CommandError> {
    #[cfg(windows)]
    crate::shell::guide::close_guide(&app).map_err(CommandError::system)?;
    #[cfg(not(windows))]
    let _ = app;
    Ok(())
}

// Hold one lock across the entire read-modify-replace, including manual reopen.
pub(crate) struct Progress(pub Mutex<GuideStore>);

#[tauri::command]
pub async fn read_guide<R: Runtime>(app: AppHandle<R>) -> Result<GuideView, CommandError> {
    blocking::command(move || {
        let progress = app.state::<Progress>();
        Ok(command_lock(&progress.0)?.read_view()?)
    })
    .await
}

#[tauri::command]
pub async fn update_guide<R: Runtime>(
    app: AppHandle<R>,
    action: GuideAction,
) -> Result<GuideView, CommandError> {
    blocking::command(move || {
        let progress = app.state::<Progress>();
        let view = command_lock(&progress.0)?.apply(action)?;
        publish(&app, AppNotice::GuideProgressChanged);
        Ok(view)
    })
    .await
}

#[cfg(test)]
#[test]
fn upgrade_reads_and_manual_resume_use_blocking_dispatch() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    let dir = tempfile::tempdir().unwrap();
    let app = mock_builder()
        .manage(crate::AppNotices::<tauri::test::MockRuntime>::new(vec![
            crate::window_events::on_notice,
        ]))
        .manage(Progress(Mutex::new(GuideStore::new(dir.path()))))
        .build(mock_context(noop_assets()))
        .unwrap();
    let handle = app.handle();
    tauri::async_runtime::block_on(async {
        let initial = read_guide(handle.clone()).await.unwrap();
        assert!(!initial.should_open);
        let action = GuideAction::Complete {
            step: initial.steps[0].step,
        };
        assert!(
            !update_guide(handle.clone(), action)
                .await
                .unwrap()
                .should_open
        );
        assert!(
            update_guide(handle.clone(), GuideAction::Reopen)
                .await
                .unwrap()
                .should_open
        );
        assert!(read_guide(handle.clone()).await.unwrap().should_open);
        assert!(
            update_guide(handle.clone(), GuideAction::Close)
                .await
                .unwrap()
                .dismissed
        );
        assert!(read_guide(handle.clone()).await.unwrap().dismissed);
    });
    let actions = crate::blocking::blocking_actions_for_test();
    for name in ["::read_guide", "::update_guide"] {
        assert!(actions.iter().any(|action| action.contains(name)));
    }
    assert!(!dir.path().join("settings.json").exists());
}

#[cfg(test)]
#[test]
fn a_new_reader_observes_work_before_the_strip_existed() {
    use kinshoko_core::onboarding::activity::GuideSearch;
    use tauri::test::{mock_builder, mock_context, noop_assets};
    let app = mock_builder()
        .manage(crate::AppNotices::<tauri::test::MockRuntime>::new(vec![
            crate::window_events::on_notice,
        ]))
        .manage(Mutex::new(Activity::default()))
        .build(mock_context(noop_assets()))
        .unwrap();
    let app = app.handle();
    report_guide_workspace(
        app.clone(),
        GuideWorkspace {
            search: GuideSearch::Matched,
            selected: true,
        },
    );
    record(app, Action::MainClosed);
    let activity = read_guide_activity(app.clone());
    assert!(activity.found && activity.picked && activity.closed);
    assert_eq!(activity.workspace, GuideWorkspace::default());
}
