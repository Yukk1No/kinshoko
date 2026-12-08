//! 桌面命令的撤销记录：最近一次移出与拆分（[`super`] 的撤销命令用），以及换位置（#149）查它们是否还留着某张图。

use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use kinshoko_core::reference_groups::{Pruned, Split};

/// 最近一次“移出已关闭”或移出一个成员，撤销用（[`super::undo_prune_unpinned`]），带着交给界面的凭据。
/// 里面有自带截图的字节，不发给界面；撤销提示关掉时由 [`super::forget_prune_undo`] 放掉。
pub(super) static LAST_PRUNED: Mutex<Option<(String, Pruned)>> = Mutex::new(None);

/// 撤销凭据的序号：每次移出一个新的，旧提示上的凭据对不上最近这次，撤销与放掉都不动它。
static PRUNE_SERIAL: AtomicU64 = AtomicU64::new(0);

/// 记下最近这次移出，返回交给界面的撤销凭据。
pub(super) fn remember_pruned(pruned: Pruned) -> String {
    let token = (PRUNE_SERIAL.fetch_add(1, Ordering::Relaxed) + 1).to_string();
    *LAST_PRUNED.lock().unwrap_or_else(|e| e.into_inner()) = Some((token.clone(), pruned));
    token
}

/// 取出凭据为 `token` 的那次移出；不是最近这次时什么都不取。
pub(super) fn take_pruned(token: &str) -> Option<Pruned> {
    let mut last = LAST_PRUNED.lock().unwrap_or_else(|e| e.into_inner());
    if last.as_ref().is_some_and(|(t, _)| t == token) {
        last.take().map(|(_, pruned)| pruned)
    } else {
        None
    }
}

/// 最近一次“移到新参考组”，撤销用（[`super::undo_split_off`]）。
pub(super) static LAST_SPLIT: Mutex<Option<Split>> = Mutex::new(None);

/// 等撤销的移出与拆分还留着这张参考图（截图收藏换位置时，#149）：撤销会把它放回参考组。
pub(in crate::desktop) fn undo_references(
    reference: &kinshoko_core::desktop::CollectedCapture,
) -> bool {
    LAST_PRUNED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .is_some_and(|(_, pruned)| pruned.references(reference))
        || LAST_SPLIT
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(|split| split.references(reference))
}
