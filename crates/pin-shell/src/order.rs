//! 在建窗时排定层次。画好一张就能显示，不必等别的图，也不让画完的先后决定前后顺序。

use std::collections::BTreeSet;

use crate::PinId;

#[derive(Debug, Default)]
pub(crate) struct Order(Vec<PinId>);

impl Order {
    pub fn front_to_back(&self) -> &[PinId] {
        &self.0
    }

    /// 只插入新的一张，其余的保持原状。还在读图的也先占好位置。
    pub fn insert(&mut self, pin: PinId, above: &BTreeSet<PinId>) {
        let at = self
            .0
            .iter()
            .rposition(|p| above.contains(p))
            .map_or(0, |i| i + 1);
        self.0.insert(at, pin);
    }

    pub fn remove(&mut self, pin: PinId) {
        self.0.retain(|&p| p != pin);
    }

    pub fn raise(&mut self, pin: PinId) -> bool {
        if self.0.first() == Some(&pin) {
            return false;
        }
        self.remove(pin);
        self.0.insert(0, pin);
        true
    }

    /// 找离它最近、已经显示的上一张，供平台在它的正下方显示新窗口。
    #[cfg(any(windows, test))]
    pub fn predecessor(&self, pin: PinId, visible: impl Fn(PinId) -> bool) -> Option<PinId> {
        let at = self.0.iter().position(|&p| p == pin)?;
        self.0[..at].iter().rev().copied().find(|&p| visible(p))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skip_loading_and_closed_siblings_when_locating_the_window_above() {
        let [a, b, c, d] = [1, 2, 3, 4].map(PinId);
        let mut order = Order::default();
        order.insert(a, &BTreeSet::new());
        order.insert(c, &[a].into());
        order.insert(d, &[a, c].into());
        order.insert(b, &[a].into());
        assert_eq!(order.front_to_back(), [a, b, c, d]);
        assert_eq!(order.predecessor(d, |p| p != c), Some(b));
        assert_eq!(order.predecessor(b, |_| false), None);
        assert!(order.raise(d));
        order.remove(b);
        assert_eq!(order.predecessor(c, |_| true), Some(a));
        assert_eq!(order.predecessor(a, |_| true), Some(d));
        assert_eq!(order.predecessor(d, |_| true), None);
    }
}
