//! 列表每次读都按资料库事实投影收藏状态（读时对账）。
//!
//! 历史里的 `collected` 只是候选，回收、永久删除、取消登记、离线或安全模式都不改它，这样从
//! 回收站还原、重新登记后可以重新显示。读列表时：短锁拷贝条目与历史修订号 → 放锁 → 在会话的
//! 当前视角下用工作区快照一次批量核对全部候选（每个资料库读一次清单，不逐图开库）→ 在可见性
//! 许可里复核视角与历史修订号，过期就重读。

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{CaptureEntry, CaptureHistory, CollectedCapture};
use crate::WorkspaceSession;
use crate::session::WorkspaceLensError;

/// 一张截图按资料库事实的收藏状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum CollectionState {
    /// 至少一个已登记、可用、没在回收站、此刻可见的参考图。
    Collected,
    /// 收藏成的参考图都已回收、永久删除或取消登记，或者从没收藏过。
    Uncollected,
    /// 有引用此刻核对不了（资料库离线、读不出、被安全模式遮蔽）：不当作已收藏，也不当作没有。
    Unavailable,
}

/// 一个收藏引用在资料库里的事实。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CollectionFact {
    /// 可以查看；`order` 是资料库的登记顺序。
    Live { order: usize },
    /// 在回收站、已永久删除、资料库已取消登记。
    Gone,
    /// 资料库离线或读不出、图被遮蔽：核对不了。
    Unavailable,
}

/// 截图历史某一刻的列表与修订号，读时对账在锁外用它。
#[derive(Debug, Clone)]
pub struct HistorySnapshot {
    revision: u64,
    /// 列出的条目（原始收藏候选）与各自的版本。
    entries: Vec<(CaptureEntry, u64)>,
}

/// 按资料库事实投影后的列表。
#[derive(Debug, Clone)]
pub struct ReconciledHistory {
    pub entries: Vec<CaptureEntry>,
    versions: Vec<u64>,
}

impl ReconciledHistory {
    /// 确定未收藏的条目与核对时的版本，交给 [`CaptureHistory::delete_checked`]。
    /// 核对不了的（[`CollectionState::Unavailable`]）不在其中。
    pub fn uncollected(&self) -> Vec<(String, u64)> {
        self.entries
            .iter()
            .zip(&self.versions)
            .filter(|(entry, _)| entry.collection_state == CollectionState::Uncollected)
            .map(|(entry, version)| (entry.id.clone(), *version))
            .collect()
    }
}

impl CaptureHistory {
    /// 此刻列出的条目与修订号。
    pub fn snapshot(&self) -> HistorySnapshot {
        HistorySnapshot {
            revision: self.revision,
            entries: self
                .entries
                .iter()
                .filter(|s| !s.deleted)
                .map(|s| {
                    let version = self.entry_revisions.get(&s.id).copied().unwrap_or(0);
                    (self.view(s), version)
                })
                .collect(),
        }
    }

    /// 可见内容的修订号：条目、撤销槽或钉住状态变了就前进。
    pub fn revision(&self) -> u64 {
        self.revision
    }
}

impl HistorySnapshot {
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// 列出的条目（收藏状态未核对）与各自的版本。
    pub fn entries(&self) -> &[(CaptureEntry, u64)] {
        &self.entries
    }

    /// 全部收藏候选，去重，按出现的先后。
    pub fn candidates(&self) -> Vec<CollectedCapture> {
        let mut seen = HashSet::new();
        self.entries
            .iter()
            .flat_map(|(entry, _)| &entry.collected)
            .filter(|reference| seen.insert(*reference))
            .cloned()
            .collect()
    }

    /// 按 `facts` 投影；没有事实的候选按核对不了处理。
    pub fn project(&self, facts: &HashMap<CollectedCapture, CollectionFact>) -> ReconciledHistory {
        let entries = self
            .entries
            .iter()
            .map(|(raw, _)| {
                let mut live: Vec<(usize, CollectedCapture)> = Vec::new();
                let mut unavailable = false;
                for reference in &raw.collected {
                    match facts.get(reference) {
                        Some(CollectionFact::Live { order }) => {
                            live.push((*order, reference.clone()));
                        }
                        Some(CollectionFact::Gone) => {}
                        Some(CollectionFact::Unavailable) | None => unavailable = true,
                    }
                }
                live.sort_by_key(|(order, _)| *order);
                let collection_state = if !live.is_empty() {
                    CollectionState::Collected
                } else if unavailable {
                    CollectionState::Unavailable
                } else {
                    CollectionState::Uncollected
                };
                CaptureEntry {
                    collected: live.into_iter().map(|(_, reference)| reference).collect(),
                    collection_state,
                    ..raw.clone()
                }
            })
            .collect();
        ReconciledHistory {
            entries,
            versions: self.entries.iter().map(|(_, version)| *version).collect(),
        }
    }
}

/// 读时对账的重试次数：每次都过期时按核对不了交付，列表照样可用。
const ATTEMPTS: usize = 3;

/// 按资料库事实读截图历史的列表（读时对账，见模块说明）。
///
/// 取锁：历史只在短锁里拷贝；资料库事实经会话的当前视角（登记表 → 统一标签目录 → 工作区）取，
/// 期间不持历史锁；最后在可见性许可里短取历史锁复核修订号（与截图提交的 许可 → 历史 顺序相同）。
/// 资料库那边读不出时，有候选的条目按 [`CollectionState::Unavailable`] 交付，不让整个列表失败。
pub fn reconcile(session: &WorkspaceSession, history: &Mutex<CaptureHistory>) -> ReconciledHistory {
    let read = || history.lock().unwrap_or_else(|e| e.into_inner());
    let mut last = None;
    for _ in 0..ATTEMPTS {
        let snapshot = read().snapshot();
        let candidates = snapshot.candidates();
        if candidates.is_empty() {
            return snapshot.project(&HashMap::new());
        }
        let grant = session.grant();
        let facts = session.with_current_lens(
            WorkspaceLensError::LensStale,
            |workspace, device, catalog, safe| {
                workspace.collection_facts(device, catalog, &candidates, safe)
            },
        );
        let facts: HashMap<CollectedCapture, CollectionFact> = match facts {
            Ok(facts) => candidates.iter().cloned().zip(facts).collect(),
            Err(WorkspaceLensError::LensStale(_) | WorkspaceLensError::CursorExpired) => {
                last = Some(snapshot);
                continue;
            }
            Err(_) => HashMap::new(),
        };
        let fresh = session.with_visibility(|permit| {
            permit.confirm(&grant).is_ok() && read().revision() == snapshot.revision()
        });
        if fresh {
            return snapshot.project(&facts);
        }
        last = Some(snapshot);
    }
    last.unwrap_or_else(|| read().snapshot())
        .project(&HashMap::new())
}
