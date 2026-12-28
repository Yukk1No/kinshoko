//! 自动备份计划：备份目标、范围与最近一次结果，存在数据根目录的 `backup.json`
//! （`data_dirs`，测试用的覆盖目录也随之）。
//!
//! 每天第一次退出或空闲时自动备份一次：设了备份目标、今天（本地日期）还没成功过就到期。
//! 目标不在等原因失败时记下并提醒画师；隔一段时间后的下一次退出或空闲再试，不会一直重试。

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::{
    BackupError, BackupEstimate, BackupProgress, BackupReport, BackupScope, ScopeSelection, Stamp,
};
use crate::error_projection::StoredReason;

const FILE: &str = "backup.json";
const FORMAT: &str = "kinshoko.backup-plan";
const FORMAT_VERSION: u32 = 1;
/// 失败后至少隔这么久才再自动试。
const RETRY_AFTER_MS: i64 = 30 * 60 * 1000;

/// 最近一次失败。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupFailure {
    pub at: Stamp,
    /// 失败的原因；旧版本写下的是中文句子。
    pub reason: StoredReason,
    /// 备份目标不在（移动盘没插等）。
    pub target_unavailable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlanFile {
    format: String,
    format_version: u32,
    target: Option<PathBuf>,
    #[serde(default)]
    selection: ScopeSelection,
    last_success: Option<Stamp>,
    last_snapshot: Option<String>,
    last_failure: Option<BackupFailure>,
}

impl Default for PlanFile {
    fn default() -> Self {
        PlanFile {
            format: FORMAT.into(),
            format_version: FORMAT_VERSION,
            target: None,
            selection: ScopeSelection::All,
            last_success: None,
            last_snapshot: None,
            last_failure: None,
        }
    }
}

/// 给界面看的计划与状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupPlanView {
    pub target: Option<String>,
    pub selection: ScopeSelection,
    pub last_success: Option<Stamp>,
    pub last_snapshot: Option<String>,
    /// 最近一次失败；之后成功过就清掉。
    pub last_failure: Option<BackupFailure>,
    /// 自动备份到期（下次退出或空闲时进行）。
    pub due: bool,
}

/// 应用壳推给界面的备份状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupStatus {
    pub plan: BackupPlanView,
    /// 正在备份时的进度。
    pub running: Option<BackupProgress>,
    /// 本次运行里最近一次备份的结果。
    pub last_report: Option<BackupReport>,
    /// 正在导出备份文件时的进度。
    pub package_export: Option<super::PackageProgress>,
    /// 正在恢复时原图写了多少。
    pub restoring: Option<super::PackageProgress>,
    /// 内容已恢复、还没登记到本设备的资料库。
    pub unregistered: Vec<super::UnregisteredRestore>,
}

/// 执行前给画师看的范围与容量。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupPreview {
    pub scope: BackupScope,
    pub estimate: BackupEstimate,
    /// 备份目标现在在不在；不在时容量按全部需要复制估计。
    pub target_available: bool,
    /// 备份位置可用的剩余空间；没有目标或无法读取时为 None。
    #[ts(type = "number | null")]
    pub target_free_bytes: Option<u64>,
}

/// 本设备的自动备份计划。每次修改都立即写回磁盘。
pub struct BackupPlan {
    path: PathBuf,
    file: PlanFile,
    original: Option<Vec<u8>>,
    generation: Uuid,
    save_failure: Option<BackupFailure>,
}

impl BackupPlan {
    /// 读取 `dir/backup.json`；没有时为空计划（还没选备份目标）。
    pub fn open(dir: &Path) -> io::Result<BackupPlan> {
        let path = dir.join(FILE);
        let original = read_plan(&path)?;
        let file = match &original {
            Some(bytes) => decode(bytes)?,
            None => PlanFile::default(),
        };
        Ok(BackupPlan {
            path,
            file,
            original,
            generation: Uuid::new_v4(),
            save_failure: None,
        })
    }

    /// Only an explicit reset may replace an unreadable plan. Preserve the exact
    /// bytes first, including fields a newer application might understand.
    pub fn rebuild(dir: &Path) -> io::Result<Self> {
        let path = dir.join(FILE);
        let bytes = fs::read(&path)?;
        if decode(&bytes).is_ok() {
            return Err(io::Error::other("backup.json is valid"));
        }
        let archive = dir.join(format!("{FILE}.{}.bak", Uuid::new_v4()));
        let mut saved = fs::File::create_new(archive)?;
        saved.write_all(&bytes)?;
        saved.sync_all()?;
        let mut plan = Self {
            path,
            file: PlanFile::default(),
            original: Some(bytes),
            generation: Uuid::new_v4(),
            save_failure: None,
        };
        plan.update(|_| {})?;
        Ok(plan)
    }

    pub fn is_current(&self) -> bool {
        read_plan(&self.path).is_ok_and(|bytes| bytes == self.original)
    }

    pub fn generation(&self) -> Uuid {
        self.generation
    }

    /// A failed receipt write cannot itself be persisted. Report it in this session.
    pub fn report_save_failure(&mut self, at: Stamp, reason: StoredReason) {
        self.save_failure = Some(BackupFailure {
            at,
            reason,
            target_unavailable: false,
        });
    }

    pub fn target(&self) -> Option<&Path> {
        self.file.target.as_deref()
    }

