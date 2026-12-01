//! Explicit writable publication; registered provider reads remain read-only.
//! 失败在应用壳投影（#872）；统一目录与登记表的会话入口仍返回 core 包装，在这里转一次。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::tag_catalog::CatalogInspection;

/// Complete content dependencies for private backup/export adapters, never ordinary UI responses.
/// This reads the app catalog without activating or writing any provider.
pub fn content_definitions<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<CatalogInspection, CommandError> {
    let state = app.state::<LibraryState>();
    Ok(state.session.with_catalog(|catalog| catalog.inspect())?)
}

/// Reuse T09's registered, identity-checked writable pool without activating the provider.
/// Do not call while already holding LibraryState.transition.
pub fn publish_definition_dependencies<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
) -> Result<(), CommandError> {
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    let library = with_libraries(&state, |libraries| libraries.write(library_id))?;
    state.configure_library(&library);
    library.set_safe_mode(saved_safe_mode(app));
    Ok(state
        .session
        .with_catalog(|catalog| catalog.publish_library_definitions(&library))?)
}

#[tauri::command]
pub(super) async fn publish_tag_definitions<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
) -> Result<TagCatalogWorkspace, CommandError> {
    let grant = app.state::<LibraryState>().session.grant();
    let worker = app.clone();
    let result = blocking::command(move || {
        publish_definition_dependencies(&worker, &library_id).map_err(|error| {
            CommandError::caused_by(
                error,
                |cause| ErrorKind::DefinitionsNotSaved { cause },
                |error| format!("标签定义未保存到资料库：{error}。程序中的对应和名称选择已保留；资料库可写后，请重试保存标签定义。"),
            )
        })?;
        publish(&worker, AppNotice::LibraryWriteCommitted);
        Ok(worker.state::<LibraryState>().session.with_current_lens(
            |_| mapping_safe_mode_changed(),
            |workspace, libraries, catalog, safe| {
                workspace.inspect_catalog(libraries, catalog, safe)
            },
        )?)
    })
    .await?;
    if !app.state::<LibraryState>().session.is_grant_current(&grant) {
        return Err(mapping_safe_mode_changed().into());
    }
    Ok(result)
}

/// Package export uses current app definitions without asking source providers to become writable.
pub fn export_package<R: Runtime>(
    app: &AppHandle<R>,
    groups: &kinshoko_core::reference_groups::ReferenceGroups,
    group_id: &str,
    path: &Path,
) -> Result<(), CommandError> {
    let state = app.state::<LibraryState>();
    // Take the reference registry snapshot before the catalog lock. Workspace readers take
    // libraries then catalog; holding catalog while reading libraries would invert that order.
    with_references(app, |references| {
        state.session.with_catalog(|catalog| {
            Ok(groups.export_package_with_catalog(group_id, references, path, catalog))
        })??;
        Ok(())
    })
}

pub fn import_package<R: Runtime>(
    app: &AppHandle<R>,
    groups: &kinshoko_core::reference_groups::ReferenceGroups,
    path: &Path,
    library: &Library,
) -> Result<kinshoko_core::reference_groups::ReferenceGroup, CommandError> {
    let state = app.state::<LibraryState>();
    let catalog = content_definitions(app)?;
    let imported = groups.prepare_package_import(path, library, Some(&catalog))?;
    // Per-image rating publication already uses this gate. No package IO or decoding is
    // performed while holding either lock; always take the final gate before the catalog.
    state.session.with_visibility(|_| {
        state
            .session
            .with_catalog(|catalog| catalog.publish_library_definitions(library))
    })
    .map_err(|error| {
        CommandError::caused_by(
            error,
            |cause| ErrorKind::PackageDefinitionsNotSaved { cause },
            |error| format!("内容已写入，但资料库标签定义尚未更新：{error}。请重试保存标签定义或重新导入参考组包。"),
        )
    })?;
    Ok(imported.finish()?)
}

#[cfg(test)]
mod tests {
    //! 保存标签定义的命令失败时送到界面的错误代码、运行日志原文与写入通知（#872）。

    use serde_json::{Value, json};
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::*;
    use crate::app_notice::AppNotices;

    #[derive(Default)]
    struct Writes(Mutex<usize>);

    fn count_writes(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
        if matches!(notice, AppNotice::LibraryWriteCommitted) {
            *lock(&app.state::<Writes>().0) += 1;
        }
    }

    fn rejected(error: &CommandError) -> (Value, String) {
        (serde_json::to_value(error).unwrap(), error.to_string())
    }

    /// 资料库不在登记表里：报“标签定义未保存”并带上原因，不发写入通知。
    #[test]
    fn publishing_to_an_unknown_library_is_rejected_without_a_write_notice() {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(false),
            ))
            .manage(Writes::default())
            .manage(AppNotices::<MockRuntime>::new(vec![count_writes]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let error = tauri::async_runtime::block_on(publish_tag_definitions(
            app.handle().clone(),
            "nope".into(),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "definitionsNotSaved", "cause": { "code": "unknownLibrary" } }),
                format!(
                    "标签定义未保存到资料库：{}。程序中的对应和名称选择已保留；资料库可写后，请重试保存标签定义。",
                    DeviceLibraryError::UnknownLibrary
                )
            )
        );
        assert_eq!(*lock(&app.state::<Writes>().0), 0);
    }
}
