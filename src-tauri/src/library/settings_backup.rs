//! Settings package adapter: live shell, catalog invalidation and OS registrations.
//! 失败在应用壳投影（#873）。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use crate::ui_text::{Text, text};
use kinshoko_core::application_settings_backup::{
    ApplicationSettingsBackup, ApplicationSettingsPreview, ApplicationSettingsRestored,
    SettingsBackupError,
};
/// Export and restore both read the live shell while holding the catalog lock.
fn with_shell_catalog<R: Runtime, T>(
    app: &AppHandle<R>,
    action: impl FnOnce(&mut crate::shell::Shell, &mut TagCatalog) -> T,
) -> Result<T, CatalogError> {
    let state = app.state::<LibraryState>();
    state.session.with_catalog(|catalog| {
        let shell_state = app.state::<ShellState>();
        let mut shell = lock(&shell_state.0);
        Ok(action(&mut shell, catalog))
    })
}

#[tauri::command]
pub(super) async fn pick_application_settings<R: Runtime>(
    app: AppHandle<R>,
    save: bool,
) -> Result<Option<PathBuf>, CommandError> {
    blocking::command(move || {
        let picker = app
            .dialog()
            .file()
            .add_filter(text(Text::FilterSettingsBackup), &["kinshoko-settings"]);
        Ok(if save {
            picker
                .set_file_name("Kinshoko.kinshoko-settings")
                .blocking_save_file()
        } else {
            picker.blocking_pick_file()
        }
        .and_then(|file| file.into_path().ok()))
    })
    .await
}
#[tauri::command]
pub(super) async fn export_application_settings<R: Runtime>(
    app: AppHandle<R>,
    path: PathBuf,
) -> Result<(), CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        let _transition = state.session.transition();
        Ok(with_shell_catalog(&app, |shell, catalog| {
            ApplicationSettingsBackup::export(&shell.settings, catalog, &path)
        })??)
    })
    .await
}
/// 偏好设置包的字节，随备份包一起导出；与 [`export_application_settings`] 取同一份快照。
pub fn settings_package_bytes<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<u8>, CommandError> {
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    Ok(with_shell_catalog(app, |shell, catalog| {
        ApplicationSettingsBackup::export_bytes(&shell.settings, catalog)
    })??)
}

/// 本机改过偏好（从备份恢复时偏好设置默认不勾）。
pub fn has_custom_preferences<R: Runtime>(app: &AppHandle<R>) -> Result<bool, CommandError> {
    Ok(with_shell_catalog(app, |shell, catalog| {
        ApplicationSettingsBackup::has_custom_preferences(&shell.settings, catalog)
    })??)
}

#[tauri::command]
pub(super) async fn preview_application_settings(
    path: PathBuf,
) -> Result<ApplicationSettingsPreview, CommandError> {
    blocking::command(move || Ok(ApplicationSettingsBackup::inspect(&path)?)).await
}
#[tauri::command]
pub(super) async fn restore_application_settings<R: Runtime>(
    app: AppHandle<R>,
    path: PathBuf,
    fingerprint: String,
) -> Result<ApplicationSettingsRestored, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        let _transition = state.session.transition();
        state
            .session
            .with_visibility(|permit| -> Result<_, CommandError> {
                // Invalidate before waiting for catalog readers; keep final sends/copies excluded
                // through the replacement and desktop reset, even when the mode stays the same.
                permit.revoke();
                let (view, safe, device, mut problems) =
                    with_shell_catalog(&app, |shell, catalog| {
                        let previous = shell.settings.clone();
                        ApplicationSettingsBackup::restore_checked(
                            &mut shell.settings,
                            catalog,
                            &path,
                            &fingerprint,
                        )?;
                        crate::subscription::synchronize_enabled(
                            &app,
                            shell.settings.subscriptions(),
                        );
                        permit.replace_safe_mode(SafeMode::new(
                            shell.settings.safe_mode(),
                            shell.settings.safe_mode_scope(),
                        ));
                        shell.shortcuts.reload(&previous, &shell.settings);
                        let mut problems = Vec::new();
                        if let Err(error) =
                            crate::shell::sync_autostart(&app, shell.settings.autostart())
                        {
                            problems.push(problem(error, |cause| ErrorKind::AutostartNotSynced {
                                cause,
                            }));
                        }
                        Ok::<_, SettingsBackupError>((
                            shell.view(),
                            shell.settings.safe_mode(),
                            shell.settings.tagging_device(),
                            problems,
                        ))
                    })??;
                state.search().invalidate();
                state.session.reset_workspace();
                *lock(&state.external_vocabulary) = None;
                state.release_readers();
                let scope = view.safe_mode_scope;
                state.detached.set_safe_mode_scope(scope);
                if let Some(libraries) = lock_libraries(&state).as_mut() {
                    libraries.set_safe_mode(safe);
                    if let Err(error) = libraries.set_safe_mode_scope(scope) {
                        problems.push(problem(error, |cause| ErrorKind::SafeModeScopeIncomplete {
                            cause,
                        }));
                    }
                }
                if let Some(log) = crate::run_log::log() {
                    log.set_enabled(view.run_log);
                }
                crate::tagging::apply_device_setting(&app, device);
                publish(
                    &app,
                    AppNotice::ApplicationSettingsRestored(SafeMode::new(safe, scope)),
                );
                // 恢复的设置可能带来另一个更新通道（#204）。
                crate::updater::channel_changed(&app);
                if let Err(error) = names::refresh_labels(&app, &state) {
                    problems.push(problem(error, |cause| {
                        ErrorKind::LibraryNamesNotRefreshed { cause }
                    }));
                }
                // Keep the restore receipt's diagnostic. Only the monitor publishes revisions.
                if let Err(error) =
                    state
                        .session
                        .with_lens_at(safe, Hold::Read, Location::caller(), |w, d, c| {
                            w.status(d, c, safe)
                        })
                {
                    problems.push(problem(error, |cause| ErrorKind::LibraryListNotRefreshed {
                        cause,
                    }));
                }
                Ok(ApplicationSettingsRestored {
                    settings: view,
                    safe_mode: safe,
                    problems,
                })
            })
    })
    .await
}

/// 设置已恢复、但没有完全生效的一项：回执只带错误代码（`kind` 包住原因的代码）。
fn problem(
    cause: impl Into<CommandError>,
    kind: impl FnOnce(Box<ErrorKind>) -> ErrorKind,
) -> ErrorKind {
    let cause: CommandError = cause.into();
    kind(Box::new(cause.into()))
}
