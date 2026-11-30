//! 备份目标对外的错误、进度与报告。

use super::*;
use crate::error_projection::StoredReason;

/// 备份与恢复的错误。交给界面时转成错误代码；`Display` 是日志里的中文说明。
#[derive(Debug)]
pub enum BackupError {
    /// 备份目标不在（移动盘没插、目录被删）。
    TargetUnavailable(PathBuf),
    /// 没有这个快照。
    UnknownSnapshot,
    /// 快照没有完成或已损坏，不能恢复。
    Incomplete(Box<crate::CommandError>),
    Io(std::io::Error),
    TargetWrite(std::io::Error),
    Library(library::Error),
    Group(GroupError),
}

// 不上界面：交给界面与写进备份计划时都转成错误代码（command_error），Display 只进日志
impl std::fmt::Display for BackupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BackupError::TargetUnavailable(p) => write!(
                f,
                "备份目标不在：{}。请接上移动盘或重新选择备份目录，下次会再试",
                p.display()
            ),
            BackupError::UnknownSnapshot => write!(f, "备份目标里没有这个快照"),
            BackupError::Incomplete(why) => write!(f, "这个快照不完整或已损坏，不能恢复：{why}"),
            BackupError::Io(e) => write!(f, "读写备份失败：{e}"),
            BackupError::TargetWrite(e) => write!(f, "写入备份目标失败：{e}"),
            BackupError::Library(e) => e.fmt(f),
            BackupError::Group(e) => e.fmt(f),
        }
    }
}

impl BackupError {
    /// 快照不完整或恢复没做完：`kind` 是哪里不对，`text` 是它的中文说明。
    pub(crate) fn incomplete(
        kind: crate::command_error::ErrorKind,
        text: impl Into<String>,
    ) -> Self {
        BackupError::Incomplete(Box::new(crate::CommandError::new(kind, text)))
    }
}

impl std::error::Error for BackupError {}

impl From<std::io::Error> for BackupError {
    fn from(e: std::io::Error) -> Self {
        BackupError::Io(e)
    }
}

impl From<library::Error> for BackupError {
    fn from(e: library::Error) -> Self {
        BackupError::Library(e)
    }
}

impl From<GroupError> for BackupError {
    fn from(e: GroupError) -> Self {
        BackupError::Group(e)
    }
}

/// 备份读取的来源：本设备的资料库登记与参考组。
pub struct BackupSources<'a> {
    pub libraries: &'a [RegisteredLibrary],
    pub groups: &'a ReferenceGroups,
}

/// 备份进度：已处理的原文件数。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupProgress {
    pub done: u32,
    pub total: u32,
}

/// 这次没能备份的资料库（例如所在的移动盘没插）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SkippedLibrary {
    pub library: ScopeItem,
    /// 写进清单；旧版本写下的是中文句子。
    pub reason: StoredReason,
}

/// A report item keeps its diagnostic text while exporting only the shared error data.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct BackupProblem {
    pub kind: ErrorKind,
    #[serde(skip)]
    pub(super) text: String,
}

impl BackupProblem {
    pub(super) fn new(kind: ErrorKind, text: impl Into<String>) -> Self {
        Self {
            kind,
            text: text.into(),
        }
    }

    pub(super) fn from_error(error: impl Into<ErrorKind> + std::fmt::Display) -> Self {
        let text = error.to_string();
        Self::new(error.into(), text)
    }

    pub(super) fn caused_by(
        cause: impl Into<ErrorKind> + std::fmt::Display,
        kind: impl FnOnce(Box<ErrorKind>) -> ErrorKind,
        text: impl FnOnce(&str) -> String,
    ) -> Self {
        let message = text(&cause.to_string());
        Self::new(kind(Box::new(cause.into())), message)
    }
}

impl std::fmt::Display for BackupProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.text)
    }
}

/// 一次备份的结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupReport {
    pub snapshot_id: String,
    /// 快照完整：有问题时留在 `.incomplete`，不能用来恢复。
    pub complete: bool,
    /// 这次新复制的原文件。
    pub copied: u32,
    #[ts(type = "number")]
    pub copied_bytes: u64,
    /// 备份目标里已有、核对无误后直接引用的原文件。
    pub reused: u32,
    pub skipped: Vec<SkippedLibrary>,
    #[ts(as = "Vec<ErrorKind>")]
    pub problems: Vec<BackupProblem>,
    /// 按保留策略删掉的旧快照。
    pub removed_snapshots: Vec<String>,
}

/// 执行前的容量估计。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupEstimate {
    /// 范围内的全部内容（数据库、原文件、参考组）。
    #[ts(type = "number")]
    pub total_bytes: u64,
    /// 这次需要新写入备份目标的量（备份目标里已有的原文件不再复制）。
    #[ts(type = "number")]
    pub new_bytes: u64,
    pub originals: u32,
    pub new_originals: u32,
    /// 现在读不到的资料库。
    pub unavailable: Vec<SkippedLibrary>,
}

/// 备份目标里的一个完整快照。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SnapshotSummary {
    pub id: String,
    pub created_at: Stamp,
    pub libraries: Vec<ScopeItem>,
    pub groups: Vec<ScopeItem>,
    pub skipped: Vec<SkippedLibrary>,
}

/// 恢复出的资料库。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoredLibrary {
    pub old_id: String,
    pub library: LibraryInfo,
}

/// 恢复出的参考组。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoredGroup {
    pub old_id: String,
    pub id: String,
    pub name: String,
}

