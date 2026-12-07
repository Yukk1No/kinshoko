//! 截图收藏的回执（#149）：一次用户动作一个 `requestId`，回执按请求去重后的顺序逐项说明结果。
//!
//! 内容已写进图库后的失败（历史关联、参考组改连、定义发布、记忆）不再当作“什么也没存”，
//! 而是随回执作为警告公开；这些后续没有可恢复地登记完的项不给换位置用的 `placementId`。
//! 经当前安全视角看不到的结果按受保护回执处理：整批成功项都不给参考图身份与所在文件夹，
//! 不能借逐项 ID 或数量相减认出被隐藏的参考图。

use std::collections::VecDeque;
use std::sync::{Condvar, Mutex};

use serde::Serialize;
use ts_rs::TS;

use super::{CollectedCapture, CollectedItem, HistoryError};
use crate::SaveMemory;
use crate::error_projection::{ErrorKind, Failure};
use crate::library::{FolderRef, SaveDestination};

/// 回执里写出的实际位置：图库名称与文件夹路径（逐级名称；未归类为空）。取自提交时的目标。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PlaceLabelParts {
    pub library: String,
    pub folders: Vec<String>,
}

/// 一张截图的收藏结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "status", rename_all = "camelCase")]
#[ts(export)]
pub enum CaptureCollectItem {
    /// 新建了参考图。
    #[serde(rename_all = "camelCase")]
    Imported {
        capture_id: String,
        reference: Option<CollectedCapture>,
        /// 换位置用的凭据；后续还没登记完时为空。
        placement_id: Option<String>,
        /// 参考图此刻所在的文件夹（合并到已有图时可能不只是这次的目标）。
        folders: Vec<FolderRef>,
    },
    /// 合并到图库里已有的同一内容。
    #[serde(rename_all = "camelCase")]
    Merged {
        capture_id: String,
        reference: Option<CollectedCapture>,
        placement_id: Option<String>,
        folders: Vec<FolderRef>,
    },
    /// 已经收下，但当前安全视角下不给细节。
    #[serde(rename_all = "camelCase")]
    Protected {
        capture_id: String,
        placement_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Failed {
        capture_id: String,
        #[ts(as = "ErrorKind")]
        error: Failure,
    },
    /// 取消或没轮到，什么也没写，可以重试。
    #[serde(rename_all = "camelCase")]
    Skipped { capture_id: String },
}

/// 一次成批收藏的回执。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CaptureCollectReceipt {
    pub request_id: String,
    /// 实际写入的目标（直存时为后端解析出的位置）。
    pub destination: SaveDestination,
    pub place_label_parts: PlaceLabelParts,
    pub items: Vec<CaptureCollectItem>,
    /// 内容已提交后的非致命失败。
    #[ts(as = "Vec<ErrorKind>")]
    pub warnings: Vec<Failure>,
    /// 这次收藏写了截图收藏的记忆时，写后的全部记忆。
    pub memory: Option<SaveMemory>,
    /// 有结果经当前安全视角看不到：成功项都只给受保护的摘要。
    pub private_summary: bool,
}

/// 组装回执所需的一项事实。
pub struct ReceiptItem {
    pub item: CollectedItem,
    /// 后续阶段（历史关联、改连、放置登记）都完成了：可以给 `placementId`。
    pub ready: bool,
}

impl CaptureCollectReceipt {
    /// `view` 经当前安全视角读参考图所在的文件夹；看不到时为 `None`。
    pub fn assemble(
        request_id: String,
        destination: SaveDestination,
        place_label_parts: PlaceLabelParts,
        items: Vec<ReceiptItem>,
        view: impl Fn(&CollectedCapture) -> Option<Vec<FolderRef>>,
    ) -> Self {
        let views: Vec<Option<Vec<FolderRef>>> = items
            .iter()
            .map(|entry| match &entry.item {
                CollectedItem::Collected { collected, .. } => view(collected),
                _ => Some(Vec::new()),
            })
            .collect();
        let private_summary = views.iter().any(Option::is_none);
        let items = items
            .into_iter()
            .zip(views)
            .map(|(entry, folders)| project(entry, folders, private_summary))
            .collect();
        Self {
            request_id,
            destination,
            place_label_parts,
            items,
            warnings: Vec::new(),
            memory: None,
            private_summary,
        }
    }
}

