//! 可撤销删除：单删、多选与清理未收藏共用一份批次（单槽）。
//!
//! 槽里只有凭据、条目 id 与截止时间，不复制文件，也不跨进程：条目留在索引原位置、标为已删除，
//! 槽是它们的回收豁免。撤销把仍在槽里的条目转回可见，再按既有排名裁剪一次；忘记或到期后按
//! 定删处理（还钉着的留到关钉）。强退后凭据失效，下次启动兑现已持久化的删除。

use std::collections::HashSet;
use std::time::{Duration, Instant};

use serde::Serialize;
use ts_rs::TS;

use super::{CaptureHistory, HistoryError};

/// 删除后可撤销的时长。到期判定用单调时钟。
pub const UNDO_WINDOW: Duration = Duration::from_millis(8000);

/// 进程内的撤销槽。
#[derive(Debug, Clone)]
pub(super) struct UndoSlot {
    token: String,
    ids: Vec<String>,
    deadline: Instant,
}

impl UndoSlot {
    pub(super) fn token(&self) -> &str {
        &self.token
    }

    pub(super) fn holds(&self, id: &str) -> bool {
        self.ids.iter().any(|held| held == id)
    }

    pub(super) fn expired(&self, now: Instant) -> bool {
        now >= self.deadline
    }
}

/// 一次删除的回执。没有删到任何条目时 `removed_ids` 为空、`token` 与 `expires_at_ms` 为 `null`，
/// 上一批的撤销不受影响。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeleteReceipt {
    pub removed_ids: Vec<String>,
    pub count: usize,
    /// 撤销凭据（后端生成，不含路径，不跨进程）。
    pub token: Option<String>,
    /// 撤销到期的时刻（Unix 毫秒），供界面对齐倒计时；是否到期由后端判定。
    #[ts(type = "number | null")]
    pub expires_at_ms: Option<i64>,
}

impl DeleteReceipt {
    fn nothing() -> Self {
        Self {
            removed_ids: Vec::new(),
            count: 0,
            token: None,
            expires_at_ms: None,
        }
    }
}

/// 一次撤销的回执：恢复列出的条目，以及因恢复后超出张数被裁掉的条目。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UndoReceipt {
    pub restored_ids: Vec<String>,
    pub clipped_ids: Vec<String>,
}

impl CaptureHistory {
    /// 删除 `ids` 里仍列出的截图，成为最近一批可撤销的删除。重复与已不在列表里的 id 忽略。
    /// 删到了条目时，上一批在同一次提交里定删，新批装进槽；提交失败时上一批仍可撤销。
    pub fn delete_captures(&mut self, ids: &[String]) -> Result<DeleteReceipt, HistoryError> {
        self.delete_batch(ids, |_| true)
    }

    /// 清理未收藏：删除 `checked` 里的截图，但只删版本仍是核对时那一版、没有收藏进行中的
    /// （`checked` 是 `(id, 核对时的条目版本)`，版本见 [`super::HistorySnapshot`]）。核对之后新截的
    /// 图不在 `checked` 里，不会被顺带删除。
    pub fn delete_checked(
        &mut self,
        checked: &[(String, u64)],
    ) -> Result<DeleteReceipt, HistoryError> {
        let ids: Vec<String> = checked.iter().map(|(id, _)| id.clone()).collect();
        let versions: std::collections::HashMap<&str, u64> = checked
            .iter()
            .map(|(id, version)| (id.as_str(), *version))
            .collect();
        let current = self.entry_revisions.clone();
        let collecting: HashSet<String> = ids
            .iter()
            .filter(|id| self.is_collecting(id))
            .cloned()
            .collect();
        self.delete_batch(&ids, |id| {
            !collecting.contains(id) && current.get(id) == versions.get(id)
        })
    }

    fn delete_batch(
        &mut self,
        ids: &[String],
        eligible: impl Fn(&str) -> bool,
    ) -> Result<DeleteReceipt, HistoryError> {
        let mut seen = HashSet::new();
        let mut candidate = self.entries.clone();
        let mut removed = Vec::new();
        for id in ids {
            if !seen.insert(id.as_str()) || !eligible(id) {
                continue;
            }
            if let Some(stored) = candidate.iter_mut().find(|s| &s.id == id && !s.deleted) {
                stored.deleted = true;
                removed.push(id.clone());
            }
        }
        if removed.is_empty() {
            return Ok(DeleteReceipt::nothing());
        }
        let now = (self.clock)();
        let slot = UndoSlot {
            token: uuid::Uuid::new_v4().simple().to_string(),
            ids: removed.clone(),
            deadline: now + self.undo_window,
        };
        let token = slot.token.clone();
        self.commit(candidate, Some(slot))?;
        Ok(DeleteReceipt {
            count: removed.len(),
            removed_ids: removed,
            token: Some(token),
            expires_at_ms: Some(crate::library::now_ms() + self.undo_window.as_millis() as i64),
        })
    }

    /// 撤销凭据为 `token` 的那批删除。只有它仍是最近一批且没到期时才撤销，否则得到
    /// [`HistoryError::UndoExpired`]（到期的槽同时按定删处理）。写不进索引时槽保持原样，未到期可再撤销。
    pub fn undo_delete(&mut self, token: &str) -> Result<UndoReceipt, HistoryError> {
        let now = (self.clock)();
        let Some(slot) = self.undo.clone().filter(|slot| slot.token == token) else {
            return Err(HistoryError::UndoExpired);
        };
        if slot.expired(now) {
            let _ = self.commit(self.entries.clone(), None);
            return Err(HistoryError::UndoExpired);
        }
        let mut candidate = self.entries.clone();
        let mut restored = Vec::new();
        for stored in &mut candidate {
            if stored.deleted && slot.holds(&stored.id) {
                stored.deleted = false;
                restored.push(stored.id.clone());
            }
        }
        let listed: HashSet<String> = candidate
            .iter()
            .filter(|s| !s.deleted)
            .map(|s| s.id.clone())
            .collect();
        let dropped = self.commit(candidate, None)?;
        let clipped: Vec<String> = dropped
            .into_iter()
            .filter(|id| listed.contains(id))
            .collect();
        restored.retain(|id| !clipped.contains(id));
        Ok(UndoReceipt {
            restored_ids: restored,
            clipped_ids: clipped,
        })
    }

    /// 撤销提示关掉了：放掉凭据为 `token` 的那批，按定删处理（还钉着的留到关钉）。不是最近一批、
    /// 已到期或已忘记时什么都不做。返回是否回收了条目。
    pub fn forget_undo(&mut self, token: &str) -> Result<bool, HistoryError> {
        if self.undo.as_ref().is_none_or(|slot| slot.token != token) {
            return Ok(false);
        }
        Ok(!self.commit(self.entries.clone(), None)?.is_empty())
    }

    /// 到期的槽按定删处理（定时器与每次提交都会做；这里给不需要别的改动的调用方）。
    /// 返回是否回收了条目。
    pub fn expire_undo(&mut self) -> Result<bool, HistoryError> {
        let now = (self.clock)();
        if self.undo.as_ref().is_none_or(|slot| !slot.expired(now)) {
            return Ok(false);
        }
        Ok(!self.commit(self.entries.clone(), None)?.is_empty())
    }
}
