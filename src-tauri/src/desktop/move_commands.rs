//! 截图收藏「换位置」（#149 PR 4）：`move_collected_capture` 接到 `kinshoko_core::capture_move`。
//!
//! 规则、日志与恢复都在 core；这里只做应用壳的三件事：
//! - 当参与者的宿主（[`Host`]）：资料库在切换锁下短取，桌面只取参考组与钉图状态的锁，截图历史只取
//!   它自己的锁；三段各自取放，不互相嵌套，也不在持锁时回调别的参与者。
//! - 收藏完成时发换位置的凭据（[`issue`]，由 [`super::collect_commands`] 调用）。
//! - 回执按此刻的安全视角投影（[`crate::library::under_one_generation`]），只在新完成时记住位置，
//!   并通知界面：参考组、截图历史、资料库与改了来源的钉图。
//!
//! 启动时（钉图恢复之前）先按日志做完或撤回留下的移动（[`recover`]），期间受影响资料库的读取
//! 等在发布读屏障上。

use std::path::Path;
use std::sync::{Arc, OnceLock};

use kinshoko_core::Library;
use kinshoko_core::capture_move::{
    CaptureMoveReceipt, CaptureMoveRequest, CaptureMoves, MoveHost, MoveOrigin, MoveOutcome,
    Recovered, barrier::BarrierHold,
};
use kinshoko_core::desktop::{CaptureHistory, CollectedCapture};
use kinshoko_core::error_projection::{ErrorKind, Failure};
use kinshoko_core::library::SaveDestination;
use kinshoko_core::reference_groups::Desk;
use tauri::AppHandle;

use super::{AppNotice, history_changed, lock, pins, publish, state};
use crate::blocking;
use crate::command_error::CommandError;
use crate::library;

#[cfg(all(test, windows))]
mod tests;

/// 本设备的换位置协调者：日志在设备数据根的 `capture-moves/`，凭据只在本次运行里有效。
static MOVES: OnceLock<CaptureMoves> = OnceLock::new();

/// 桌面插件装配时调用：`root` 是设备数据根（截图历史 `captures/` 的上一级）。
/// 有留下的移动时立起读屏障，交给 [`recover`] 在恢复做完后放下。
pub(super) fn init(root: &Path) -> Option<BarrierHold> {
    MOVES.get_or_init(|| CaptureMoves::new(root)).hold_pending()
}

/// 收藏完成、后续都已登记：这项放置可以换位置。
pub(super) fn issue(placement_id: &str, library_id: &str) {
    if let Some(moves) = MOVES.get() {
        moves.credentials.issue(placement_id, library_id);
    }
}

struct Host<'a> {
    app: &'a AppHandle,
}

impl MoveHost for Host<'_> {
    fn library(&self, library_id: &str) -> Result<Arc<Library>, Failure> {
        library::library_for_move(self.app, library_id)
            .map_err(|error| Failure::new(error.kind().clone(), error.to_string()))
    }

    fn with_desk<T>(&self, f: impl FnOnce(&mut Desk) -> T) -> T {
        super::desk_commands::with_desk_only(self.app, f)
    }

    fn with_history<T>(&self, f: impl FnOnce(&mut CaptureHistory) -> T) -> T {
        f(&mut lock(&state(self.app).history))
    }

    fn undo_references(&self, reference: &CollectedCapture) -> bool {
        super::desk_commands::undo_references(reference)
    }
}

/// 启动时做完或撤回留下的移动，再放下 [`init`] 立起的读屏障。没有留下的移动时什么都不做。
pub(super) fn recover(app: &AppHandle, hold: Option<BarrierHold>) {
    let Some(moves) = MOVES.get() else {
        return;
    };
    if hold.is_none() && !moves.has_pending() {
        return;
    }
    let recovered = moves.recover(&Host { app });
    drop(hold);
    let mut changed = false;
    for outcome in &recovered {
        match outcome {
            Recovered::Completed { .. } | Recovered::RolledBack { .. } => changed = true,
            Recovered::Pending { request_id, reason } => crate::run_log::warn(
                "换位置还没做完，下次启动再试",
                format_args!("{request_id}：{reason}"),
            ),
            Recovered::Unknown { request_id } => {
                crate::run_log::warn("换位置的日志版本不认识，原样保留", request_id)
            }
        }
    }
    if changed {
        notify(app, &[]);
    }
}

/// 换位置（#149）。`placementId` 来自收藏回执；同一 `requestId` 重试拿回同一结果，已决定没做完的
/// 接着做，做不完时回执为 `pending`。
#[tauri::command]
pub(super) async fn move_collected_capture(
    app: AppHandle,
    placement_id: String,
    destination: SaveDestination,
    request_id: String,
) -> Result<CaptureMoveReceipt, CommandError> {
    blocking::command(move || {
        let moves = MOVES.get().ok_or_else(|| {
            CommandError::new(ErrorKind::CaptureMoveConflict, "换位置还没有准备好")
        })?;
        let request = CaptureMoveRequest {
            placement_id,
            destination,
            request_id,
        };
        let (outcome, origin) = moves.run_with_origin(&Host { app: &app }, &request)?;
        Ok(receipt(&app, request.request_id, outcome, origin))
    })
    .await
}

fn receipt(
    app: &AppHandle,
    request_id: String,
    outcome: MoveOutcome,
    origin: MoveOrigin,
) -> CaptureMoveReceipt {
    let (moved, destination, reference) = match outcome {
        MoveOutcome::Pending { reason } => {
            // 已决定、做了一部分（B 可能已发布、参考组可能已改）：界面照样重读，看到的是此刻的事实。
            notify(app, &[]);
            return CaptureMoveReceipt::Pending { request_id, reason };
        }
        MoveOutcome::Moved {
            destination,
            reference,
            converted,
            ..
        } => {
            let ids: Vec<String> = converted.into_iter().map(|pin| pin.id).collect();
            notify(app, &ids);
            (true, destination, reference)
        }
        MoveOutcome::Unchanged {
            destination,
            reference,
        } => (false, destination, reference),
    };
    let mut warnings = Vec::new();
    let memory = match origin {
        MoveOrigin::AppliedRecord => None,
        MoveOrigin::Execution => match library::remember_capture_destination(app, &destination) {
            Ok(memory) => Some(memory),
            Err(error) => {
                crate::run_log::warn("换了位置，但没记住这次的位置", &error);
                warnings.push(Failure::new(error.kind().clone(), error.to_string()));
                None
            }
        },
    };
    let reference = visible(app, &reference);
    if moved {
        CaptureMoveReceipt::Moved {
            request_id,
            actual_destination: destination,
            reference,
            warnings,
            memory,
        }
    } else {
        CaptureMoveReceipt::Unchanged {
            request_id,
            actual_destination: destination,
            reference,
            warnings,
            memory,
        }
    }
}

/// 参考图在回执时的安全视角下看得到才交出；看不到、资料库打不开时为空。
fn visible(app: &AppHandle, reference: &CollectedCapture) -> Option<CollectedCapture> {
    library::under_one_generation(app, &reference.library_id, |library| {
        let library = library?;
        (library.info().id == reference.library_id && library.image(&reference.image_id).is_ok())
            .then(|| reference.clone())
    })
}

/// 两库、参考组与截图历史都可能变了：界面各自重读；改了来源的钉图重画。
fn notify(app: &AppHandle, converted: &[String]) {
    publish(app, AppNotice::LibraryWriteCommitted);
    history_changed(app);
    super::groups::changed(app);
    pins::converted_to_references(app, converted);
}
