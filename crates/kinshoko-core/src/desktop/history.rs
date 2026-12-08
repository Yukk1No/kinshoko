//! 截图历史：最近的截图。
//!
//! 保存在应用数据目录的 `captures/`：每张截图一个 PNG（`<id>.png`，无损、内嵌截取时的
//! 显示器配置文件），加一份索引 `history.json`。
//!
//! 历史只管三件事：条目、条目的文件、最近一次删除。改动都走同一条提交路径（[`commit`]）：
//! 算出候选条目与暂存槽 → 原子替换索引 → 换内存 → 回收失去所有者的文件；通知由调用方在放锁后发。
//! 最近一次删除留在进程内的单槽里，可在 [`UNDO_WINDOW`] 内撤销（[`undo`]）。
//! 打开分两阶段（[`CaptureHistory::open_restoring`]、[`CaptureHistory::finish_restore`]）：
//! 桌面钉图恢复之前不丢任何条目，也不清理孤儿文件。

use std::collections::HashMap;
use std::fmt;
use std::fs;
use std::io;
use std::path::PathBuf;
use std::sync::Weak;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{GroupMemberRef, Screenshot};
use crate::library::ImportFailure;
use crate::reference_groups::GroupCapture;

mod batch;
mod collect;
mod collection;
mod commit;
mod links;
mod moved;
mod open;
mod thumbs;
mod undo;

pub use batch::{CaptureBatch, CollectedBatch, CollectedItem};
pub use collect::{CaptureCollection, CaptureLease, CollectedCaptureDraft};
use collect::{CaptureFile, Collecting};
pub use collection::{
    CollectionFact, CollectionState, HistorySnapshot, ReconciledHistory, reconcile,
};
use open::Index;
pub use thumbs::{
    CAPTURE_THUMB_PIPELINE, CaptureThumb, CaptureThumbCache, CaptureThumbError,
    CaptureThumbRequest, parse_thumb_route,
};
pub use undo::{DeleteReceipt, UNDO_WINDOW, UndoReceipt};

const INDEX_FILE: &str = "history.json";
/// 索引读不懂或版本不认识时，原文件按字节留在这里作证据（不覆盖更早留下的）。
const UNREADABLE_INDEX_FILE: &str = "history.unreadable.json";
const FORMAT_VERSION: u32 = 1;

/// 索引里的一条记录。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    id: String,
    width: u32,
    height: u32,
    created_at: i64,
    /// 画师删除了它：不再列出。在撤销槽里时文件保留；定删后还有钉图在显示时，钉图关闭后删除文件。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    deleted: bool,
    /// 收藏成的参考图（候选）。列表按资料库事实核对后才显示（[`reconcile`]），这里不因回收而删除。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    collected: Vec<CollectedCapture>,
    /// 由它而来的组内截图成员（#270），收藏时据此改连；条目丢弃时随之消失。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    members: Vec<GroupMemberRef>,
}

/// 截图收藏进资料库后成为的参考图。
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CollectedCapture {
    pub library_id: String,
    pub image_id: String,
}

/// 截图历史保留的张数（#7：5～10 张）：最近的这几张，加上更旧但仍钉在桌面上的。
pub const HISTORY_LIMIT: usize = 10;

/// 截图历史中的一张截图。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CaptureEntry {
    pub id: String,
    pub width: u32,
    pub height: u32,
    /// 截取时间，Unix 毫秒。
    #[ts(type = "number")]
    pub created_at: i64,
    /// 还有钉图在显示它。钉住的截图不会因为太旧被丢弃。
    pub pinned: bool,
    /// 收藏成的、此刻可以查看的参考图，按登记顺序。交给界面的列表只含核对过的活引用。
    pub collected: Vec<CollectedCapture>,
    /// 按资料库事实核对的收藏状态，见 [`CollectionState`]。
    pub collection_state: CollectionState,
}

