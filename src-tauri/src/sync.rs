//! 取 `Mutex` 的写法，以及锁中毒（持锁线程 panic 过）后怎么办。
//!
//! 本层现有两种策略：
//!
//! - **中毒后照常继续**：用 [`lock`]（数据在 panic 之后仍然可用时用它）。
//!   现状是 `backup.rs`、`desktop/`、`library.rs`、`tagging.rs`、`updater.rs`、`subscription/`、`fidelity_gate/` 里各自的状态都用它。
//! - [`command_lock`] reports poisoning to the caller as a system error with the original detail.
//!
//! 另有两处只读一个值的 `.lock().map(..).unwrap_or(false)`（`lib.rs` 启动时读订阅开关、`subscription/mod.rs` 读是否在登录），
//! 中毒时按“没有”处理，不走 [`lock`]。
//!
//! 要改某把锁的策略，在对应改动里单独写明理由，不要顺手换写法。

use std::sync::{Mutex, MutexGuard};

use crate::command_error::CommandError;

pub(crate) fn command_lock<T>(m: &Mutex<T>) -> Result<MutexGuard<'_, T>, CommandError> {
    m.lock().map_err(CommandError::system)
}

/// 取锁；持锁的线程 panic 过也照常继续（数据仍可用时用它）。
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
