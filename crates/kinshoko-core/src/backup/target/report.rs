//! 备份目标对外的错误、进度与报告。

use super::*;
use crate::error_projection::{Failure, StoredReason};

/// 备份与恢复的错误。交给界面时转成错误代码；`Display` 是日志里的中文说明。
#[derive(Debug)]
pub enum BackupError {
    /// 备份目标不在（移动盘没插、目录被删）。
    TargetUnavailable(PathBuf),
    /// 没有这个快照。
    UnknownSnapshot,
    /// 单个日期文件夹缺少它所属备份的原图区。
    BackupFolderRequired,
    /// 恢复位置在自动备份的内部目录里。
    RestoreIntoBackup,
    /// 快照没有完成或已损坏，不能恢复。
    Incomplete(Box<RestoreProblem>),
    Io(std::io::Error),
    TargetWrite(std::io::Error),
    Library(library::Error),
    Group(GroupError),
    /// 读写单文件包失败（损坏、需要更新、空间不够、取消等）。
    Package(crate::package::PackageError),
    /// 导出备份包时有分项问题（库读不到、原图变了等），没有发布。
    Problems(Vec<BackupProblem>),
    /// 只恢复一部分时，选了参考组 `group`，却没选它依赖、快照里也有的图库 `library`。
    GroupNeedsLibrary {
        group: String,
        library: String,
    },
    /// 画师给恢复出的图库改的名字 `name` 与已有图库或这次的其他图库重名。
    LibraryNameTaken {
        name: String,
    },
    /// 画师在恢复写完之前取消了；这次恢复写下的都已撤回。
    Cancelled,
}

// 不上界面：交给界面与写进备份计划时都转成错误代码（error_projection），Display 只进日志
impl std::fmt::Display for BackupError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BackupError::TargetUnavailable(p) => write!(
                f,
                "备份目标不在：{}。请接上移动盘或重新选择备份目录，下次会再试",
                p.display()
            ),
            BackupError::UnknownSnapshot => write!(f, "备份目标里没有这个快照"),
            BackupError::BackupFolderRequired => f.write_str("缺少原图，请选择完整备份文件夹"),
            BackupError::RestoreIntoBackup => f.write_str("请选择自动备份文件夹以外的位置"),
            BackupError::Incomplete(why) => write!(f, "这个快照不完整或已损坏，不能恢复：{why}"),
            BackupError::Io(e) => write!(f, "读写备份失败：{e}"),
            BackupError::TargetWrite(e) => write!(f, "写入备份目标失败：{e}"),
            BackupError::Library(e) => e.fmt(f),
            BackupError::Group(e) => e.fmt(f),
            BackupError::Package(e) => e.fmt(f),
            BackupError::GroupNeedsLibrary { group, library } => {
                write!(f, "参考组“{group}”还需要图库“{library}”")
            }
            BackupError::LibraryNameTaken { name } => write!(f, "已有同名图库“{name}”"),
            BackupError::Cancelled => f.write_str("恢复已取消"),
            BackupError::Problems(problems) => {
                f.write_str("备份文件没有导出：")?;
                for (i, p) in problems.iter().enumerate() {
                    if i > 0 {
                        f.write_str("；")?;
                    }
                    p.fmt(f)?;
                }
                Ok(())
            }
        }
    }
}

impl std::error::Error for BackupError {}

