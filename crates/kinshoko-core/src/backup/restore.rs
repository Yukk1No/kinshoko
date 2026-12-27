//! Recoverable publication of one content-restore batch. Never owns pre-existing content.
//!
//! 一批恢复分两段，由日志的版本号区分（ADR 0021）：
//!
//! - [`PUBLISHING`]：还没核对完。失败或中断时整批撤回。
//! - [`REGISTERING`]：内容已核对，只差登记到本设备。不再撤回；[`pending_restores`] 列出还没登记的，
//!   调用方登记后用 [`settle_restores`] 销账。
mod stage;
use super::target::{BackupError, RestoreProblem, RestoredLibrary, write_synced};
use crate::reference_groups::{GroupError, ReferenceGroup, ReferenceGroups};
use crate::{Library, RestoredLocation};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// 日志版本：正在发布。旧版本程序也认得，照样撤回。
const PUBLISHING: u32 = 1;
/// 日志版本：内容已核对，等登记。旧版本程序不认得这个版本，会停下报错，而不是把核对过的内容撤回。
const REGISTERING: u32 = 2;

static RESTORE_GATE: Mutex<()> = Mutex::new(());
pub(super) fn lock() -> MutexGuard<'static, ()> {
    RESTORE_GATE.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Journal {
    version: u32,
    id: String,
    backup_id: String,
    stage: PathBuf,
    #[serde(default)]
    staged: std::collections::BTreeSet<PathBuf>,
    libraries: Vec<OwnedLibrary>,
    groups: Vec<OwnedGroup>,
}
#[derive(Serialize, Deserialize)]
struct OwnedLibrary {
    id: String,
    old_id: String,
    root: PathBuf,
}
#[derive(Serialize, Deserialize)]
struct OwnedGroup {
    id: String,
    old_id: String,
}

pub(super) struct RestoreBatch<'a> {
    journal: Journal,
    path: PathBuf,
    groups: &'a ReferenceGroups,
    finished: bool,
}
impl<'a> RestoreBatch<'a> {
    pub(super) fn new(
        into: &Path,
        groups: &'a ReferenceGroups,
        backup_id: &str,
    ) -> Result<Self, BackupError> {
        let id = uuid::Uuid::new_v4().simple().to_string();
        let stage = std::path::absolute(into)?.join(format!(".kinshoko-restore-{id}.incomplete"));
        fs::create_dir(&stage)?;
        write_synced(&stage.join("owner"), id.as_bytes())?;
        let dir = groups.restore_journal_dir();
        fs::create_dir_all(&dir)?;
        let batch = Self {
            journal: Journal {
                version: PUBLISHING,
                id: id.clone(),
                backup_id: backup_id.into(),
                stage,
                staged: Default::default(),
                libraries: Vec::new(),
                groups: Vec::new(),
            },
            path: dir.join(format!("{id}.json")),
            groups,
            finished: false,
        };
        batch.save()?;
        Ok(batch)
    }
    pub(super) fn id(&self) -> &str {
        &self.journal.id
    }
    pub(super) fn stage(&self) -> &Path {
        &self.journal.stage
    }
    pub(super) fn prepare(
        &mut self,
        libraries: &[RestoredLibrary],
        groups: &[ReferenceGroup],
    ) -> Result<(), BackupError> {
        self.journal.staged = stage::inventory(&self.journal)?;
        self.journal.libraries = libraries
            .iter()
            .map(|restored| OwnedLibrary {
                id: restored.library.id.clone(),
                old_id: restored.old_id.clone(),
                root: restored.library.root.clone(),
            })
            .collect();
        self.journal.groups = groups
            .iter()
            .map(|group| OwnedGroup {
                id: group.id.clone(),
                old_id: group
                    .restored_from
                    .as_ref()
                    .expect("restored group has provenance")
                    .group_id
                    .clone(),
            })
            .collect();
        self.save()
    }
    fn save(&self) -> Result<(), BackupError> {
        Ok(crate::atomic_file::replace_json(&self.path, &self.journal)?)
    }
    /// 内容已核对：从这里起不再撤回，日志留到 [`settle_restores`] 销账。没写进日志时仍可撤回。
    pub(super) fn commit(&mut self) -> Result<(), BackupError> {
        // 图库目录已经移出暂存。既不重复保存大量原图路径，也不认领日后放回同名位置的内容。
        self.journal
            .staged
            .retain(|path| !path.starts_with(".libraries") || path == Path::new(".libraries"));
        self.journal.version = REGISTERING;
        if let Err(error) = self.save() {
            self.journal.version = PUBLISHING;
            return Err(error);
        }
        self.finished = true;
        crate::library::fault::hit(crate::library::fault::RESTORE_AFTER_COMMIT);
        // 收尾没做完不算恢复失败：日志还在，下次启动或恢复时再清。
        let _ = settle(&self.path, &mut self.journal, &|_| false);
        Ok(())
    }
    pub(super) fn rollback(&mut self) -> Result<(), BackupError> {
        // 发布前主动取消时还没有写清单。
        if self.journal.staged.is_empty() {
            self.journal.staged = stage::inventory(&self.journal)?;
        }
        rollback(&self.journal, self.groups)?;
        fs::remove_file(&self.path)?;
        self.finished = true;
        Ok(())
    }
}
impl Drop for RestoreBatch<'_> {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self.rollback();
        }
    }
}