fn project(entry: ReceiptItem, folders: Option<Vec<FolderRef>>, private: bool) -> CaptureCollectItem {
    match entry.item {
        CollectedItem::Collected {
            capture_id,
            collected,
            created,
            placement_id,
        } => {
            let placement_id = entry.ready.then_some(placement_id);
            match folders {
                Some(folders) if !private => {
                    let reference = Some(collected);
                    if created {
                        CaptureCollectItem::Imported {
                            capture_id,
                            reference,
                            placement_id,
                            folders,
                        }
                    } else {
                        CaptureCollectItem::Merged {
                            capture_id,
                            reference,
                            placement_id,
                            folders,
                        }
                    }
                }
                _ => CaptureCollectItem::Protected {
                    capture_id,
                    placement_id,
                },
            }
        }
        CollectedItem::Failed { capture_id, error } => CaptureCollectItem::Failed {
            capture_id,
            error: Failure::project(error),
        },
        CollectedItem::Skipped { capture_id } => CaptureCollectItem::Skipped { capture_id },
    }
}

/// 同一次收藏的重试只执行一次：进行中的重试等它结束，完成的直接拿回同一份回执。
/// 进程内保留最近的若干份；动作失败（整批没开始）时不留，可以用同一 `requestId` 重来。
#[derive(Default)]
pub struct CollectLedger {
    state: Mutex<VecDeque<(String, LedgerKey, Option<CaptureCollectReceipt>)>>,
    settled: Condvar,
}

/// 一次收藏请求的参数：同一 `requestId` 换了截图或目标时拒绝。
pub type LedgerKey = (Vec<String>, Option<SaveDestination>);

const KEPT: usize = 64;

/// 认领的结果。
pub enum CollectLedgerClaim<'a> {
    /// 由调用方执行；结束时交回执（[`CollectLedgerRun::finish`]），丢弃即放弃。
    Run(CollectLedgerRun<'a>),
    /// 同一请求已经完成。
    Done(Box<CaptureCollectReceipt>),
}

pub struct CollectLedgerRun<'a> {
    ledger: &'a CollectLedger,
    request_id: String,
    finished: bool,
}

impl CollectLedger {
    pub fn claim(
        &self,
        request_id: &str,
        key: LedgerKey,
    ) -> Result<CollectLedgerClaim<'_>, HistoryError> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            match state.iter().find(|(id, ..)| id == request_id) {
                None => break,
                Some((_, known, _)) if *known != key => return Err(HistoryError::RequestReused),
                Some((.., Some(receipt))) => {
                    return Ok(CollectLedgerClaim::Done(Box::new(receipt.clone())));
                }
                Some((.., None)) => {
                    state = self
                        .settled
                        .wait(state)
                        .unwrap_or_else(|e| e.into_inner());
                }
            }
        }
        state.push_back((request_id.to_owned(), key, None));
        while state.len() > KEPT {
            match state.iter().position(|(.., done)| done.is_some()) {
                Some(oldest) => {
                    state.remove(oldest);
                }
                None => break,
            }
        }
        Ok(CollectLedgerClaim::Run(CollectLedgerRun {
            ledger: self,
            request_id: request_id.to_owned(),
            finished: false,
        }))
    }
}

impl CollectLedgerRun<'_> {
    pub fn finish(mut self, receipt: &CaptureCollectReceipt) {
        let mut state = self.ledger.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(slot) = state.iter_mut().find(|(id, ..)| *id == self.request_id) {
            slot.2 = Some(receipt.clone());
        }
        self.finished = true;
        self.ledger.settled.notify_all();
    }
}

impl Drop for CollectLedgerRun<'_> {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        let mut state = self.ledger.state.lock().unwrap_or_else(|e| e.into_inner());
        state.retain(|(id, _, done)| *id != self.request_id || done.is_some());
        self.ledger.settled.notify_all();
    }
}
