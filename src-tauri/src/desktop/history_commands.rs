//! 截图历史的列表与可撤销删除（`desktop` 插件的命令）。规则在 `kinshoko_core::desktop`：
//! 列表每次读都按资料库事实对账（[`reconcile`]），删除进单槽，到期由这里安排的一次定时忘记兑现。
//!
//! 取锁：历史只在短锁里用；对账经工作区会话取资料库事实，期间不持历史锁。通知在放锁之后发。

use kinshoko_core::desktop::{CaptureEntry, DeleteReceipt, UNDO_WINDOW, UndoReceipt, reconcile};
use tauri::AppHandle;

use super::{history_changed, lock, state};
use crate::blocking;
use crate::command_error::CommandError;

/// 截图历史，从新到旧；收藏状态按资料库此刻的事实。
#[tauri::command]
pub async fn capture_history(app: AppHandle) -> Result<Vec<CaptureEntry>, CommandError> {
    blocking::command(move || {
        Ok(reconcile(
            crate::library::workspace_session(&app),
            &state(&app).history,
        )
        .entries)
    })
    .await
}

/// 删除这些截图，成为最近一批可撤销的删除。
#[tauri::command]
pub async fn delete_captures(
    app: AppHandle,
    ids: Vec<String>,
) -> Result<DeleteReceipt, CommandError> {
    blocking::command(move || {
        let receipt = lock(&state(&app).history).delete_captures(&ids)?;
        published(&app, &receipt);
        Ok(receipt)
    })
    .await
}

/// 清理未收藏：删除此刻核对为未收藏的截图（核对不了的跳过），成为最近一批可撤销的删除。
#[tauri::command]
pub async fn clear_uncollected_captures(app: AppHandle) -> Result<DeleteReceipt, CommandError> {
    blocking::command(move || {
        let checked = reconcile(
            crate::library::workspace_session(&app),
            &state(&app).history,
        );
        let receipt = lock(&state(&app).history).delete_checked(&checked.uncollected())?;
        published(&app, &receipt);
        Ok(receipt)
    })
    .await
}

/// 撤销凭据为 `token` 的那批删除；已过期、已用过或被顶替时得到 `captureUndoExpired`。
#[tauri::command]
pub async fn undo_delete_captures(
    app: AppHandle,
    token: String,
) -> Result<UndoReceipt, CommandError> {
    blocking::command(move || {
        let receipt = lock(&state(&app).history).undo_delete(&token)?;
        history_changed(&app);
        Ok(receipt)
    })
    .await
}

/// 撤销提示关掉了：放掉凭据为 `token` 的那批。重复或过期时什么都不做。
#[tauri::command]
pub async fn forget_capture_undo(app: AppHandle, token: String) -> Result<(), CommandError> {
    blocking::command(move || {
        if lock(&state(&app).history).forget_undo(&token)? {
            history_changed(&app);
        }
        Ok(())
    })
    .await
}

/// 删到了截图：通知一次，并安排到期时的一次忘记（不持锁等待；只按这次的凭据命中，
/// 旧定时器碰不到后来的批次）。
fn published(app: &AppHandle, receipt: &DeleteReceipt) {
    let Some(token) = receipt.token.clone() else {
        return;
    };
    history_changed(app);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(UNDO_WINDOW);
        if matches!(lock(&state(&app).history).forget_undo(&token), Ok(true)) {
            history_changed(&app);
        }
    });
}
