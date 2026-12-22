//! 参考组成员的前后顺序与侧栏、排布的成员顺序分开。所有成员都占一层，关闭不改层次。

use std::collections::BTreeSet;

use super::{Desk, ReferenceGroup};

impl ReferenceGroup {
    /// 从后到前。旧组、后来添加的新成员按添加顺序排在已记下的层前面。
    fn layers(&self, member: &str) -> Option<(Vec<usize>, usize)> {
        let mut order: Vec<_> = (0..self.members.len()).collect();
        order.sort_by_key(|&i| self.members[i].layer.unwrap_or(usize::MAX));
        let i = order.iter().position(|&i| self.members[i].id == member)?;
        Some((order, i))
    }
}

impl Desk {
    /// 正在打开的钉图应该放在哪些钉图后面。窗口先后建好、先后画完，都不改变这个关系。
    pub fn pins_above(&self, pin_id: &str) -> Option<BTreeSet<String>> {
        let group = self.group()?;
        let at = self.get(pin_id)?.member.as_ref()?;
        let (order, i) = group.layers(&at.member_id)?;
        let above: BTreeSet<_> = order[i + 1..]
            .iter()
            .map(|&i| &group.members[i].id)
            .collect();
        Some(
            self.pins
                .iter()
                .filter(|p| {
                    p.member
                        .as_ref()
                        .is_some_and(|m| above.contains(&m.member_id))
                })
                .map(|p| p.id.clone())
                .collect(),
        )
    }

    /// 画师点中一张钉图。只更新前后顺序，位置没有动，排布仍可还原。
    pub fn raise_pin(&mut self, pin_id: &str) -> bool {
        let Some(held) = self.on_desk.as_mut() else {
            return false;
        };
        let Some(at) = self
            .pins
            .iter()
            .find(|p| p.id == pin_id)
            .and_then(|p| p.member.as_ref())
        else {
            return false;
        };
        let Some((mut order, i)) = held.group.layers(&at.member_id) else {
            return false;
        };
        if i + 1 == order.len() {
            return false;
        }
        order[i..].rotate_left(1);
        for (layer, index) in order.into_iter().enumerate() {
            held.group.members[index].layer = Some(layer);
        }
        self.dirty = true;
        true
    }
}
