//! 把已关闭的成员钉回来（#588 11-19 晚 规则 4、5）：全部钉上；侧栏里点某个参考组的某张图。

use std::collections::BTreeSet;

use super::{Desk, Switched};
use crate::desktop::{CaptureHistory, SavedPin};
use crate::error_projection::Failure;
use crate::reference_groups::{GroupError, OpenedPins};

/// 侧栏里点了一张图之后（[`Desk::show_member`]）。
#[derive(Debug, Clone, PartialEq)]
pub struct ShownMember {
    /// 它的参考组原来不在桌面上时，这次整桌换过去。
    pub switched: Option<Switched>,
    /// 它原来已关闭时，这次钉出的钉图。
    pub opened: Option<SavedPin>,
    /// 它此刻的钉图；钉不出来（参考组里没有它）时为 `None`。已经钉着的由应用壳提到最前。
    pub pin_id: Option<String>,
}

impl Desk {
    /// 钉回桌面上参考组里没钉着的成员 `member_id`，在它原来的位置（侧栏里点淡色的那一项）。
    /// 已经钉着、不在桌面上的参考组里或桌面空着时为 `None`；钉不出来时报错，成员仍是没钉着。
    pub fn repin(
        &mut self,
        member_id: &str,
        history: &mut CaptureHistory,
    ) -> Result<Option<SavedPin>, GroupError> {
        let Some(held) = &self.on_desk else {
            return Ok(None);
        };
        if !held
            .group
            .members
            .iter()
            .any(|m| m.id == member_id && !m.pinned)
        {
            return Ok(None);
        }
        // 刚钉上、还没复制进来的截图要先落盘才钉得出。
        self.flush()?;
        let Some(held) = &self.on_desk else {
            return Ok(None);
        };
        let mut opened =
            self.groups
                .open_members(&held.group, history, |m| m.member_id != member_id, true);
        let Some(pin) = opened.pins.pop() else {
            return Err(match opened.problems.pop() {
                Some(why) => GroupError::Invalid(Box::new(why)),
                None => GroupError::NoMembers,
            });
        };
        if let Some(held) = self.on_desk.as_mut()
            && let Some(m) = held.group.members.iter_mut().find(|m| m.id == member_id)
        {
            m.pinned = true;
            m.closed_at = None;
        }
        self.pins.push(pin.clone());
        self.dirty = true;
        Ok(Some(pin))
    }

    /// 全部钉上：桌面上参考组 `group_id` 里已关闭的成员都在原位置钉出，钉着的不动。
    /// `group_id` 不在桌面上（界面还没跟上换桌）或没有已关闭的成员时什么都不做；钉不出来的成员留在已关闭，
    /// 原因在 `problems` 里。
    pub fn repin_all(
        &mut self,
        group_id: &str,
        history: &mut CaptureHistory,
    ) -> Result<OpenedPins, GroupError> {
        let none = || OpenedPins {
            pins: Vec::new(),
            problems: Vec::new(),
        };
        let closed: BTreeSet<String> =
            match self.on_desk.as_ref().filter(|h| h.group.id == group_id) {
                Some(held) => held
                    .group
                    .members
                    .iter()
                    .filter(|m| !m.pinned)
                    .map(|m| m.id.clone())
                    .collect(),
                None => return Ok(none()),
            };
        if closed.is_empty() {
            return Ok(none());
        }
        // 刚钉上、还没复制进来的截图要先落盘才钉得出。
        self.flush()?;
        let Some(held) = &self.on_desk else {
            return Ok(none());
        };
        let opened = self.groups.open_members(
            &held.group,
            history,
            |m| !closed.contains(&m.member_id),
            true,
        );
        let reopened: BTreeSet<&str> = opened
            .pins
            .iter()
            .filter_map(|p| p.member.as_ref().map(|m| m.member_id.as_str()))
            .collect();
        if let Some(held) = self.on_desk.as_mut() {
            for m in held
                .group
                .members
                .iter_mut()
                .filter(|m| reopened.contains(m.id.as_str()))
            {
                m.pinned = true;
                m.closed_at = None;
            }
        }
        self.pins.extend(opened.pins.iter().cloned());
        self.dirty = !opened.pins.is_empty() || self.dirty;
        Ok(opened)
    }

    /// 侧栏里点了参考组 `group_id` 的成员 `member_id`：参考组不在桌面上时先整桌换过去，
    /// 它已关闭就在原位置钉出。`group_id` 读不出来时报错，桌面不变；换了桌之后钉不出来时不报错，
    /// 原因在 `switched` 的 `problems` 里。
    pub fn show_member(
        &mut self,
        group_id: &str,
        member_id: &str,
        history: &mut CaptureHistory,
    ) -> Result<ShownMember, GroupError> {
        let mut switched = if self.desk_id().as_deref() == Some(group_id) {
            None
        } else {
            Some(self.switch_to(group_id, history)?)
        };
        let opened = match (self.repin(member_id, history), switched.as_mut()) {
            (Ok(opened), _) => opened,
            // 已经换了桌：换桌照常交给应用壳（不然窗口还是原来那一桌），钉不出来的原因并进这次换桌的问题里。
            (Err(GroupError::Invalid(why)), Some(switched)) => {
                switched.opened.problems.push(*why);
                None
            }
            (Err(e), Some(switched)) => {
                switched.opened.problems.push(Failure::project(e));
                None
            }
            (Err(e), None) => return Err(e),
        };
        let pin_id = self
            .pins
            .iter()
            .find(|p| p.member.as_ref().is_some_and(|m| m.member_id == member_id))
            .map(|p| p.id.clone());
        // 点一张时把它带到前面；“全部钉上”仍按上次的前后顺序。
        if let Some(pin) = &pin_id {
            self.raise_pin(pin);
        }
        Ok(ShownMember {
            switched,
            opened,
            pin_id,
        })
    }
}
