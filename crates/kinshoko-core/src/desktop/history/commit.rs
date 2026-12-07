//! 截图历史唯一的提交路径：新增、关钉、超龄、删除、撤销、忘记与顶替旧槽都经这里。
//!
//! 顺序固定：算出候选条目、暂存槽与待回收的 id → 临时文件完整写入并原子替换索引 → 换内存 →
//! 标记、回收失去所有者的文件。通知由调用方在放锁之后发一次。索引写不进时内存与文件都保持
//! 上次可恢复的状态；文件删不掉只是留下一个孤儿，下次可信启动时清理。

use std::fs;
use std::io;
use std::sync::atomic::Ordering;

use super::undo::UndoSlot;
use super::{
    CaptureHistory, FORMAT_VERSION, HISTORY_LIMIT, HistoryError, INDEX_FILE, Index, Stored,
};

impl CaptureHistory {
    /// 把 `candidate`（从新到旧）与暂存槽 `slot` 按排名裁剪后提交。返回被丢弃的条目 id。
    /// 已到期的槽在这里一并清掉（槽里的条目按定删处理）。
    pub(super) fn commit(
        &mut self,
        candidate: Vec<Stored>,
        slot: Option<UndoSlot>,
    ) -> Result<Vec<String>, HistoryError> {
        let now = (self.clock)();
        let slot = slot.filter(|slot| !slot.expired(now));
        let (kept, dropped) = self.trim(candidate, slot.as_ref());
        let entries_changed = kept != self.entries;
        if entries_changed {
            self.save(&kept)?;
        }
        let slot_changed =
            slot.as_ref().map(UndoSlot::token) != self.undo.as_ref().map(UndoSlot::token);
        if entries_changed || slot_changed {
            self.revision += 1;
            for stored in &kept {
                let old = self.entries.iter().find(|s| s.id == stored.id);
                if old != Some(stored) {
                    self.entry_revisions
                        .insert(stored.id.clone(), self.revision);
                }
            }
        }
        self.entries = kept;
        self.undo = slot;
        for id in &dropped {
            self.entry_revisions.remove(id);
            self.collecting.remove(id);
            if let Some(file) = self.leases.remove(id).and_then(|file| file.upgrade()) {
                // 最后一个读图、导入或派生请求放下租约时删除文件。
                file.discarded.store(true, Ordering::SeqCst);
            } else {
                // 删不掉（例如被别的程序占用）只是留下一个孤立文件，下次打开时清理。
                let _ = fs::remove_file(self.path_of(id));
                super::thumbs::remove_capture_thumbs(&self.dir, id);
            }
        }
        Ok(dropped)
    }

    /// 按排名留下的条目与要丢弃的 id。排名只数列出的条目：最近 [`HISTORY_LIMIT`] 张留下，更旧的
    /// 还钉着时也留下。槽里的条目隐藏、不参加排名、文件保留；定删的条目只在还钉着时留下。
    /// 恢复钉图之前一律留下。
    fn trim(&self, candidate: Vec<Stored>, slot: Option<&UndoSlot>) -> (Vec<Stored>, Vec<String>) {
        let mut kept = Vec::with_capacity(candidate.len());
        let mut dropped = Vec::new();
        let mut listed = 0;
        for stored in candidate {
            let keep = if self.restoring {
                true
            } else if stored.deleted {
                slot.is_some_and(|slot| slot.holds(&stored.id)) || self.is_pinned(&stored.id)
            } else {
                listed += 1;
                listed <= HISTORY_LIMIT || self.is_pinned(&stored.id)
            };
            if keep {
                kept.push(stored);
            } else {
                dropped.push(stored.id);
            }
        }
        (kept, dropped)
    }

    /// 先写临时文件再改名，写到一半断电也不会留下半份索引。
    fn save(&self, entries: &[Stored]) -> Result<(), HistoryError> {
        let index = Index {
            format_version: FORMAT_VERSION,
            entries: entries.to_vec(),
            preserved: self.preserved.clone(),
        };
        let path = self.dir.join(INDEX_FILE);
        let tmp = path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(&index).map_err(io::Error::other)?;
        fs::write(&tmp, bytes)
            .and_then(|()| fs::rename(&tmp, &path))
            .map_err(|e| {
                let _ = fs::remove_file(&tmp);
                HistoryError::Io(e)
            })
    }
}