/// 快照不完整、恢复没做完或内容恢复记录不对：哪里不对。
#[derive(Debug)]
pub enum RestoreProblem {
    /// 备份没有完成。
    Unfinished,
    ManifestUnreadable(std::io::Error),
    ManifestDamaged(serde_json::Error),
    /// 清单记录的身份与所选日期文件夹不符。
    ManifestIdMismatch,
    /// 清单不是 Kinshoko 备份。
    NotABackup,
    /// 清单由更新版本写成，带着它的格式版本。
    NewerVersion(u32),
    /// 资料库 `name` 的数据库快照与清单不符。
    LibraryMismatch {
        name: String,
    },
    /// 资料库 `name` 用到的原图 `file`（原图键）不在备份里。
    OriginalMissing {
        name: String,
        file: String,
    },
    /// 快照里的标签定义与当前程序冲突。
    DefinitionsConflict(crate::tag_catalog::CatalogError),
    GroupUnreadable {
        name: String,
        error: std::io::Error,
    },
    /// 参考组 `name` 的快照与清单不符。
    GroupMismatch {
        name: String,
    },
    /// 参考组 `name` 的截图快照与清单不符。
    CapturesMismatch {
        name: String,
    },
    /// 恢复后的往返检查不一致，本批次已撤回。
    RoundTripMismatch,
    /// 恢复因 `cause` 失败，本批次的回退也因 `rollback` 没做完。
    RollbackIncomplete {
        cause: Box<BackupError>,
        rollback: Box<BackupError>,
    },
    JournalDamaged(serde_json::Error),
    /// 内容恢复记录的文件名与其中的身份不符。
    JournalMismatch,
    /// 内容恢复记录的版本、身份或暂存位置无效。
    JournalLocation,
    /// 暂存位置不属于这个批次。
    StageNotOwned,
    /// 恢复出的资料库不在暂存位置旁边。
    ResultLocation,
    /// 恢复出的资料库来源不符，不清理。
    LibraryNotOwned,
    /// 恢复出的参考组来源不符，不清理。
    GroupNotOwned,
}

// 不上界面：交给界面时转成错误代码（error_projection），Display 只进日志
impl std::fmt::Display for RestoreProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unfinished => f.write_str("备份没有完成"),
            Self::ManifestUnreadable(e) => write!(f, "读不到清单：{e}"),
            Self::ManifestDamaged(e) => write!(f, "清单已损坏：{e}"),
            Self::ManifestIdMismatch => f.write_str("备份记录与所选日期不符"),
            Self::NotABackup => f.write_str("不是 Kinshoko 备份"),
            Self::NewerVersion(version) => {
                write!(f, "由更新版本的 Kinshoko 写成（格式版本 {version}）")
            }
            Self::LibraryMismatch { name } => write!(f, "资料库“{name}”的数据库快照不符"),
            Self::OriginalMissing { name, file } => write!(f, "资料库“{name}”缺少原图 {file}"),
            Self::DefinitionsConflict(e) => {
                write!(f, "标签定义与当前程序冲突，未恢复内容：{e}")
            }
            Self::GroupUnreadable { name, error } => write!(f, "参考组“{name}”：{error}"),
            Self::GroupMismatch { name } => write!(f, "参考组“{name}”的快照不符"),
            Self::CapturesMismatch { name } => write!(f, "参考组“{name}”的截图快照不符"),
            Self::RoundTripMismatch => f.write_str("恢复后的往返检查不一致，本批次已撤回，可重试"),
            Self::RollbackIncomplete { cause, rollback } => write!(
                f,
                "{cause}；本批次回退未完成：{rollback}。重启或重试恢复时会再次回退"
            ),
            Self::JournalDamaged(e) => write!(f, "内容恢复记录损坏：{e}"),
            Self::JournalMismatch => f.write_str("内容恢复记录身份不符"),
            Self::JournalLocation => f.write_str("内容恢复记录的位置无效"),
            Self::StageNotOwned => f.write_str("内容恢复暂存位置不属于本批次"),
            Self::ResultLocation => f.write_str("内容恢复结果的位置无效"),
            Self::LibraryNotOwned => f.write_str("内容恢复结果身份不符，不清理现有资料库"),
            Self::GroupNotOwned => f.write_str("内容恢复参考组身份不符，不清理现有参考组"),
        }
    }
}

impl From<RestoreProblem> for BackupError {
    fn from(problem: RestoreProblem) -> Self {
        BackupError::Incomplete(Box::new(problem))
    }
}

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

impl From<crate::package::PackageError> for BackupError {
    fn from(e: crate::package::PackageError) -> Self {
        BackupError::Package(e)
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

/// 一处备份里的全部日期，两份各自新的在前。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SnapshotList {
    pub snapshots: Vec<SnapshotSummary>,
    /// 读不了的日期：要让画师看到，不能当成没有。
    pub unreadable: Vec<UnreadableSnapshot>,
}

/// 清单读不了、恢复不了的一天。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UnreadableSnapshot {
    /// 快照目录的名字。
    pub id: String,
    /// 从目录名认出的本地日期与时间；目录改过名、认不出时为 `None`。目录名没记时区，偏移写 0。
    pub created_at: Option<Stamp>,
    #[ts(as = "ErrorKind")]
    pub reason: Failure,
}