/// 一批里内容已恢复、还没登记到本设备的资料库。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingRestore {
    pub id: String,
    pub libraries: Vec<RestoredLocation>,
}

impl PendingRestore {
    /// 提示可能比日志旧。缺任一图库时不能拿剩下的差集当成加入成功。
    pub fn matches_retry(&self, id: &str, expected: &[String]) -> bool {
        self.id == id
            && !expected.is_empty()
            && expected
                .iter()
                .all(|id| self.libraries.iter().any(|l| &l.id == id))
    }
}

/// 列出还没登记的恢复批次。只读日志，不需要备份来源。
pub fn pending_restores(groups: &ReferenceGroups) -> Result<Vec<PendingRestore>, BackupError> {
    let _gate = lock();
    Ok(journals(groups)?
        .into_iter()
        .filter(|(_, journal)| journal.version == REGISTERING && !journal.libraries.is_empty())
        .map(|(_, journal)| PendingRestore {
            id: journal.id,
            libraries: journal
                .libraries
                .into_iter()
                .map(|owned| RestoredLocation {
                    id: owned.id,
                    root: owned.root,
                })
                .collect(),
        })
        .collect())
}

/// 销账：`registered` 认得的资料库不再等登记，暂存清干净、一批全部登记后删掉它的日志。要访问恢复到的
/// 位置，它可能在断开的网络盘上：不在启动路径里调用。
pub fn settle_restores(
    groups: &ReferenceGroups,
    registered: &dyn Fn(&str) -> bool,
) -> Result<(), BackupError> {
    let _gate = lock();
    let mut outcome = Ok(());
    for (path, mut journal) in journals(groups)? {
        if journal.version == REGISTERING {
            // 一批没销掉不挡住其余的批次。
            outcome = outcome.and(settle(&path, &mut journal, registered));
        }
    }
    outcome
}

/// 不再登记这一批里的一个资料库（画师把它从列表移除）：只划掉待办，恢复出的文件夹不动。
pub fn forget_restore(
    groups: &ReferenceGroups,
    id: &str,
    library: &str,
) -> Result<(), BackupError> {
    let _gate = lock();
    for (path, mut journal) in journals(groups)? {
        if journal.version == REGISTERING && journal.id == id {
            journal.libraries.retain(|owned| owned.id != library);
            crate::atomic_file::replace_json(&path, &journal)?;
            // 已经划掉了。暂存清不干净不算没移除，下次启动或恢复时再清。
            let _ = settle(&path, &mut journal, &|_| false);
        }
    }
    Ok(())
}

/// 先记下哪些不用再登记，再清暂存：画师之后取消登记的资料库不会因为暂存没清完又被登记回来。
fn settle(
    path: &Path,
    journal: &mut Journal,
    registered: &dyn Fn(&str) -> bool,
) -> Result<(), BackupError> {
    let before = journal.libraries.len();
    journal.libraries.retain(|owned| !registered(&owned.id));
    if journal.libraries.len() != before {
        crate::atomic_file::replace_json(path, journal)?;
    }
    stage::remove(journal)?;
    if journal.libraries.is_empty() {
        fs::remove_file(path)?;
    }
    Ok(())
}