/// 截图历史的错误。`Display` 只进日志，界面按错误代码显示。
#[derive(Debug)]
pub enum HistoryError {
    /// 截图已不在历史中。
    Unknown,
    /// 资料库没能收下这张截图，附导入给出的原因。
    Collect(Box<ImportFailure>),
    /// 资料库没有收下这张截图，导入没给原因。
    NotAccepted,
    /// 撤销凭据已过期、已用过或被更新的删除顶替。
    UndoExpired,
    /// 同一次收藏请求（`requestId`）换了截图或目标（#149）。
    RequestReused,
    Io(io::Error),
    Image(image::ImageError),
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for HistoryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            HistoryError::Unknown => write!(f, "截图已不在截图历史中"),
            HistoryError::Collect(why) => write!(f, "收藏失败：{why}"),
            HistoryError::NotAccepted => write!(f, "收藏失败：资料库没有收下这张截图"),
            HistoryError::UndoExpired => write!(f, "删除已不能撤销"),
            HistoryError::RequestReused => write!(f, "同一次收藏请求换了截图或保存目标"),
            HistoryError::Io(e) => write!(f, "读写截图失败：{e}"),
            HistoryError::Image(e) => write!(f, "保存截图失败：{e}"),
        }
    }
}

impl std::error::Error for HistoryError {}

impl From<io::Error> for HistoryError {
    fn from(e: io::Error) -> Self {
        HistoryError::Io(e)
    }
}

impl From<image::ImageError> for HistoryError {
    fn from(e: image::ImageError) -> Self {
        HistoryError::Image(e)
    }
}

/// Encoded screenshot data with no persistent side effects yet.
#[derive(Debug)]
pub struct PreparedCapture {
    png: Vec<u8>,
    width: u32,
    height: u32,
}

impl PreparedCapture {
    /// 已经编码好的截图 PNG（例如参考组自带的截图，#270），按字节放回截图历史、不重编码。
    pub fn from_png(png: Vec<u8>, width: u32, height: u32) -> PreparedCapture {
        PreparedCapture { png, width, height }
    }
}

type Clock = Box<dyn Fn() -> Instant + Send + Sync>;

/// 截图历史。不是线程安全的；应用壳把它放在锁里。
/// 同目录只有一个运行中的历史实例；重新打开目录前应结束该实例的收藏请求。
pub struct CaptureHistory {
    dir: PathBuf,
    /// 从新到旧。等撤销与定删后仍钉着的条目留在原位置，只是不再列出。
    entries: Vec<Stored>,
    /// 不知主人、清理孤儿时跳过的文件（见 [`Index::preserved`]）。
    preserved: Vec<String>,
    /// 每张截图正被几个钉图显示。只在本次运行中有效，不写入索引。
    pins: HashMap<String, usize>,
    /// 原文件的租约。只是找回同一个 `Arc` 的线索，不保管文件：没有强引用时文件归索引。
    leases: HashMap<String, Weak<CaptureFile>>,
    /// 收藏进行中的条目。
    collecting: HashMap<String, Weak<Collecting>>,
    /// 最近一次删除，可撤销（单槽）。
    undo: Option<undo::UndoSlot>,
    /// 每次可见内容变化都前进，读时对账据此判断结果是否过期。
    revision: u64,
    /// 每个条目最后一次改动时的 [`Self::revision`]，清理未收藏时据此复核。
    entry_revisions: HashMap<String, u64>,
    /// 桌面钉图还没恢复：不丢弃任何条目，不清理孤儿文件。
    restoring: bool,
    clock: Clock,
    undo_window: Duration,
}

impl CaptureHistory {
    /// 换上测试用的时钟（判定撤销到期）。
    #[doc(hidden)]
    pub fn set_clock(&mut self, clock: impl Fn() -> Instant + Send + Sync + 'static) {
        self.clock = Box::new(clock);
    }

    /// 存下一张新截图，放在历史最前面。
    /// 持锁调用方应先在锁外 prepare，再在锁内 add_prepared，避免带锁编码。
    pub fn add(&mut self, shot: &Screenshot) -> Result<CaptureEntry, HistoryError> {
        self.add_prepared(Self::prepare(shot)?)
    }

    /// Encode without accessing history or writing files. Call before taking its mutex.
    pub fn prepare(shot: &Screenshot) -> Result<PreparedCapture, HistoryError> {
        let mut png = Vec::new();
        shot.write_png(&mut png, false)?;
        Ok(PreparedCapture {
            png,
            width: shot.image.width(),
            height: shot.image.height(),
        })
    }

