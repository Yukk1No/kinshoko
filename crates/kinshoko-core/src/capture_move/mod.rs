//! 截图收藏「换位置」（#149 §2.3）：按首次收藏的放置记录，把这次收藏移到另一个位置。
//!
//! - 目标等于原位置：核对后幂等回答 `unchanged`。
//! - 同库换文件夹：原库一个写事务（[`Library::move_placement_within`]），参考图 id、参考组与钉图都不变。
//! - 跨库：只在原库那张图是这次新建、仍只属于这次收藏时移动，否则移动冲突，A 原样、B 零新增。
//!   有持久提交点：先备料、各参与者写私有准备行与资源预留（[`journal::Decision::Prepared`]），
//!   再把设备上的移动日志原子改成已决定（[`journal::Decision::Committed`]）。没有决定时只能撤回，
//!   有决定时只能按日志向前做完：目标库发布 → 参考组逐组条件替换（桌面跟着改）→ 截图历史替换
//!   这次的关联 → 原库释放这次独占的那张图 → 删日志。每一步都能认出自己做过，崩溃后可重放。
//!   移动途中图库拔走时保留日志，回执为 `pending`，等同一个图库回来再做完。
//!
//! 锁按 [`MoveHost`] 分段：历史阶段只拿历史；组与桌面阶段只拿参考组再拿桌面；资料库写入走各自
//! 的写线程。任何一段都不在持锁时等别的存储。发布期间受影响的资料库立读屏障（[`barrier`]）。

use std::collections::VecDeque;
use std::fmt;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use sha2::{Digest, Sha256};
use ts_rs::TS;

use crate::Library;
use crate::SaveMemory;
use crate::desktop::{CaptureHistory, CollectedCapture, GroupMemberRef, SavedPin};
use crate::error_projection::{ErrorKind, Failure};
use crate::library::{Error as LibraryError, PlacementRecord, SaveDestination, moving_staged_file};
use crate::reference_groups::{Desk, GroupError};

pub mod barrier;
mod forward;
mod journal;
pub mod moving;
mod prepare;

use journal::{Decision, Journal, Loaded};

/// 故障注入点（测试在子进程里模拟崩溃，见 `crate::library::fault`）。
pub mod faults {
    /// 日志已写下（未决定），原图副本与暂存已写好，各参与者都还没有准备。
    pub const BEFORE_PREPARED: &str = "capture_move_before_prepared";
    /// 日志与各参与者都已准备，还没有决定。
    pub const AFTER_PREPARED: &str = "capture_move_after_prepared";
    /// 就要写下决定。
    pub const BEFORE_COMMIT: &str = "capture_move_before_commit";
    /// 决定已写下，还没有任何参与者向前做。
    pub const AFTER_COMMIT: &str = "capture_move_after_commit";
    /// 目标库已发布新图（或已复用的图加上了文件夹）。
    pub const AFTER_TARGET: &str = "capture_move_after_target";
    /// 两次参考组写入之间。
    pub const BETWEEN_GROUPS: &str = "capture_move_between_groups";
    /// 截图历史已替换这次的关联。
    pub const AFTER_HISTORY: &str = "capture_move_after_history";
    /// 就要释放原库那张图。
    pub const BEFORE_SOURCE: &str = "capture_move_before_source";
    /// 都做完，还没有删日志、发通知。
    pub const BEFORE_NOTIFY: &str = "capture_move_before_notify";
}

/// 换位置的请求：首次收藏回执里的 `placementId`、新目标与这次用户动作的标识。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptureMoveRequest {
    pub placement_id: String,
    pub destination: SaveDestination,
    pub request_id: String,
}

/// 换位置的回执。`reference` 经回执时的安全视角复核：看不到时为空，交给新视角下的列表刷新。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "status", rename_all = "camelCase")]
#[ts(export)]
pub enum CaptureMoveReceipt {
    #[serde(rename_all = "camelCase")]
    Moved {
        request_id: String,
        actual_destination: SaveDestination,
        reference: Option<CollectedCapture>,
        #[ts(as = "Vec<ErrorKind>")]
        warnings: Vec<Failure>,
        memory: Option<SaveMemory>,
    },
    #[serde(rename_all = "camelCase")]
    Unchanged {
        request_id: String,
        actual_destination: SaveDestination,
        reference: Option<CollectedCapture>,
        #[ts(as = "Vec<ErrorKind>")]
        warnings: Vec<Failure>,
        memory: Option<SaveMemory>,
    },
    /// 已决定、还没做完：按同一请求再取进度，不能换个请求重来。
    #[serde(rename_all = "camelCase")]
    Pending {
        request_id: String,
        #[ts(as = "ErrorKind")]
        reason: Failure,
    },
}

