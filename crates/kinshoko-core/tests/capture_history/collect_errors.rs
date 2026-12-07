//! 收藏失败交给界面的错误代码 JSON 与写进日志的原文（#878）。

use kinshoko_core::Library;
use kinshoko_core::desktop::{CaptureHistory, HistoryError};
use kinshoko_core::error_projection::ErrorKind;
use serde_json::json;

use super::shot;

/// 把留给收藏的截图文件换成 `bytes` 后收藏，返回失败的 JSON 与原文。
fn collect_replaced(bytes: &[u8]) -> (serde_json::Value, String) {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "收藏").unwrap();
    let mut history = CaptureHistory::open(&dir.path().join("captures")).unwrap();
    let entry = history.add(&shot(7, 5, 1, None)).unwrap();
    let pending = history.prepare_collect(&entry.id).unwrap();
    std::fs::write(history.file(&entry.id).unwrap(), bytes).unwrap();
    let error: HistoryError = pending.import(&library).unwrap_err();
    let text = error.to_string();
    (serde_json::to_value(ErrorKind::from(error)).unwrap(), text)
}

#[test]
fn a_capture_the_library_does_not_take_reports_not_accepted() {
    // 不认识的格式与空文件：导入没给原因，只说资料库没收下。
    for bytes in [b"unreadable image".as_slice(), b""] {
        assert_eq!(
            collect_replaced(bytes),
            (
                json!({"code": "collectFailed", "cause": {"code": "captureNotAccepted"}}),
                "收藏失败：资料库没有收下这张截图".to_owned(),
            )
        );
    }
}

#[test]
fn a_capture_the_library_cannot_read_reports_the_import_reason() {
    let mut png = Vec::new();
    shot(7, 5, 1, None).write_png(&mut png, false).unwrap();
    assert_eq!(
        collect_replaced(&png[..png.len() / 2]),
        (
            json!({
                "code": "collectFailed",
                "cause": {"code": "importUndecodable", "detail": "unexpected end of file"},
            }),
            "收藏失败：无法解码：unexpected end of file".to_owned(),
        )
    );
}

#[test]
fn an_expired_undo_reports_its_own_code() {
    let error = HistoryError::UndoExpired;
    let text = error.to_string();
    assert_eq!(
        (serde_json::to_value(ErrorKind::from(error)).unwrap(), text),
        (
            json!({"code": "captureUndoExpired"}),
            "删除已不能撤销".to_owned()
        )
    );
}