    /// Persist already encoded data in one history update. 文件先写好再写索引：索引写不进时
    /// 新文件只是一个可清扫的孤儿，历史保持上次的状态。
    pub fn add_prepared(&mut self, shot: PreparedCapture) -> Result<CaptureEntry, HistoryError> {
        let stored = Stored {
            id: uuid::Uuid::now_v7().simple().to_string(),
            width: shot.width,
            height: shot.height,
            created_at: crate::library::now_ms(),
            deleted: false,
            collected: Vec::new(),
            members: Vec::new(),
        };
        let path = self.path_of(&stored.id);
        let tmp = path.with_extension("png.tmp");
        if let Err(e) = fs::write(&tmp, shot.png).and_then(|()| fs::rename(&tmp, &path)) {
            let _ = fs::remove_file(&tmp);
            return Err(e.into());
        }
        let entry = self.view(&stored);
        let mut candidate = self.entries.clone();
        candidate.insert(0, stored);
        if let Err(e) = self.commit(candidate, self.undo.clone()) {
            let _ = fs::remove_file(&path);
            return Err(e);
        }
        Ok(entry)
    }

    /// 历史中列出的截图，从新到旧。收藏状态未按资料库核对（见 [`CaptureEntry::collected`]、
    /// [`reconcile`]）：有候选时为 [`CollectionState::Unavailable`]。
    pub fn entries(&self) -> Vec<CaptureEntry> {
        self.entries
            .iter()
            .filter(|s| !s.deleted)
            .map(|s| self.view(s))
            .collect()
    }

    /// 已删除但仍被钉住、或在撤销槽里的截图也可用，保存参考组时不能无声漏掉。
    pub fn entry(&self, id: &str) -> Option<CaptureEntry> {
        self.entries
            .iter()
            .find(|e| e.id == id)
            .map(|e| self.view(e))
    }

    /// 列出的截图（不含已删除的）。历史列表上的动作只接受这些。
    pub fn visible_entry(&self, id: &str) -> Option<CaptureEntry> {
        self.entries
            .iter()
            .find(|e| e.id == id && !e.deleted)
            .map(|e| self.view(e))
    }

    /// 从历史中删除一张截图，不可撤销（旧单删）。还有钉图在显示它时，文件留到钉图关闭。
    /// 不动撤销槽。
    pub fn delete(&mut self, id: &str) -> Result<(), HistoryError> {
        let mut candidate = self.entries.clone();
        let stored = candidate
            .iter_mut()
            .find(|s| s.id == id && !s.deleted)
            .ok_or(HistoryError::Unknown)?;
        stored.deleted = true;
        self.commit(candidate, self.undo.clone())?;
        Ok(())
    }

    /// 一个钉图开始显示这张截图。
    pub fn pin(&mut self, id: &str) {
        *self.pins.entry(id.to_owned()).or_default() += 1;
        self.revision += 1;
    }

    /// 显示这张截图的一个钉图关闭了；没有钉图再显示它时，按规则丢弃。
    /// 钉图关闭照记；索引写不进时这次不回收，下次提交再试。
    pub fn unpin(&mut self, id: &str) {
        if let Some(count) = self.pins.get_mut(id) {
            *count -= 1;
            if *count == 0 {
                self.pins.remove(id);
            }
            self.revision += 1;
        }
        let _ = self.commit(self.entries.clone(), self.undo.clone());
    }

    fn is_pinned(&self, id: &str) -> bool {
        self.pins.contains_key(id)
    }

    fn view(&self, stored: &Stored) -> CaptureEntry {
        CaptureEntry {
            id: stored.id.clone(),
            width: stored.width,
            height: stored.height,
            created_at: stored.created_at,
            pinned: self.is_pinned(&stored.id),
            collected: stored.collected.clone(),
            collection_state: if stored.collected.is_empty() {
                CollectionState::Uncollected
            } else {
                CollectionState::Unavailable
            },
        }
    }

    /// 要只存在参考组里的截图（#270）：参考组据此复制文件。不在历史中时为 `None`。
    pub fn group_capture(&self, id: &str) -> Option<GroupCapture> {
        let entry = self.entry(id)?;
        Some(GroupCapture {
            capture_id: entry.id,
            file: self.path_of(id),
            width: entry.width,
            height: entry.height,
        })
    }

    /// 截图文件的位置；不在历史中时为 `None`。要在锁外读文件时用 [`Self::lease`]。
    pub fn file(&self, id: &str) -> Option<PathBuf> {
        self.entries
            .iter()
            .any(|e| e.id == id)
            .then(|| self.path_of(id))
    }

    fn path_of(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.png"))
    }
}
