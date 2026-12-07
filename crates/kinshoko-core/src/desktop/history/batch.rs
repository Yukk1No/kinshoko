//! 成批收藏截图（#149）：短锁取租约 → 锁外一次普通导入 → 按自己的路径表逐项归因 → 一次历史提交。
//!
//! 只有存成可用活图的 `Imported` / `Merged` 算收藏成功。回收站里的同一内容（含普通文件合并进
//! 回收站里的图）照旧留在回收站，这一项按“资料库没有收下”失败；读取失败保留导入给的原因；
//! 取消或没轮到的项单列为跳过，可以重试。

use std::collections::HashMap;
use std::path::PathBuf;

use super::collect::CollectedCaptureDraft;
use super::{CaptureCollection, CaptureHistory, CollectedCapture, HistoryError};
use crate::Library;
use crate::library::{CollectPlacement, Error as LibraryError, ImportOutcome, SaveDestination};
use crate::library::{ImportItem, ImportSource};

/// 一批要收藏的截图：按请求顺序去重，各自持有原文件的租约。
#[derive(Debug)]
pub struct CaptureBatch {
    order: Vec<String>,
    prepared: Vec<CaptureCollection>,
}

/// 一项收藏的结果。
#[derive(Debug)]
pub enum CollectedItem {
    Collected {
        capture_id: String,
        collected: CollectedCapture,
        /// 这次新建了参考图；否则合并到资料库里已有的同一内容。
        created: bool,
        /// 与图库写入同一事务登记的放置。
        placement_id: String,
    },
    Failed {
        capture_id: String,
        error: HistoryError,
    },
    /// 取消或没轮到：什么也没写，可以重试。
    Skipped { capture_id: String },
}

impl CollectedItem {
    pub fn capture_id(&self) -> &str {
        match self {
            Self::Collected { capture_id, .. }
            | Self::Failed { capture_id, .. }
            | Self::Skipped { capture_id } => capture_id,
        }
    }
}

/// 导入已结束、等待一次历史提交的一批。
#[derive(Debug)]
pub struct CollectedBatch {
    items: Vec<CollectedItem>,
    drafts: Vec<CollectedCaptureDraft>,
}

impl CollectedBatch {
    pub fn items(&self) -> &[CollectedItem] {
        &self.items
    }
}

impl CaptureHistory {
    /// 在历史的短锁里为 `ids` 取租约与尺寸（重复的只算一次）。不在历史里的项直接失败。
    pub fn prepare_collect_batch(&mut self, ids: &[String]) -> (CaptureBatch, Vec<CollectedItem>) {
        let mut order = Vec::new();
        let mut prepared = Vec::new();
        let mut unknown = Vec::new();
        for id in ids {
            if order.contains(id) {
                continue;
            }
            order.push(id.clone());
            match self.prepare_collect(id) {
                Ok(collection) => prepared.push(collection),
                Err(error) => unknown.push(CollectedItem::Failed {
                    capture_id: id.clone(),
                    error,
                }),
            }
        }
        (CaptureBatch { order, prepared }, unknown)
    }

    /// 把导入完的一批记进历史：一次提交。已被删掉或淘汰的条目不复活，它的图库内容照样如实回执。
    /// 提交失败时图库内容已经写入：结果照常返回，失败另给，由调用方作为后续警告公开。
    pub fn finish_collect_batch(
        &mut self,
        batch: CollectedBatch,
    ) -> (Vec<CollectedItem>, Option<HistoryError>) {
        let mut candidate = self.entries.clone();
        let mut changed = false;
        for draft in &batch.drafts {
            let id = draft.capture_id();
            if draft.path() != self.path_of(id) {
                continue;
            }
            if let Some(stored) = candidate.iter_mut().find(|s| s.id == id)
                && !stored.collected.contains(draft.collected())
            {
                stored.collected.push(draft.collected().clone());
                changed = true;
            }
        }
        let failure = if changed {
            self.commit(candidate, self.undo.clone()).err()
        } else {
            None
        };
        // Dropping the drafts here releases the batch's file retention.
        drop(batch.drafts);
        (batch.items, failure)
    }
}