/// 一次换位置的事实（不经安全视角）。应用壳据此投影回执、写记忆与发通知。
#[derive(Debug, Clone, PartialEq)]
pub enum MoveOutcome {
    Moved {
        destination: SaveDestination,
        reference: CollectedCapture,
        /// 截图历史里这次收藏的截图。
        capture_id: String,
        /// 改了来源的桌面钉图（跨库时）。
        converted: Vec<SavedPin>,
        /// 改了的参考组。
        groups: Vec<String>,
    },
    Unchanged {
        destination: SaveDestination,
        reference: CollectedCapture,
    },
    Pending {
        reason: Failure,
    },
}

/// 换位置的错误。`Display` 只进日志，界面按错误代码显示。
#[derive(Debug)]
pub enum CaptureMoveError {
    /// 凭据已失效、归属变了，或不能安全地整张移走。
    Conflict,
    Library(LibraryError),
    Groups(GroupError),
    History(crate::desktop::HistoryError),
    /// 应用壳取不到资料库（未登记、不可用）的原因。
    Unavailable(Failure),
    Io(io::Error),
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for CaptureMoveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CaptureMoveError::Conflict => write!(f, "换位置做不了：凭据已失效或归属已变"),
            CaptureMoveError::Library(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::Groups(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::History(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::Unavailable(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::Io(e) => write!(f, "换位置：读写移动日志失败：{e}"),
        }
    }
}

impl std::error::Error for CaptureMoveError {}

impl From<LibraryError> for CaptureMoveError {
    fn from(e: LibraryError) -> Self {
        match e {
            LibraryError::CaptureMoveConflict => CaptureMoveError::Conflict,
            e => CaptureMoveError::Library(e),
        }
    }
}

impl From<GroupError> for CaptureMoveError {
    fn from(e: GroupError) -> Self {
        CaptureMoveError::Groups(e)
    }
}

impl From<crate::desktop::HistoryError> for CaptureMoveError {
    fn from(e: crate::desktop::HistoryError) -> Self {
        CaptureMoveError::History(e)
    }
}

impl From<io::Error> for CaptureMoveError {
    fn from(e: io::Error) -> Self {
        CaptureMoveError::Io(e)
    }
}

/// 移动要用的应用状态，按锁规约分段交出。实现者每个方法只在调用期间持自己的锁。
pub trait MoveHost {
    /// 按登记身份取资料库的可写句柄。取不到（未登记、拔走、身份变了）时报错。
    fn library(&self, library_id: &str) -> Result<Arc<Library>, Failure>;
    /// 组与桌面阶段：只拿参考组再拿桌面。
    fn with_desk<T>(&self, f: impl FnOnce(&mut Desk) -> T) -> T;
    /// 历史阶段：只拿截图历史。
    fn with_history<T>(&self, f: impl FnOnce(&mut CaptureHistory) -> T) -> T;
    /// 进程内等撤销的状态（移出成员、拆分）是否还指着这张图。
    fn undo_references(&self, _reference: &CollectedCapture) -> bool {
        false
    }
}

/// 换位置的凭据：只由本进程的收藏发出，闲置一段时间、用过或重启后失效。
#[derive(Default)]
pub struct MoveCredentials {
    issued: Mutex<Vec<(String, String, Instant)>>,
}

/// 凭据闲置这么久就失效（回执的提示早已消失，对话框也没再碰它）。
pub const CREDENTIAL_IDLE: Duration = Duration::from_secs(30 * 60);
const CREDENTIALS_KEPT: usize = 256;

impl MoveCredentials {
    /// 收藏完成：`placement_id` 在 `library_id` 里，可以换位置。
    pub fn issue(&self, placement_id: &str, library_id: &str) {
        let mut issued = self.issued.lock().unwrap_or_else(|e| e.into_inner());
        issued.retain(|(p, ..)| p != placement_id);
        issued.push((
            placement_id.to_owned(),
            library_id.to_owned(),
            Instant::now(),
        ));
        let excess = issued.len().saturating_sub(CREDENTIALS_KEPT);
        issued.drain(..excess);
    }

    /// 仍有效的凭据所在的资料库；用一次就刷新闲置时间。
    fn library_of(&self, placement_id: &str) -> Option<String> {
        let mut issued = self.issued.lock().unwrap_or_else(|e| e.into_inner());
        issued.retain(|(.., at)| at.elapsed() < CREDENTIAL_IDLE);
        let found = issued.iter_mut().find(|(p, ..)| p == placement_id)?;
        found.2 = Instant::now();
        Some(found.1.clone())
    }

    /// 对话框关掉、提示过期：这张凭据不再能发起移动。
    pub fn release(&self, placement_id: &str) {
        self.issued
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|(p, ..)| p != placement_id);
    }
}

/// 换位置的协调者：设备数据根下的移动日志、凭据与同一请求的串行。
pub struct CaptureMoves {
    root: PathBuf,
    pub credentials: MoveCredentials,
    running: Mutex<Vec<String>>,
    settled: Condvar,
    /// 进程里最近用过的 `requestId` 与它的参数（放置、目标）：做完、日志删掉后，同一 `requestId`
    /// 换了放置或目标库也认得出来，按冲突拒绝（与收藏的 `CollectLedger` 同一范围）。
    seen: Mutex<VecDeque<(String, RequestKey)>>,
}

type RequestKey = (String, SaveDestination);

/// 进程里记住的请求数。
const REQUESTS_KEPT: usize = 256;

/// 启动恢复里一笔移动的结局。
#[derive(Debug, Clone, PartialEq)]
pub enum Recovered {
    /// 有决定，已做完。
    Completed { request_id: String },
    /// 没有决定，已撤回。
    RolledBack { request_id: String },
    /// 还做不完（图库不在、写不进）：日志留着，下次再试。
    Pending { request_id: String, reason: Failure },
    /// 日志是更新的版本写的或读不懂：原样留着，不恢复。
    Unknown { request_id: String },
}

struct Running<'a> {
    moves: &'a CaptureMoves,
    request_id: String,
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        let mut running = self.moves.running.lock().unwrap_or_else(|e| e.into_inner());
        running.retain(|r| *r != self.request_id);
        self.moves.settled.notify_all();
    }
}

