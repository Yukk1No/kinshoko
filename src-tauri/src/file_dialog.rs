//! 系统的选择与保存对话框。

use tauri::{Runtime, Window};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

/// 归 `window` 所有的文件对话框。没有归属时主窗口仍可点，点一下对话框就藏到它后面，
/// 看起来像没有反应，所以应用壳里的文件对话框都从这里开。
#[expect(
    clippy::disallowed_methods,
    reason = "the one place a dialog gets its owner window"
)]
pub fn file_dialog<R: Runtime>(window: &Window<R>) -> FileDialogBuilder<R> {
    let dialog = window.dialog().file();
    #[cfg(any(windows, target_os = "macos"))]
    let dialog = dialog.set_parent(window);
    dialog
}