    pub fn selection(&self) -> &ScopeSelection {
        &self.file.selection
    }

    pub fn view(&self, now: Stamp) -> BackupPlanView {
        BackupPlanView {
            target: self
                .file
                .target
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            selection: self.file.selection.clone(),
            last_success: self.file.last_success,
            last_snapshot: self.file.last_snapshot.clone(),
            last_failure: self
                .save_failure
                .clone()
                .or_else(|| self.file.last_failure.clone()),
            due: self.due(now),
        }
    }

    /// 选择（或清除）备份目标。换了目标后今天还要再备份一次。
    pub fn set_target(&mut self, target: Option<&Path>) -> io::Result<()> {
        self.update(|f| f.target = target.map(Path::to_path_buf))
    }

    pub fn set_selection(&mut self, selection: ScopeSelection) -> io::Result<()> {
        self.update(|f| f.selection = selection)
    }

    /// 自动备份到期：有备份目标，今天（本地日期）还没成功备份过，且最近没有刚失败过。
    pub fn due(&self, now: Stamp) -> bool {
        if self.file.target.is_none() {
            return false;
        }
        if self
            .file
            .last_success
            .is_some_and(|s| s.local_day() >= now.local_day())
        {
            return false;
        }
        self.save_failure
            .as_ref()
            .or(self.file.last_failure.as_ref())
            .is_none_or(|f| now.unix_ms - f.at.unix_ms >= RETRY_AFTER_MS)
    }

    /// 记下一次完整备份。
    pub fn record_success(&mut self, at: Stamp, snapshot_id: &str) -> io::Result<()> {
        self.update(|f| {
            f.last_success = Some(at);
            f.last_snapshot = Some(snapshot_id.to_owned());
            f.last_failure = None;
        })
    }

    /// 记下一次失败（或不完整的备份）；界面据此提醒，下次再试。
    pub fn record_failure(&mut self, at: Stamp, error: BackupError) -> io::Result<()> {
        let target_unavailable = matches!(error, BackupError::TargetUnavailable(_));
        self.record_problem(at, StoredReason::Code(error.into()), target_unavailable)
    }

    /// 记下备份没有完成的原因（例如原图内容不符）。
    pub fn record_problem(
        &mut self,
        at: Stamp,
        reason: StoredReason,
        target_unavailable: bool,
    ) -> io::Result<()> {
        self.update(|f| {
            f.last_failure = Some(BackupFailure {
                at,
                reason,
                target_unavailable,
            })
        })
    }

    fn update(&mut self, change: impl FnOnce(&mut PlanFile)) -> io::Result<()> {
        let mut next = self.file.clone();
        change(&mut next);
        let changed = next.target != self.file.target || next.selection != self.file.selection;
        if changed {
            next.last_success = None;
            next.last_snapshot = None;
            next.last_failure = None;
        }
        let bytes = serde_json::to_vec_pretty(&next).map_err(io::Error::other)?;
        if read_plan(&self.path)? != self.original {
            return Err(io::Error::other("backup.json changed"));
        }
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        crate::atomic_file::replace(&self.path, &bytes)?;
        if changed {
            self.generation = Uuid::new_v4();
        }
        self.original = Some(bytes);
        self.file = next;
        self.save_failure = None;
        Ok(())
    }
}

fn read_plan(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn decode(bytes: &[u8]) -> io::Result<PlanFile> {
    let file: PlanFile =
        serde_json::from_slice(bytes).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    if file.format != FORMAT || file.format_version != FORMAT_VERSION {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "format: {}, formatVersion: {}",
                file.format, file.format_version
            ),
        ));
    }
    Ok(file)
}

#[cfg(test)]
mod backup_plan_tests {
    use super::*;
    use crate::error_projection::ErrorKind;
    use serde_json::json;

    #[test]
    fn backup_plan_reads_legacy_text_and_writes_structured_reasons() {
        let dir = tempfile::tempdir().unwrap();
        let at = Stamp::new(1000, 480);
        let path = dir.path().join(FILE);
        // 不上界面：旧版备份计划的兼容性固定样例
        let legacy_reason = "旧版备份失败：目标暂时不在";
        fs::write(
            &path,
            serde_json::to_vec(&json!({
                "format": "kinshoko.backup-plan",
                "formatVersion": 1,
                "lastFailure": {
                    "at": { "unixMs": 1000, "offsetMinutes": 480 },
                    "reason": legacy_reason,
                    "targetUnavailable": true
                }
            }))
            .unwrap(),
        )
        .unwrap();

        let mut plan = BackupPlan::open(dir.path()).unwrap();
        let legacy = plan.view(at).last_failure.unwrap();
        assert_eq!(legacy.reason, StoredReason::Text(legacy_reason.to_owned()));
        assert!(legacy.target_unavailable);

        let reason = StoredReason::Code(ErrorKind::BackupProblems {
            problems: vec![ErrorKind::BackupTargetDiskFull],
        });
        plan.record_problem(at, reason.clone(), false).unwrap();
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(
            saved["lastFailure"]["reason"],
            json!({ "code": "backupProblems", "problems": [{ "code": "backupTargetDiskFull" }] })
        );
        let reopened = BackupPlan::open(dir.path()).unwrap();
        let failure = reopened.view(at).last_failure.unwrap();
        assert_eq!(failure.reason, reason);
        assert!(!failure.target_unavailable);
    }
}