/// Recover unfinished content publication after process interruption. This rolls back only the
/// batch's recorded new identities; a verified batch is left to [`settle_restores`] without touching
/// its location, which may be a disconnected network share. Call on app startup and before retrying a
/// content restore.
pub fn recover_restores(groups: &ReferenceGroups) -> Result<u32, BackupError> {
    let _gate = lock();
    recover(groups)
}
pub(super) fn recover(groups: &ReferenceGroups) -> Result<u32, BackupError> {
    let mut recovered = 0;
    for (path, mut journal) in journals(groups)? {
        if journal.version == PUBLISHING && !stage::owned(&journal)? {
            // rc.1 在删日志前可能已清掉整个暂存或其中的 owner。不能当半成品撤回。
            // 撤回时先删内容再清暂存，那种情况下这里已经没有资料库，只剩收尾。
            journal.version = REGISTERING;
            let mut present = Vec::new();
            for owned in journal.libraries {
                if owned.root.try_exists()? {
                    present.push(owned);
                }
            }
            journal.libraries = present;
            crate::atomic_file::replace_json(&path, &journal)?;
        }
        if journal.version == REGISTERING {
            continue;
        }
        if journal.staged.is_empty() && journal.libraries.is_empty() && journal.groups.is_empty() {
            // 解包途中就中断，还没写清单，也还没有发布任何东西。暂存是这一批自己建的（`owner` 已核对），
            // 里面只有恢复会写的几个目录时整个清掉，不然几十 GB 半成品再也没有记录可查。
            journal.staged = match stage::inventory(&journal) {
                Err(BackupError::Incomplete(problem))
                    if matches!(*problem, RestoreProblem::StageNotOwned) =>
                {
                    Default::default()
                }
                staged => staged?,
            };
        }
        rollback(&journal, groups)?;
        fs::remove_file(path)?;
        recovered += 1;
    }
    Ok(recovered)
}

/// 全部日志，连同各自的路径。这里只核对路径形状，清理时再查实际归属。
fn journals(groups: &ReferenceGroups) -> Result<Vec<(PathBuf, Journal)>, BackupError> {
    let entries = match fs::read_dir(groups.restore_journal_dir()) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut found = Vec::new();
    for entry in entries {
        let path = entry?.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        let journal: Journal = serde_json::from_slice(&fs::read(&path)?)
            .map_err(|e| BackupError::from(RestoreProblem::JournalDamaged(e)))?;
        if path.file_stem().and_then(|s| s.to_str()) != Some(journal.id.as_str()) {
            return Err(RestoreProblem::JournalMismatch.into());
        }
        check_location(&journal)?;
        found.push((path, journal));
    }
    Ok(found)
}

fn check_location(journal: &Journal) -> Result<(), BackupError> {
    if !matches!(journal.version, PUBLISHING | REGISTERING)
        || journal.id.len() != 32
        || !journal.id.chars().all(|c| c.is_ascii_hexdigit())
        || !journal.stage.is_absolute()
        || journal.stage.file_name().and_then(|s| s.to_str())
            != Some(format!(".kinshoko-restore-{}.incomplete", journal.id).as_str())
    {
        return Err(RestoreProblem::JournalLocation.into());
    }
    if journal
        .libraries
        .iter()
        .any(|l| l.root.parent() != journal.stage.parent() || l.root == journal.stage)
    {
        return Err(RestoreProblem::ResultLocation.into());
    }
    Ok(())
}

fn rollback(journal: &Journal, groups: &ReferenceGroups) -> Result<(), BackupError> {
    check_location(journal)?;
    if !stage::owned(journal)? {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    // Validate all identities before deleting anything, including after a user moved/replaced a path.
    let verified = |info: &OwnedLibrary| -> Result<bool, BackupError> {
        if !info.root.try_exists()? {
            return Ok(false);
        }
        if !stage::plain(&fs::symlink_metadata(&info.root)?) {
            return Err(RestoreProblem::LibraryNotOwned.into());
        }
        let library = Library::open_read_only(&info.root, &info.id)?;
        if !library
            .restore_provenance()?
            .iter()
            .any(|p| p.old_library_id == info.old_id && p.backup_id == journal.backup_id)
        {
            return Err(RestoreProblem::LibraryNotOwned.into());
        }
        Ok(true)
    };
    // 第一次没看到的目录，之后即使出现也不删。
    let mut published = Vec::new();
    for restored in &journal.libraries {
        if verified(restored)? {
            published.push(restored);
        }
    }
    for owned in &journal.groups {
        match groups.get(&owned.id) {
            Ok(group)
                if group.restored_from.as_ref().is_some_and(|p| {
                    p.backup_id == journal.backup_id && p.group_id == owned.old_id
                }) => {}
            Err(GroupError::UnknownGroup) => {}
            Ok(_) => {
                return Err(RestoreProblem::GroupNotOwned.into());
            }
            Err(e) => return Err(e.into()),
        }
    }
    for owned in &journal.groups {
        match groups.delete(&owned.id) {
            Ok(()) | Err(GroupError::UnknownGroup) => {}
            Err(e) => return Err(e.into()),
        }
    }
    for restored in published {
        if verified(restored)? {
            fs::remove_dir_all(&restored.root)?;
        }
    }
    stage::remove(journal)
}
