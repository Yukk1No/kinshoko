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
use crate::library::{
    CollectPlacement, Error as LibraryError, ImportOutcome, PlacementRecord, SaveDestination,
};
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
    fn collected(
        &mut self,
        library: &Library,
        collection: CaptureCollection,
        image_id: String,
        created: bool,
        placement_id: String,
    ) {
        let collected = CollectedCapture {
            library_id: library.info().id.clone(),
            image_id,
        };
        self.items.push(CollectedItem::Collected {
            capture_id: collection.capture_id().to_owned(),
            collected: collected.clone(),
            created,
            placement_id,
        });
        self.drafts.push(collection.draft(collected));
    }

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
        let mut batch = CollectedBatch {
            items: Vec::new(),
            drafts: Vec::new(),
        };
        if self.prepared.is_empty() {
            return Ok(batch);
        }

        let stored = placements_by_location(library, request_id)?;
        if !stored.is_empty() {
            library.validate_destination(destination)?;
        }
        let mut pending = Vec::new();
        for collection in self.prepared {
            let location = CollectPlacement::location_of(collection.path());
            if let Some(row) = stored.get(&location) {
                if row.folder_id != destination.folder_id {
                    batch.items.push(CollectedItem::Failed {
                        capture_id: collection.capture_id().to_owned(),
                        error: HistoryError::RequestReused,
                    });
                    continue;
                }
                if library.is_live_image(&row.image_id)? {
                    batch.collected(
                        library,
                        collection,
                        row.image_id.clone(),
                        row.created,
                        row.placement_id.clone(),
                    );
                    continue;
                }
            }
            pending.push((collection, uuid::Uuid::new_v4().simple().to_string()));
        }

        if !pending.is_empty() {
            let placement = CollectPlacement::new(
                request_id,
                pending.iter().map(|(c, id)| (c.path(), id.clone())),
            );
            let paths = pending
                .iter()
                .map(|(c, _)| c.path().to_path_buf())
                .collect();
            let report = library
                .import_placed(ImportSource { paths }, destination, placement)?
                .wait();
            // Another importer can have recorded the same request between the read and commit.
            let committed = placements_by_location(library, request_id).unwrap_or_default();
            let mut outcomes: HashMap<PathBuf, ImportOutcome> = report
                .items
                .into_iter()
                .map(|ImportItem { path, outcome }| (normalized(&path), outcome))
                .collect();
            for (collection, placement_id) in pending {
                let capture_id = collection.capture_id().to_owned();
                match outcomes
                    .remove(&normalized(collection.path()))
                    .map(|outcome| accepted(library, outcome))
                {
                    Some(Ok((image_id, created))) => {
                        let (placement_id, created) = committed
                            .get(&CollectPlacement::location_of(collection.path()))
                            .filter(|row| {
                                row.image_id == image_id && row.folder_id == destination.folder_id
                            })
                            .map_or((placement_id, created), |row| {
                                (row.placement_id.clone(), row.created)
                            });
                        batch.collected(library, collection, image_id, created, placement_id);
                    }
                    Some(Err(error)) => batch
                        .items
                        .push(CollectedItem::Failed { capture_id, error }),
                    None => batch.items.push(CollectedItem::Skipped { capture_id }),
                }
            }
        }
        batch
            .items
            .sort_by_key(|item| self.order.iter().position(|id| id == item.capture_id()));
        Ok(batch)
    }
}

fn placements_by_location(
    library: &Library,
    request_id: &str,
) -> Result<HashMap<String, PlacementRecord>, LibraryError> {
    Ok(library
        .collect_placements(request_id)?
        .into_iter()
        .map(|row| (row.location.clone(), row))
        .collect())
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
