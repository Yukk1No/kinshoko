//! 移动日志：设备数据根下 `capture-moves/<requestId>/`（ADR-0009），不在截图历史 `captures/` 的扫描
//! 范围里。`journal.json` 记两库身份、内容哈希、放置与截图身份、要改连的成员、目标库的收法与
//! 决定（`prepared` → `committed`）；同目录的 `original.<扩展名>` 是原图的一份安全副本，
//! 原库那张图释放前它一直在。日志用同目录临时文件写好、落盘再改名替换。

use std::fs;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::desktop::GroupMemberRef;
use crate::library::{MovedSource, PlacementRecord, SaveDestination, TargetPlan};

pub(super) const DIR: &str = "capture-moves";
const FILE: &str = "journal.json";
const FORMAT: &str = "kinshoko.capture-move";
/// 这个版本认识的日志格式。更新版本写的日志原样留着，不恢复、不清扫。
pub(super) const VERSION: u32 = 1;

/// 移动的决定。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Decision {
    /// 各参与者已准备（或正在准备）：没有决定，出错或重启时撤回。
    Prepared,
    /// 已决定：只能按日志向前做完。
    Committed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Journal {
    pub(super) format: String,
    pub(super) version: u32,
    pub(super) request_id: String,
    pub(super) placement_id: String,
    pub(super) destination: SaveDestination,
    pub(super) decision: Decision,
    pub(super) capture_id: String,
    pub(super) source_library: String,
    pub(super) source: MovedSource,
    pub(super) placement: PlacementRecord,
    pub(super) plan: TargetPlan,
    /// 这次收藏改连过、要跟着改到目标库的参考组成员。
    pub(super) members: Vec<GroupMemberRef>,
}

#[derive(Deserialize)]
struct Header {
    format: Option<String>,
    version: Option<u32>,
}

/// 读日志的结果。
#[derive(Debug)]
pub(super) enum Loaded {
    Known(Box<Journal>),
    /// 不认识的版本或格式：原样留着，这一笔不恢复。
    Unknown,
}

pub(super) fn dir_of(root: &Path, request_id: &str) -> PathBuf {
    root.join(DIR).join(request_id)
}

/// 请求身份只用作目录名：不接受能跳出目录的字符。
pub(super) fn valid_request(request_id: &str) -> bool {
    !request_id.is_empty()
        && request_id.len() <= 128
        && request_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

impl Journal {
    pub(super) fn original(&self, root: &Path) -> PathBuf {
        dir_of(root, &self.request_id).join(format!("original.{}", self.source.ext()))
    }

    pub(super) fn save(&self, root: &Path) -> io::Result<()> {
        let dir = dir_of(root, &self.request_id);
        fs::create_dir_all(&dir)?;
        let bytes = serde_json::to_vec_pretty(self).map_err(io::Error::other)?;
        write_durably(&dir.join(FILE), &bytes)
    }
}

/// 读 `request_id` 的日志；没有时为 `None`。
pub(super) fn load(root: &Path, request_id: &str) -> io::Result<Option<Loaded>> {
    let path = dir_of(root, request_id).join(FILE);
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            // 目录在、日志不在：准备前就停下了（只写了原图副本），没有任何参与者记过它。
            return Ok(None);
        }
        Err(e) => return Err(e),
    };
    let header: Header = match serde_json::from_slice(&bytes) {
        Ok(header) => header,
        Err(_) => return Ok(Some(Loaded::Unknown)),
    };
    if header.format.as_deref() != Some(FORMAT) || header.version != Some(VERSION) {
        return Ok(Some(Loaded::Unknown));
    }
    match serde_json::from_slice(&bytes) {
        Ok(journal) => Ok(Some(Loaded::Known(Box::new(journal)))),
        Err(_) => Ok(Some(Loaded::Unknown)),
    }
}

/// 设备数据根下所有移动的请求身份。
pub(super) fn list(root: &Path) -> io::Result<Vec<String>> {
    let entries = match fs::read_dir(root.join(DIR)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut out = Vec::new();
    for entry in entries {
        let entry = entry?;
        if entry.file_type()?.is_dir()
            && let Some(name) = entry.file_name().to_str()
            && valid_request(name)
        {
            out.push(name.to_owned());
        }
    }
    out.sort();
    Ok(out)
}

/// 移动做完或撤回：删掉日志目录（日志最后删，删到一半再启动时仍按日志处理）。
pub(super) fn remove(root: &Path, request_id: &str) -> io::Result<()> {
    let dir = dir_of(root, request_id);
    let journal = dir.join(FILE);
    match fs::remove_file(&journal) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    match fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

/// 写好同目录的临时文件并落盘，再改名替换。
pub(super) fn write_durably(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = path.with_file_name(format!(".{name}.tmp"));
    let written = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&tmp, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}
