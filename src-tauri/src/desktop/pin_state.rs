//! 钉图状态：桌面上的参考组（[`Desk`]，#588）。钉图就是桌面上那个参考组的成员，改动直接记进它。
//!
//! 截图历史的钉住计数：钉上新钉图（[`PinState::add`]）和画师关掉钉图（[`PinState::close`]）时由桌面
//! 模块成对地记，调用方不再自己调 `history.pin` / `history.unpin`。
//!
//! 锁的先后：参考组 → 钉图状态 → 截图历史。

use kinshoko_core::desktop::{CaptureHistory, SavedPin, ScreenRect};
use kinshoko_core::reference_groups::{Desk, OpenedPins};

use crate::command_error::CommandError;

/// 钉上一张新钉图后（[`PinState::add`]）。
pub struct Added {
    /// 要打开的钉图（桌面上的参考组里，它记着自己是哪个成员）。
    pub pin: SavedPin,
    /// 钉在空桌上、开了一个新参考组。
    pub started: bool,
    /// 开了新参考组时的上一组：提示里可以“加进”它（[`Desk::fold_into_previous`]）。
    pub fold_into: Option<String>,
}

impl Added {
    /// 这张钉进的参考组（开关打开时）。
    pub fn group_id(&self) -> Option<&str> {
        self.pin.member.as_ref().map(|m| m.group_id.as_str())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum CloseOutcome {
    Missing,
    Changed { history_updated: bool },
}

pub struct PinState(Box<Desk>);

impl PinState {
    pub fn new(desk: Desk) -> PinState {
        PinState(Box::new(desk))
    }

    pub fn pins(&self) -> &[SavedPin] {
        self.0.pins()
    }

    pub fn get(&self, id: &str) -> Option<&SavedPin> {
        self.0.get(id)
    }

    /// 改一张钉图（拖动、缩放、翻转、旋转、透明度、锁定）；桌面上的参考组跟着改。需要再 [`Self::save`]。
    pub fn edit<T>(&mut self, id: &str, edit: impl FnOnce(&mut SavedPin) -> T) -> Option<T> {
        self.0.edit(id, edit)
    }

    /// 钉上一张新钉图。截图钉图在截图历史里记下钉住；桌面空着时开一个新参考组。
    /// 需要再 [`Self::save`]。
    pub fn add(
        &mut self,
        pin: SavedPin,
        history: &mut CaptureHistory,
    ) -> Result<Added, CommandError> {
        let started = self.0.group().is_none();
        let pinned = self.0.pin(pin, history).map_err(CommandError::from)?;
        Ok(Added {
            pin: pinned.pin,
            started,
            fold_into: pinned.fold_into,
        })
    }

    /// 画师关掉了钉图：成员留在参考组里标为已关闭；截图钉图在截图历史里不再算钉住。
    /// 返回截图历史有没有变。
    pub fn close(
        &mut self,
        id: &str,
        history: &mut CaptureHistory,
        trace: pin_shell::trace::Trace,
    ) -> CloseOutcome {
        // Even a missing Desk::close drains previously deferred history holds.
        if self.0.get(id).is_none() {
            trace.mark(pin_shell::trace::Step::Desk { removed: false });
            return CloseOutcome::Missing;
        }
        let closed = self.0.close(id, history);
        trace.mark(pin_shell::trace::Step::Desk {
            removed: closed.is_some(),
        });
        match closed {
            Some(pin) => CloseOutcome::Changed {
                history_updated: pin.capture_id().is_some(),
            },
            None => CloseOutcome::Missing,
        }
    }

    /// 写回磁盘。写不进时改动留着，下次再写。返回参考组列表上看不看得出（见 [`Desk::flush`]）。
    pub fn save(&mut self) -> Result<bool, String> {
        self.0.flush().map_err(|e| e.to_string())
    }

    /// 启动时恢复的钉图（见 [`Desk::restore`]）。
    pub fn restore(&mut self, history: &mut CaptureHistory, monitors: &[ScreenRect]) -> OpenedPins {
        let opened = self.0.restore(history, monitors);
        // 拉回屏幕的位置马上写下：之后不动钉图也不会丢。写不进时留着，下次再写。
        let _ = self.0.flush();
        opened
    }

    pub fn desk(&mut self) -> &mut Desk {
        &mut self.0
    }
}