/// 往返检查的一项。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CheckPart {
    pub checked: u32,
    #[ts(as = "Vec<crate::command_error::ErrorKind>")]
    pub problems: Vec<crate::CommandError>,
}

/// 恢复后的往返检查：原图哈希、整理信息、参考组。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RoundTripCheck {
    pub originals: CheckPart,
    pub curation: CheckPart,
    pub groups: CheckPart,
}

impl RoundTripCheck {
    pub fn passed(&self) -> bool {
        self.originals.problems.is_empty()
            && self.curation.problems.is_empty()
            && self.groups.problems.is_empty()
    }
}

/// 一次恢复的结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoreReport {
    pub snapshot_id: String,
    pub libraries: Vec<RestoredLibrary>,
    pub groups: Vec<RestoredGroup>,
    pub check: RoundTripCheck,
}

/// 选中的资料库读不到：本设备没登记，或资料库本身打不开。
pub(super) enum SourceProblem {
    Unregistered,
    Library(library::Error),
}

// 不上界面：备份分项的诊断原文，界面使用 ErrorKind
impl std::fmt::Display for SourceProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unregistered => f.write_str("本设备没有登记这个资料库"),
            Self::Library(error) => error.fmt(f),
        }
    }
}

impl From<SourceProblem> for ErrorKind {
    fn from(error: SourceProblem) -> Self {
        match error {
            SourceProblem::Unregistered => Self::BackupLibraryNotRegistered,
            SourceProblem::Library(error) => error.into(),
        }
    }
}

pub(super) fn registered<'a>(
    sources: &'a BackupSources,
    item: &ScopeItem,
) -> Result<&'a RegisteredLibrary, SourceProblem> {
    sources
        .libraries
        .iter()
        .find(|library| library.id == item.id)
        .ok_or(SourceProblem::Unregistered)
}

pub(super) fn snapshot_write_problem(error: library::Error) -> BackupError {
    let io_error = match error {
        library::Error::Io(e) => e,
        library::Error::Db(e) if e.sqlite_error_code() == Some(rusqlite::ErrorCode::DiskFull) => {
            std::io::Error::new(std::io::ErrorKind::StorageFull, e)
        }
        e => std::io::Error::other(e),
    };
    BackupError::TargetWrite(io_error)
}

// 不上界面：备份分项的诊断原文，界面使用 ErrorKind
pub(super) fn group_backup_problem(
    name: &str,
    problem: impl Into<ErrorKind> + std::fmt::Display,
) -> BackupProblem {
    BackupProblem::caused_by(
        problem,
        |cause| ErrorKind::BackupGroupProblem {
            name: name.to_owned(),
            cause,
        },
        |p| format!("参考组“{name}”：{p}"),
    )
}

/// 参考组 `name` 恢复后的核对问题。恢复路径仍使用旧的报告组装接口。
pub(super) fn group_problem(name: &str, problem: CommandError) -> CommandError {
    let BackupProblem { kind, text } = group_backup_problem(name, problem);
    CommandError::new(kind, text)
}

#[cfg(test)]
mod backup_restore_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn backup_restore_lists_legacy_manifest_with_text_reasons() {
        let dir = tempfile::tempdir().unwrap();
        let snapshot = dir.path().join(ROOT).join(SNAPSHOTS).join("legacy");
        fs::create_dir_all(&snapshot).unwrap();
        let manifest = r#"{
            "format": "kinshoko.backup",
            "formatVersion": 1,
            "id": "legacy",
            "createdAt": { "unixMs": 1000, "offsetMinutes": 480 },
            "scope": {
                "libraries": [], "groups": [], "steps": [],
                "uncovered": [{
                    "kind": "unreadableGroup",
                    "group": { "id": "group", "name": "参考组" },
                    "problem": "参考组文件损坏"
                }]
            },
            "libraries": [], "groups": [],
            "skipped": [{ "library": { "id": "offline", "name": "资料库" }, "reason": "移动盘没插" }]
        }"#;
        fs::write(snapshot.join(MANIFEST), manifest).unwrap();

        let summaries = BackupTarget::new(dir.path()).snapshots().unwrap();
        assert_eq!(summaries.len(), 1);
        assert_eq!(summaries[0].id, "legacy");
        assert_eq!(
            serde_json::to_value(&summaries[0]).unwrap()["skipped"],
            json!([{ "library": { "id": "offline", "name": "资料库" }, "reason": "移动盘没插" }])
        );
    }

    #[test]
    fn backup_restore_reports_an_unregistered_library_with_its_nested_reason() {
        let dir = tempfile::tempdir().unwrap();
        let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
        let scope = BackupScope {
            libraries: vec![ScopeItem {
                id: "removed".into(),
                name: "资料库".into(),
            }],
            ..BackupScope::default()
        };
        let report = BackupTarget::new(dir.path())
            .run(
                &scope,
                &BackupSources {
                    libraries: &[],
                    groups: &groups,
                },
                Stamp::new(1000, 480),
                &mut |_| {},
            )
            .unwrap();

        assert!(!report.complete);
        assert_eq!(
            report.problems[0].to_string(),
            "无法读取资料库“资料库”：本设备没有登记这个资料库"
        );
        let payload = serde_json::to_value(report).unwrap();
        assert_eq!(
            payload["problems"],
            json!([{ "code": "backupLibraryUnreadable", "name": "资料库", "cause": { "code": "backupLibraryNotRegistered" } }])
        );
        assert_eq!(
            payload["skipped"],
            json!([{ "library": { "id": "removed", "name": "资料库" }, "reason": { "code": "backupLibraryNotRegistered" } }])
        );
    }
}
