use super::*;
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::session::{Grant, VisibilityPermit};
use kinshoko_core::workspace::selection::{DeleteImpact, FrozenDeleteLibrary, FrozenDeleteToken};

fn with_trash<R: Runtime, T>(
    app: &AppHandle<R>,
    grant: Grant,
    library_id: &str,
    ids: &[String],
    action: impl FnOnce(&Library, &ReferenceGroups) -> Result<T, kinshoko_core::library::Error>,
) -> Result<T, CommandError> {
    let writer = writable(app, library_id)?;
    let state = app.state::<LibraryState>();
    VisibilityPermit::commit_grant(&state.session, &grant, WorkspaceLensError::from, |_| {
        state.session.with_workspace_resources(|ws, d, c| {
            ws.write_visible_images(d, c, state.safe_mode(), &writer, ids, |library| {
                crate::desktop::with_groups(app, |groups| action(library, groups)).transpose()
            })
        })
    })?
    .ok_or_else(groups_not_ready)
}

#[tauri::command]
pub(in crate::library) async fn workspace_selection_delete_preview<R: Runtime>(
    app: AppHandle<R>,
    handle: SelectionHandle,
    safe_mode: bool,
    libraries: Option<Vec<String>>,
) -> Result<Vec<FrozenDeleteLibrary>, CommandError> {
    let shell = app.clone();
    with_selection(app, safe_mode, move |session, grant| {
        let batches = session.with_frozen_selection(grant, handle, |v| Ok(v.delete_batches()))?;
        let mut previews = Vec::new();
        // Only sample successful previews. Keep the whole response bounded to one ImageStrip.
        let mut remaining = 5;
        for batch in batches {
            if libraries
                .as_ref()
                .is_some_and(|ids| !ids.contains(&batch.library_id))
            {
                continue;
            }
            let ids = batch.image_ids;
            let result = with_trash(&shell, grant, &batch.library_id, &ids, |library, groups| {
                library.preview_permanent_delete(&ids, groups)
            });
            let mut compact = FrozenDeleteLibrary {
                library_id: batch.library_id,
                count: ids.len(),
                sample_ids: Vec::new(),
                groups: Vec::new(),
                token: None,
                error: None,
            };
            match result {
                Ok(preview) => {
                    compact.sample_ids = preview.image_ids.into_iter().take(remaining).collect();
                    remaining -= compact.sample_ids.len();
                    compact.token = Some(preview.token);
                    compact.groups = preview
                        .groups
                        .into_iter()
                        .map(|g| DeleteImpact {
                            group_id: g.group_id,
                            name: g.name,
                            count: g.image_ids.len(),
                        })
                        .collect();
                }
                Err(e) => {
                    compact.error = Some(kinshoko_core::error_projection::Failure::project(e))
                }
            }
            previews.push(compact);
        }
        session
            .visibility()
            .confirm(&grant)
            .map_err(WorkspaceLensError::from)?;
        Ok(previews)
    })
    .await
}

#[tauri::command]
pub(in crate::library) async fn workspace_selection_delete<R: Runtime>(
    app: AppHandle<R>,
    handle: SelectionHandle,
    safe_mode: bool,
    tokens: Vec<FrozenDeleteToken>,
) -> Result<Vec<LibraryBatchFailure<CommandError>>, CommandError> {
    let shell = app.clone();
    with_selection(app, safe_mode, move |session, grant| {
        let batches = session.with_frozen_selection(grant, handle, |v| Ok(v.delete_batches()))?;
        let mut by_library: std::collections::HashMap<_, _> = batches
            .into_iter()
            .map(|batch| (batch.library_id, batch.image_ids))
            .collect();
        let mut changed = false;
        let mut failures = Vec::new();
        for token in tokens {
            let result = match by_library.remove(&token.library_id) {
                Some(ids) => {
                    with_trash(&shell, grant, &token.library_id, &ids, |library, groups| {
                        library.permanent_delete(&ids, &token.token, groups)
                    })
                }
                None => Err(kinshoko_core::library::Error::DeletePreviewStale.into()),
            };
            match result {
                Ok(()) => changed = true,
                Err(error) => failures.push(LibraryBatchFailure {
                    library_id: token.library_id,
                    error,
                }),
            }
        }
        if changed {
            publish(&shell, AppNotice::ReferenceGroupsChanged);
            publish(&shell, AppNotice::LibraryWriteCommitted);
        }
        Ok(failures)
    })
    .await
}
