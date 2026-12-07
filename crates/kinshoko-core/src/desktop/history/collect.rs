//! 截图原文件的租约与收藏：读图、复制、导入在历史的短锁里取租约，之后在锁外用。

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};

use super::{CaptureHistory, CollectedCapture, HistoryError};
use crate::Library;
use crate::desktop::{PinContent, SavedPin};
use crate::library::ImportSource;

/// 一张截图原文件的租约：读图、生成派生图或导入时在历史的短锁里取，之后在锁外用。
/// 同一 id 的租约共用一个 `Arc`；条目在租约期间被定删或超龄丢弃时，最后一个租约放下时删除文件。
#[derive(Debug, Clone)]
pub struct CaptureLease {
    capture_id: String,
    file: Arc<CaptureFile>,
}

impl CaptureLease {
    pub fn capture_id(&self) -> &str {
        &self.capture_id
    }

    /// 原文件的位置；租约在手时文件不会被历史删除。
    pub fn path(&self) -> &Path {
        &self.file.path
    }
}

#[derive(Debug)]
pub(super) struct CaptureFile {
    pub(super) capture_id: String,
    pub(super) path: std::path::PathBuf,
    pub(super) discarded: AtomicBool,
}

impl Drop for CaptureFile {
    fn drop(&mut self) {
        if self.discarded.load(Ordering::SeqCst) {
            // A failed removal leaves a stray for the next startup, as with normal eviction.
            let _ = fs::remove_file(&self.path);
            if let Some(captures) = self.path.parent() {
                super::thumbs::remove_capture_thumbs(captures, &self.capture_id);
            }
        }
    }
}

/// 收藏进行中的标记：清理未收藏时跳过这些条目（与读图租约分开，读图不挡清理）。
#[derive(Debug)]
pub(super) struct Collecting;

/// A screenshot retained for one collection, independently of visible desktop pins.
/// Import may decode and copy the complete image; run it outside the history mutex.
#[derive(Debug)]
pub struct CaptureCollection {
    lease: CaptureLease,
    width: u32,
    height: u32,
    _collecting: Arc<Collecting>,
}

/// A completed import awaiting a short history update.
#[derive(Debug)]
pub struct CollectedCaptureDraft {
    source: CaptureCollection,
    collected: CollectedCapture,
}

impl CaptureCollection {
    /// Import the retained PNG through the ordinary library entrance, with no history access.
    /// Failure or abandonment releases this request's file retention automatically.
    pub fn import(self, library: &Library) -> Result<CollectedCaptureDraft, HistoryError> {
        let report = library
            .import(ImportSource {
                paths: vec![self.lease.path().to_path_buf()],
            })
            .wait();
        let outcome = report
            .items
            .into_iter()
            .next()
            .map(|item| item.outcome)
            .ok_or(HistoryError::NotAccepted)?;
        // 回收站里的同一内容不算收下（#149）：只有存成可用活图的新建或合并成功。
        let (image_id, _created) = super::batch::accepted(library, outcome)?;
        let collected = CollectedCapture {
            library_id: library.info().id.clone(),
            image_id,
        };
        Ok(self.draft(collected))
    }

    pub fn capture_id(&self) -> &str {
        &self.lease.capture_id
    }

    pub fn path(&self) -> &Path {
        self.lease.path()
    }

    pub(super) fn draft(self, collected: CollectedCapture) -> CollectedCaptureDraft {
        CollectedCaptureDraft {
            source: self,
            collected,
        }
    }
}

impl CollectedCaptureDraft {
    pub fn capture_id(&self) -> &str {
        &self.source.lease.capture_id
    }

    pub fn path(&self) -> &Path {
        self.source.lease.path()
    }

    pub fn collected(&self) -> &CollectedCapture {
        &self.collected
    }
}

impl CaptureHistory {
    /// 收藏：把截图经资料库的普通导入入口存为参考图（技术路线：剪贴板与收藏截图都是
    /// 普通文件来源），等导入完成后记下成为了哪张参考图。导入事件照常推送给界面。
    ///
    /// 原文件按字节收进资料库、从不重编码，截取时的显示器配置文件随文件保留。
    /// 同一截图再次收藏时，资料库按内容去重，得到同一张参考图。
    /// 此便利方法会等待完整导入。持锁调用方应拆成 prepare_collect、锁外 import、finish_collect。
    pub fn collect(
        &mut self,
        id: &str,
        library: &Library,
    ) -> Result<CollectedCapture, HistoryError> {
        let collected = self.prepare_collect(id)?.import(library)?;
        self.finish_collect(collected)
    }

