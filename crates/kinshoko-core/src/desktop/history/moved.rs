//! 截图收藏换位置（#149）时截图历史这一侧：只替换这次收藏的那条关联。

use super::{CaptureHistory, CollectedCapture, HistoryError};

impl CaptureHistory {
    /// 别的截图（不是 `capture_id`）也收藏成了 `reference`：它就不只属于这次收藏。含已删除、
    /// 等撤销与只因钉图还留着的条目。
    pub fn collected_elsewhere(&self, reference: &CollectedCapture, capture_id: &str) -> bool {
        self.entries
            .iter()
            .any(|s| s.id != capture_id && s.collected.contains(reference))
    }

    /// 截图 `capture_id` 收藏成的 `old` 换成 `new`：只改这一条，保留其他收藏、删除状态与成员关联，
    /// 不复活已淘汰的条目（条目已不在时什么也不做）。已经是 `new` 时是空操作。
    pub fn replace_collected(
        &mut self,
        capture_id: &str,
        old: &CollectedCapture,
        new: &CollectedCapture,
    ) -> Result<(), HistoryError> {
        let mut candidate = self.entries.clone();
        let Some(stored) = candidate.iter_mut().find(|s| s.id == capture_id) else {
            return Ok(());
        };
        let had_new = stored.collected.contains(new);
        let before = stored.collected.len();
        let mut replaced = false;
        stored.collected = std::mem::take(&mut stored.collected)
            .into_iter()
            .filter_map(|c| {
                if c != *old {
                    return Some(c);
                }
                replaced = true;
                (!had_new).then(|| new.clone())
            })
            .collect();
        if !replaced && stored.collected.len() == before {
            return Ok(());
        }
        self.commit(candidate, self.undo.clone()).map(drop)
    }
}
