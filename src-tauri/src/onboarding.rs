use std::sync::Mutex;

use kinshoko_core::onboarding::{GuideAction, GuideStore, GuideView};
use tauri::{AppHandle, Manager, Runtime};

use crate::{blocking, command_error::CommandError, sync::command_lock};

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
        Ok(command_lock(&progress.0)?.apply(action)?)
    })
    .await
}

#[cfg(test)]
#[test]
fn upgrade_reads_and_manual_resume_use_blocking_dispatch() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    let dir = tempfile::tempdir().unwrap();
    let app = mock_builder()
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