    /// 取截图原文件的租约（读图、复制、生成派生图）。在历史里的条目都能取，包括撤销槽里的与
    /// 定删后仍钉着的；不在历史中时为 `None`。
    pub fn lease(&mut self, id: &str) -> Option<CaptureLease> {
        if !self.entries.iter().any(|s| s.id == id) {
            return None;
        }
        self.leases.retain(|_, file| file.strong_count() != 0);
        let file = match self.leases.get(id).and_then(Weak::upgrade) {
            Some(file) => file,
            None => {
                let file = Arc::new(CaptureFile {
                    capture_id: id.to_owned(),
                    path: self.path_of(id),
                    discarded: AtomicBool::new(false),
                });
                self.leases.insert(id.to_owned(), Arc::downgrade(&file));
                file
            }
        };
        Some(CaptureLease {
            capture_id: id.to_owned(),
            file,
        })
    }

    /// Fix dimensions and retain the PNG in a short history update.
    /// Deletion/eviction may hide the entry while this request is importing.
    pub fn prepare_collect(&mut self, id: &str) -> Result<CaptureCollection, HistoryError> {
        let entry = self.entry(id).ok_or(HistoryError::Unknown)?;
        let lease = self.lease(id).ok_or(HistoryError::Unknown)?;
        self.collecting
            .retain(|_, marker| marker.strong_count() != 0);
        let collecting = match self.collecting.get(id).and_then(Weak::upgrade) {
            Some(marker) => marker,
            None => {
                let marker = Arc::new(Collecting);
                self.collecting
                    .insert(id.to_owned(), Arc::downgrade(&marker));
                marker
            }
        };
        Ok(CaptureCollection {
            lease,
            width: entry.width,
            height: entry.height,
            _collecting: collecting,
        })
    }

    pub(super) fn is_collecting(&self, id: &str) -> bool {
        self.collecting
            .get(id)
            .is_some_and(|marker| marker.strong_count() != 0)
    }

    /// Remember a completed collection if its entry still exists; never resurrect an evicted entry.
    /// Consuming the draft releases its file retention, including when saving the index fails.
    pub fn finish_collect(
        &mut self,
        draft: CollectedCaptureDraft,
    ) -> Result<CollectedCapture, HistoryError> {
        let id = draft.source.lease.capture_id.clone();
        if draft.source.lease.path() != self.path_of(&id) {
            return Err(HistoryError::Unknown);
        }
        let mut candidate = self.entries.clone();
        if let Some(stored) = candidate.iter_mut().find(|s| s.id == id)
            && !stored.collected.contains(&draft.collected)
        {
            stored.collected.push(draft.collected.clone());
            self.commit(candidate, self.undo.clone())?;
        }
        Ok(draft.collected)
    }

    /// 收藏截图钉图并连接成为的参考图。裁切、摆放、透明度与锁定保持原样。
    /// 返回值可直接交给 ReferenceGroups；普通参考图钉图原样返回。
    /// 持锁调用方应拆成 prepare_collect、锁外 import、finish_collect_pin。
    pub fn collect_pin(
        &mut self,
        pin: &SavedPin,
        library: &Library,
    ) -> Result<SavedPin, HistoryError> {
        let Some(id) = pin.capture_id() else {
            return Ok(pin.clone());
        };
        let collected = self.prepare_collect(id)?.import(library)?;
        self.finish_collect_pin(pin, collected)
    }

    /// Finish a capture pin's collection using its fixed source dimensions, preserving its layout.
    pub fn finish_collect_pin(
        &mut self,
        pin: &SavedPin,
        draft: CollectedCaptureDraft,
    ) -> Result<SavedPin, HistoryError> {
        if pin.capture_id() != Some(draft.source.lease.capture_id.as_str()) {
            return Err(HistoryError::Unknown);
        }
        let (source_width, source_height) = (draft.source.width, draft.source.height);
        let collected = self.finish_collect(draft)?;
        let mut reference = pin.clone();
        reference.content = PinContent::Reference {
            library_id: collected.library_id,
            image_id: collected.image_id,
            source_width,
            source_height,
        };
        Ok(reference)
    }
}
