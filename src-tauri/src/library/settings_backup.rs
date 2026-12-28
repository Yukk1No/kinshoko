//! Settings package adapter: live shell, catalog invalidation and OS registrations.
//! 失败在应用壳投影（#873）。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use crate::ui_text::{Text, text};
use kinshoko_core::application_settings_backup::{
    ApplicationSettingsBackup, ApplicationSettingsPreview, ApplicationSettingsRestored,
    SettingsBackupError, SettingsSource,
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

/// 偏好设置包的字节：单独的文件直接读；备份文件里的那一段要还是预览时那一份，大小与哈希核对过。
/// 都只在内存里，不另存文件。
fn package_bytes(source: &SettingsSource) -> Result<Vec<u8>, CommandError> {
    match source {
        SettingsSource::File { path } => Ok(ApplicationSettingsBackup::read_file(path)?),
        SettingsSource::BackupFile { path, package_id } => {
            crate::backup::settings_section(path, package_id)
        }
    }
}

#[tauri::command]
pub(super) async fn preview_application_settings(
    source: SettingsSource,
) -> Result<ApplicationSettingsPreview, CommandError> {
    blocking::command(move || {
        let bytes = package_bytes(&source)?;
        Ok(ApplicationSettingsBackup::inspect(&bytes)?)
    })
    .await
}
/// 用 `source` 的偏好设置包替换可带走的设置与统一标签目录里的个人决定；`fingerprint` 是预览时
/// 读到的那一份。本机的设置（开机自启、打标硬件、运行日志、更新通道等）不变，不用重新同步。
#[tauri::command]
pub(super) async fn restore_application_settings<R: Runtime>(
    app: AppHandle<R>,
    source: SettingsSource,
    fingerprint: String,
) -> Result<ApplicationSettingsRestored, CommandError> {
    blocking::command(move || {
        // 先读好字节，读备份文件不占着切换、可见性许可与目录锁。
        let bytes = package_bytes(&source)?;
        let state = app.state::<LibraryState>();
        let transition = state.session.transition();
        let result = state
            .session
            .with_visibility(|permit| -> Result<_, CommandError> {
                // Invalidate before waiting for catalog readers; keep final sends/copies excluded
                // through the replacement and desktop reset, even when the mode stays the same.
                permit.revoke();
                let (view, safe, old_login) = with_shell_catalog(&app, |shell, catalog| {
                    let previous = shell.settings.clone();
                    let old_login = crate::subscription::commit_settings(
                        &app,
                        &mut shell.settings,
                        |settings| {
                            ApplicationSettingsBackup::restore_checked(
                                settings,
                                catalog,
                                &bytes,
                                &fingerprint,
                            )
                        },
                    )?;
                    permit.replace_safe_mode(SafeMode::new(
                        shell.settings.safe_mode(),
                        shell.settings.safe_mode_scope(),
                    ));
                    shell.shortcuts.reload(&previous, &shell.settings);
                    Ok::<_, SettingsBackupError>((
                        shell.view(),
                        shell.settings.safe_mode(),
                        old_login,
                    ))
                })??;
                let mut problems = Vec::new();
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
                publish(
                    &app,
                    AppNotice::ApplicationSettingsRestored(SafeMode::new(safe, scope)),
                );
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
                let restored = ApplicationSettingsRestored {
                    settings: view,
                    safe_mode: safe,
                    problems,
                };
                Ok((restored, old_login))
            });
        drop(transition);
        let (restored, old_login) = result?;
        old_login.close(&app);
        Ok(restored)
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
