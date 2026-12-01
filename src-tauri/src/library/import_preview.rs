//! 导入预览的命令：参数翻译与逐块转发，流程与可见性复核在
//! [`kinshoko_core::WorkspaceSession::read_import_preview`] 等方法里。
//! 授权在发起请求的线程上记下，命令拒绝在应用壳投影（#872）；通道发送失败照旧报成统一标签目录的
//! 读写错误，预览随即停下。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::session::WorkspaceLensError;
use kinshoko_core::workspace::ImportPreviewSession;

#[tauri::command]
pub(super) async fn open_import_preview<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    task_id: String,
) -> Result<ImportPreviewSession, CommandError> {
    // 在请求线程上开始：之前的同意先作废，安全模式关着也照样作废。
    let grant = app.state::<LibraryState>().session.begin_import_preview();
    blocking::command(move || {
        let grant = grant.map_err(WorkspaceLensError::from)?;
        Ok(app
            .state::<LibraryState>()
            .session
            .open_import_preview(grant, &library_id, &task_id)?)
    })
    .await
}
#[tauri::command]
pub(super) async fn close_import_preview<R: Runtime>(
    app: AppHandle<R>,
    session_id: Option<String>,
) -> Result<(), CommandError> {
    blocking::command(move || {
        app.state::<LibraryState>()
            .session
            .close_import_preview(session_id.as_deref());
        Ok(())
    })
    .await
}
#[tauri::command]
pub(super) async fn read_import_preview<R: Runtime>(
    app: AppHandle<R>,
    session_id: String,
    item_id: String,
    target_px: u32,
    on_chunk: tauri::ipc::Channel<tauri::ipc::Response>,
) -> Result<(), CommandError> {
    // 授权在发起请求时取：排队期间安全模式提交过或窗口关过，第一块之前就停下。
    let grant = app.state::<LibraryState>().session.import_preview_grant();
    blocking::command(move || {
        let grant = grant.map_err(WorkspaceLensError::from)?;
        Ok(app.state::<LibraryState>().session.read_import_preview(
            grant,
            &session_id,
            &item_id,
            target_px,
            |chunk| {
                on_chunk
                    .send(tauri::ipc::Response::new(chunk.to_vec()))
                    .map_err(|error| CatalogError::Io(std::io::Error::other(error.to_string())))
            },
        )?)
    })
    .await
}

/// 导入回执。它的命令 `import_tasks` 在保存目标那边，仍返回 core 包装，收尾 #881 时一起换。
pub(super) fn receipts<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Vec<kinshoko_core::ImportTaskSnapshot>, kinshoko_core::CommandError> {
    app.state::<LibraryState>()
        .session
        .with_current_lens(kinshoko_core::CommandError::from, |w, d, c, safe| {
            w.import_receipts(d, c, safe)
        })
}

#[cfg(test)]
mod tests {
    //! 导入预览的命令失败时送到界面的错误代码与运行日志原文（#872）。

    use serde_json::{Value, json};
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::*;

    fn app(safe: bool) -> (tauri::App<MockRuntime>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(safe),
            ))
            .build(mock_context(noop_assets()))
            .unwrap();
        (app, dir)
    }

    fn run<T>(command: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(command)
    }

    fn rejected(error: &CommandError) -> (Value, String) {
        (serde_json::to_value(error).unwrap(), error.to_string())
    }

    fn never_sent() -> tauri::ipc::Channel<tauri::ipc::Response> {
        tauri::ipc::Channel::new(|_| panic!("没有同意，不该发送预览字节"))
    }

    /// 安全模式关着：打开与读取都报视角已变，什么都不发。
    #[test]
    fn previews_with_safe_mode_off_report_a_lens_change() {
        let (app, _dir) = app(false);
        let lens_changed = (
            json!({ "code": "lensChanged" }),
            kinshoko_core::library::Error::LensChanged.to_string(),
        );
        let error = run(open_import_preview(
            app.handle().clone(),
            "library".into(),
            "task".into(),
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), lens_changed);
        let error = run(read_import_preview(
            app.handle().clone(),
            "preview".into(),
            "item".into(),
            240,
            never_sent(),
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), lens_changed);
    }

    /// 安全模式开着，但没打开过预览：读取在第一块之前就以视角已变被拒绝。
    #[test]
    fn reading_a_preview_that_was_never_opened_is_rejected() {
        let (app, _dir) = app(true);
        let error = run(read_import_preview(
            app.handle().clone(),
            "preview".into(),
            "item".into(),
            240,
            never_sent(),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "lensChanged" }),
                kinshoko_core::library::Error::LensChanged.to_string()
            )
        );
    }
}
