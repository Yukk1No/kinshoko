//! 截图收藏换位置（#149）时桌面这一侧：先落盘，再按成员条件替换，桌面上的参考组与钉图跟着改。

use super::{Desk, Held, Split};
use crate::desktop::{CollectedCapture, GroupMemberRef, PinContent, SavedPin};
use crate::reference_groups::{GroupError, SourceSwap};

/// 换位置在桌面这一侧的结果。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DeskSwap {
    /// 每个成员的替换结果，按给出的先后。
    pub members: Vec<(GroupMemberRef, SourceSwap)>,
    /// 改了来源的桌面钉图：应用壳据此换上新来源的像素与授权。
    pub converted: Vec<SavedPin>,
}

/// 两次参考组写入之间（故障注入，测试用）。
pub(crate) const BETWEEN_GROUPS: &str = crate::capture_move::faults::BETWEEN_GROUPS;

impl Desk {
    /// 指着 `reference` 的全部成员（含回收位置里的参考组）。先把桌面上没落盘的改动写掉，免得
    /// 内存里的成员漏查，也免得之后旧的落盘把改好的来源写回去。
    pub fn library_references(
        &mut self,
        reference: &CollectedCapture,
    ) -> Result<Vec<GroupMemberRef>, GroupError> {
        self.flush()?;
        self.groups.library_references(reference)
    }

    /// `members` 里仍指着 `old` 的成员改指 `new`（[`crate::reference_groups::ReferenceGroups::swap_library_source`]）。
    /// 桌面上的参考组改了时重读进内存，显示这些成员的钉图换成新来源。中途写不进时报错，
    /// 已改的留着（再做一次时按已改跳过）。
    pub fn swap_library_source(
        &mut self,
        members: &[GroupMemberRef],
        old: &CollectedCapture,
        new: &CollectedCapture,
    ) -> Result<DeskSwap, GroupError> {
        self.flush()?;
        let mut out = DeskSwap::default();
        let mut failed = None;
        for member in members {
            match self.groups.swap_library_source(member, old, new) {
                Ok(swap) => {
                    if swap == SourceSwap::Replaced {
                        crate::library::fault::hit(BETWEEN_GROUPS);
                    }
                    out.members.push((member.clone(), swap));
                }
                Err(error) => {
                    failed = Some(error);
                    break;
                }
            }
        }
        // 后面的组写不进时，已写好的桌上那组照样同步进内存：否则之后落盘会把它改回旧来源。
        let synced = self.sync_swapped(&mut out, old, new);
        match failed {
            Some(error) => Err(error),
            None => synced.map(|()| out),
        }
    }

    /// 桌上那组里已改了来源的成员：重读进内存，显示它们的钉图换成新来源。
    fn sync_swapped(
        &mut self,
        out: &mut DeskSwap,
        old: &CollectedCapture,
        new: &CollectedCapture,
    ) -> Result<(), GroupError> {
        let Some(desk) = self.desk_id() else {
            return Ok(());
        };
        let mine: Vec<&GroupMemberRef> = out
            .members
            .iter()
            .filter(|(m, swap)| m.group_id == desk && *swap != SourceSwap::Gone)
            .map(|(m, _)| m)
            .collect();
        if mine.is_empty() {
            return Ok(());
        }
        let group = self.groups.get(&desk)?;
        for pin in &mut self.pins {
            if !pin.member.as_ref().is_some_and(|m| mine.contains(&m)) {
                continue;
            }
            let PinContent::Reference {
                library_id,
                image_id,
                ..
            } = &mut pin.content
            else {
                continue;
            };
            if *library_id == old.library_id && *image_id == old.image_id {
                library_id.clone_from(&new.library_id);
                image_id.clone_from(&new.image_id);
                out.converted.push(pin.clone());
            } else if *library_id == new.library_id && *image_id == new.image_id {
                // 上次已改过来源、窗口却可能还没刷新（中途停下）：重做时照样交出，让应用壳刷新。
                out.converted.push(pin.clone());
            }
        }
        self.on_desk = Some(Held::saved(group));
        Ok(())
    }
}

impl Split {
    /// 等撤销的拆分里有钉图显示 `reference`。
    pub fn references(&self, reference: &CollectedCapture) -> bool {
        self.closed.iter().any(|pin| {
            matches!(&pin.content, PinContent::Reference { library_id, image_id, .. }
                if *library_id == reference.library_id && *image_id == reference.image_id)
        })
    }
}