fn reason(detail: impl fmt::Display) -> Failure {
    Failure::new(ErrorKind::CaptureMovePending, detail.to_string())
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// 放置记录的位置是截图历史里的 `<id>.png`：取出截图身份。
fn capture_of(placement: &PlacementRecord) -> String {
    Path::new(&placement.location)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_owned()
}

fn members_of(placement: &PlacementRecord) -> Option<Vec<GroupMemberRef>> {
    serde_json::from_str(placement.members.as_deref()?).ok()
}

impl CaptureMoves {
    /// 日志放在设备数据根 `root` 下的 `capture-moves/`。
    pub fn new(root: &Path) -> CaptureMoves {
        CaptureMoves {
            root: root.to_path_buf(),
            credentials: MoveCredentials::default(),
            running: Mutex::new(Vec::new()),
            settled: Condvar::new(),
            seen: Mutex::new(VecDeque::new()),
        }
    }

    /// 同一请求只有一个在做：后到的等前一个做完再按记录回答。
    fn claim(&self, request_id: &str) -> Running<'_> {
        let mut running = self.running.lock().unwrap_or_else(|e| e.into_inner());
        while running.iter().any(|r| r == request_id) {
            running = self
                .settled
                .wait(running)
                .unwrap_or_else(|e| e.into_inner());
        }
        running.push(request_id.to_owned());
        Running {
            moves: self,
            request_id: request_id.to_owned(),
        }
    }

    /// 换位置。同一请求（相同的凭据、目标与 `requestId`）重试拿回同一结果；已决定没做完的
    /// 接着做，做不完时为 [`MoveOutcome::Pending`]；同一 `requestId` 换了参数时为移动冲突。
    /// 先查已开始的操作（日志、各库的已应用记录），再查凭据：已提交而回执丢了的重试不会报凭据失效。
    pub fn run(
        &self,
        host: &impl MoveHost,
        request: &CaptureMoveRequest,
    ) -> Result<MoveOutcome, CaptureMoveError> {
        if !journal::valid_request(&request.request_id) {
            return Err(CaptureMoveError::Conflict);
        }
        let _running = self.claim(&request.request_id);
        let key = (request.placement_id.clone(), request.destination.clone());
        {
            let seen = self.seen.lock().unwrap_or_else(|e| e.into_inner());
            if seen
                .iter()
                .any(|(id, known)| *id == request.request_id && *known != key)
            {
                return Err(CaptureMoveError::Conflict);
            }
        }
        let outcome = self.run_claimed(host, request);
        if outcome.is_ok() {
            let mut seen = self.seen.lock().unwrap_or_else(|e| e.into_inner());
            if !seen.iter().any(|(id, _)| *id == request.request_id) {
                seen.push_back((request.request_id.clone(), key));
                if seen.len() > REQUESTS_KEPT {
                    seen.pop_front();
                }
            }
        }
        outcome
    }

    fn run_claimed(
        &self,
        host: &impl MoveHost,
        request: &CaptureMoveRequest,
    ) -> Result<MoveOutcome, CaptureMoveError> {
        match journal::load(&self.root, &request.request_id)? {
            Some(Loaded::Unknown) => {
                return Ok(MoveOutcome::Pending {
                    // 不上界面：原因只进日志，界面按错误代码 captureMovePending 显示。
                    reason: reason("移动日志的版本不认识，原样保留"),
                });
            }
            Some(Loaded::Known(journal)) => {
                if journal.placement_id != request.placement_id
                    || journal.destination != request.destination
                {
                    return Err(CaptureMoveError::Conflict);
                }
                match journal.decision {
                    Decision::Committed => return Ok(self.complete(host, &journal)),
                    // 上次在决定前停下：撤回后按新的一次处理（凭据仍要有效）。
                    Decision::Prepared => {
                        if let Err(error) = self.roll_back(host, &journal) {
                            return Ok(MoveOutcome::Pending {
                                reason: reason(error),
                            });
                        }
                    }
                }
            }
            None => {}
        }
        if let Some(done) = self.already_done(host, request)? {
            return Ok(done);
        }
        let source_id = self
            .credentials
            .library_of(&request.placement_id)
            .ok_or(CaptureMoveError::Conflict)?;
        let source = host
            .library(&source_id)
            .map_err(CaptureMoveError::Unavailable)?;
        let placement = source
            .placement_row(&request.placement_id)?
            .ok_or(CaptureMoveError::Conflict)?;
        let old = CollectedCapture {
            library_id: source_id.clone(),
            image_id: placement.image_id.clone(),
        };
        if request.destination.library_id == source_id {
            let moved = source.move_placement_within(
                &request.request_id,
                &request.placement_id,
                &request.destination,
            )?;
            // 原位置不动：凭据留着，还能再换。
            if moved.from != moved.to {
                self.credentials.release(&request.placement_id);
            }
            return Ok(if moved.from == moved.to {
                MoveOutcome::Unchanged {
                    destination: request.destination.clone(),
                    reference: old,
                }
            } else {
                MoveOutcome::Moved {
                    destination: request.destination.clone(),
                    reference: old,
                    capture_id: capture_of(&placement),
                    converted: Vec::new(),
                    groups: Vec::new(),
                }
            });
        }
        let target = host
            .library(&request.destination.library_id)
            .map_err(CaptureMoveError::Unavailable)?;
        let journal = self.prepare(host, request, &source, &target, placement, old)?;
        self.credentials.release(&request.placement_id);
        Ok(self.complete(host, &journal))
    }

    /// 这一请求已经做完过（日志已删）：按目标库的已应用记录回答。
    fn already_done(
        &self,
        host: &impl MoveHost,
        request: &CaptureMoveRequest,
    ) -> Result<Option<MoveOutcome>, CaptureMoveError> {
        let Ok(target) = host.library(&request.destination.library_id) else {
            return Ok(None);
        };
        for role in ["local", "target"] {
            let Some(row) = target.capture_move_row(&request.request_id, role)? else {
                continue;
            };
            if !row.applied || row.placement_id != request.placement_id {
                return Err(CaptureMoveError::Conflict);
            }
            let reference = CollectedCapture {
                library_id: request.destination.library_id.clone(),
                image_id: row.image_id.clone(),
            };
            let capture_id = target
                .placement_row(&request.placement_id)?
                .map(|p| capture_of(&p))
                .unwrap_or_default();
            // 记下的目标文件夹（两种记录都用 camelCase 的 `to` / `folderId`）与这次不同：换了参数。
            let detail: serde_json::Value = serde_json::from_str(&row.detail).unwrap_or_default();
            let folder = detail.get(if role == "local" { "to" } else { "folderId" });
            if folder.and_then(|f| f.as_str()) != request.destination.folder_id.as_deref() {
                return Err(CaptureMoveError::Conflict);
            }
            let unchanged = role == "local" && detail.get("from") == detail.get("to");
            return Ok(Some(if unchanged {
                MoveOutcome::Unchanged {
                    destination: request.destination.clone(),
                    reference,
                }
            } else {
                MoveOutcome::Moved {
                    destination: request.destination.clone(),
                    reference,
                    capture_id,
                    converted: Vec::new(),
                    groups: Vec::new(),
                }
            }));
        }
        Ok(None)
    }
}