impl UnreadableSnapshot {
    pub(super) fn new(id: String, error: BackupError) -> Self {
        Self {
            created_at: snapshot_time(&id),
            id,
            reason: match error {
                BackupError::Incomplete(why) => Failure::project(*why),
                error => Failure::project(error),
            },
        }
    }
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
    /// 原参考组的新建时间（毫秒）。
    #[ts(type = "number")]
    pub created_at: i64,
}

/// 往返检查的一项。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CheckPart {
    pub checked: u32,
    #[ts(as = "Vec<ErrorKind>")]
    pub problems: Vec<BackupProblem>,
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

/// 内容已恢复、还没登记到本设备的一个资料库，与没登记上的原因。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UnregisteredLibrary {
    pub id: String,
    /// 恢复出的文件夹名。
    pub name: String,
    #[ts(type = "string")]
    pub root: std::path::PathBuf,
    #[ts(as = "ErrorKind")]
    pub reason: Failure,
}

/// 一次恢复里还没登记的资料库。重试核对批次和图库身份，不用再读备份（ADR 0021）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UnregisteredRestore {
    pub restore_id: String,
    pub libraries: Vec<UnregisteredLibrary>,
}

/// 把一轮补登记的结果并进 `current`。补登记可能在断开的网络盘上等很久，期间别的恢复会往 `current` 里
/// 添新的批次：只换掉这一轮试过的（`tried`），别的批次不动。`left` 里日志（`pending`）已经不等登记的不要。
pub fn merge_unregistered(
    current: &mut Vec<UnregisteredRestore>,
    tried: &[super::super::PendingRestore],
    mut left: Vec<UnregisteredRestore>,
    pending: &[super::super::PendingRestore],
) {
    let attempted =
        |restore: &UnregisteredRestore| tried.iter().any(|batch| batch.id == restore.restore_id);
    current.retain(|restore| !attempted(restore));
    left.retain(attempted);
    left.retain_mut(|restore| {
        let waiting = pending.iter().find(|batch| batch.id == restore.restore_id);
        restore.libraries.retain(|library| {
            waiting.is_some_and(|batch| batch.libraries.iter().any(|l| l.id == library.id))
        });
        !restore.libraries.is_empty()
    });
    current.extend(left);
}

/// 从等登记的名单里去掉已经登记的（画师也可能从“打开图库”自己登记），返回名单变没变。
pub fn drop_registered(
    current: &mut Vec<UnregisteredRestore>,
    registered: &dyn Fn(&str) -> bool,
) -> bool {
    let count = |all: &[UnregisteredRestore]| all.iter().map(|r| r.libraries.len()).sum::<usize>();
    let before = count(current);
    current.retain_mut(|restore| {
        restore.libraries.retain(|library| !registered(&library.id));
        !restore.libraries.is_empty()
    });
    count(current) != before
}

/// 内容已恢复并核对的一批，还没登记到本设备。不能直接交给界面：调用方登记后用 [`Self::report`]
/// 交代哪些没登记上，才得到 [`RestoreReport`]。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestoredBatch {
    pub id: String,
    pub snapshot_id: String,
    pub libraries: Vec<RestoredLibrary>,
    pub groups: Vec<RestoredGroup>,
    pub check: RoundTripCheck,
}

impl RestoredBatch {
    pub fn report(self, unregistered: Option<UnregisteredRestore>) -> RestoreReport {
        RestoreReport {
            snapshot_id: self.snapshot_id,
            libraries: self.libraries,
            groups: self.groups,
            check: self.check,
            unregistered,
        }
    }
}

/// 一次恢复的结果。有这份结果时内容都已在盘上；没登记上的资料库另列，不算恢复失败。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoreReport {
    pub snapshot_id: String,
    pub libraries: Vec<RestoredLibrary>,
    pub groups: Vec<RestoredGroup>,
    pub check: RoundTripCheck,
    /// 全部登记好时为 `null`。
    pub unregistered: Option<UnregisteredRestore>,
}

/// 选中的资料库读不到：本设备没登记，或资料库本身打不开。
pub(crate) enum SourceProblem {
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

#[cfg(test)]
mod backup_restore_tests;
#[cfg(test)]
mod projection_tests;
