use super::*;
use kinshoko_core::session::Grant;

pub(super) async fn with_selection<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    safe_mode: bool,
    action: impl FnOnce(&WorkspaceSession, Grant) -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    let grant = app
        .state::<LibraryState>()
        .session
        .grant_expecting(safe_mode)
        .map_err(WorkspaceLensError::from)?;
    blocking::command(move || action(&app.state::<LibraryState>().session, grant)).await
}

#[cfg(test)]
mod tests {
    use super::super::workspace::*;
    use super::*;
    use kinshoko_core::workspace::WorkspaceQuery;
    use kinshoko_core::workspace::selection::SelectionSeed;
    use serde_json::json;
    use tauri::test::{mock_builder, mock_context, noop_assets};

    #[test]
    fn released_and_evicted_handles_report_cursor_expired_and_stale_actions_never_send() {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(false),
            ))
            .build(mock_context(noop_assets()))
            .unwrap();
        tauri::async_runtime::block_on(async {
            let app = app.handle();
            let freeze = || {
                workspace_selection_freeze(
                    app.clone(),
                    false,
                    WorkspaceQuery {
                        scope: Default::default(),
                        conditions: Default::default(),
                        cursor: None,
                        limit: 1,
                        known_placeholders: vec![],
                        stack_sets: true,
                        ..Default::default()
                    },
                    SelectionSeed::All,
                )
            };
            let first = freeze().await.unwrap();
            let stale = workspace_selection_action_chunk(
                app.clone(),
                true,
                first.handle,
                None,
                1,
                tauri::ipc::Channel::new(|_| panic!("stale chunk sent")),
                None,
            )
            .await
            .unwrap_err();
            assert_eq!(
                serde_json::to_value(stale).unwrap(),
                json!({"code":"lensChanged"})
            );
            let cold = freeze().await.unwrap();
            workspace_selection_release(app.clone(), false, first.handle)
                .await
                .unwrap();
            for _ in 0..16 {
                freeze().await.unwrap();
            }
            for handle in [first.handle, cold.handle] {
                let error = workspace_selection_summary(app.clone(), false, handle, None, None)
                    .await
                    .unwrap_err();
                assert_eq!(
                    serde_json::to_value(error).unwrap(),
                    json!({"code":"cursorExpired"})
                );
            }
        });
    }
}