impl CaptureBatch {
    pub fn is_empty(&self) -> bool {
        self.prepared.is_empty()
    }

    /// 请求去重后的顺序（含不在历史里的项）。
    pub fn order(&self) -> &[String] {
        &self.order
    }

    /// 锁外导入到固定的 `destination`：一次普通导入，同一事务登记每项放置（`request_id`）。
    /// 目标在开始前就失效时整批失败，返回目标自己的错误。
    pub fn import(
        self,
        library: &Library,
        destination: &SaveDestination,
        request_id: &str,
    ) -> Result<CollectedBatch, LibraryError> {
        let placements: Vec<String> = self
            .prepared
            .iter()
            .map(|_| uuid::Uuid::new_v4().simple().to_string())
            .collect();
        let paths: Vec<PathBuf> = self
            .prepared
            .iter()
            .map(|c| c.path().to_path_buf())
            .collect();
        let mut items: HashMap<String, CollectedItem> = HashMap::new();
        let mut drafts = Vec::new();
        if !paths.is_empty() {
            let placement = CollectPlacement::new(
                request_id,
                paths
                    .iter()
                    .map(PathBuf::as_path)
                    .zip(placements.iter().cloned()),
            );
            let report = library
                .import_placed(
                    ImportSource {
                        paths: paths.clone(),
                    },
                    destination,
                    placement,
                )?
                .wait();
            // 按后端自己的“路径 → 截图”表归因，不按返回数组的下标。
            // 同一 `requestId` 重放（例如重启后重试）时，放置记录保留第一次的凭据与“这次新建”。
            let stored: HashMap<String, (String, bool)> = library
                .collect_placements(request_id)
                .unwrap_or_default()
                .into_iter()
                .map(|row| (row.location, (row.placement_id, row.created)))
                .collect();
            let mut outcomes: HashMap<PathBuf, ImportOutcome> = report
                .items
                .into_iter()
                .map(|ImportItem { path, outcome }| (normalized(&path), outcome))
                .collect();
            for (collection, placement_id) in self.prepared.into_iter().zip(placements) {
                let capture_id = collection.capture_id().to_owned();
                let item = match outcomes.remove(&normalized(collection.path())) {
                    None => CollectedItem::Skipped {
                        capture_id: capture_id.clone(),
                    },
                    Some(outcome) => match accepted(library, outcome) {
                        Ok((image_id, created)) => {
                            let (placement_id, created) = stored
                                .get(&CollectPlacement::location_of(collection.path()))
                                .cloned()
                                .unwrap_or((placement_id, created));
                            let collected = CollectedCapture {
                                library_id: library.info().id.clone(),
                                image_id,
                            };
                            drafts.push(collection.draft(collected.clone()));
                            CollectedItem::Collected {
                                capture_id: capture_id.clone(),
                                collected,
                                created,
                                placement_id,
                            }
                        }
                        Err(error) => CollectedItem::Failed {
                            capture_id: capture_id.clone(),
                            error,
                        },
                    },
                };
                items.insert(capture_id, item);
            }
        }
        let items = self
            .order
            .iter()
            .filter_map(|id| items.remove(id))
            .collect();
        Ok(CollectedBatch { items, drafts })
    }
}

fn normalized(path: &std::path::Path) -> PathBuf {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

/// 这一项算不算收藏成功：只有存成可用活图的 `Imported` / `Merged`。返回参考图与是否新建。
pub(super) fn accepted(
    library: &Library,
    outcome: ImportOutcome,
) -> Result<(String, bool), HistoryError> {
    let (image_id, created) = match outcome {
        ImportOutcome::Imported { image_id } => (image_id, true),
        ImportOutcome::Merged { image_id } => (image_id, false),
        ImportOutcome::ReadFailed { reason } => {
            return Err(HistoryError::Collect(Box::new(reason)));
        }
        // 回收站里的同一内容保持删除状态；其余（Eagle 专用结果、空文件、不认识的格式）没收下。
        _ => return Err(HistoryError::NotAccepted),
    };
    match library.is_live_image(&image_id) {
        Ok(true) => Ok((image_id, created)),
        _ => Err(HistoryError::NotAccepted),
    }
}
