//! Recoverable publication of one content-restore batch. Never owns pre-existing content.
//!
//! 一批恢复分两段，由日志的版本号区分（ADR 0021）：
//!
//! - [`PUBLISHING`]：还没核对完。失败或中断时整批撤回。
//! - [`REGISTERING`]：内容已核对，只差登记到本设备。不再撤回；[`pending_restores`] 列出还没登记的，
//!   调用方登记后用 [`settle_restores`] 销账。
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
    remove_stage(&journal.stage)?;
    if journal.libraries.is_empty() {
        fs::remove_file(path)?;
    }
    Ok(())
}

/// 最后才删 `owner`：中途失败时暂存仍认得出属于哪一批。
fn remove_stage(stage: &Path) -> std::io::Result<()> {
    let entries = match fs::read_dir(stage) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        if entry.file_name() == "owner" {
            continue;
        }
        if entry.file_type()?.is_dir() {
            fs::remove_dir_all(entry.path())?;
        } else {
            fs::remove_file(entry.path())?;
        }
    }
    match fs::remove_file(stage.join("owner")) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    fs::remove_dir(stage)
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
        if journal.version == PUBLISHING && stage_without_owner(&journal)? {
            // 旧版本恢复成功后清暂存只清掉一部分：内容早已核对过，改为等登记，不能当半成品撤回。
            // 撤回时先删内容再清暂存，那种情况下这里已经没有资料库，只剩收尾。
            journal.version = REGISTERING;
            journal.libraries.retain(|owned| owned.root.exists());
            crate::atomic_file::replace_json(&path, &journal)?;
        }
        if journal.version == REGISTERING {
            continue;
        }
        rollback(&journal, groups)?;
        fs::remove_file(path)?;
        recovered += 1;
    }
    Ok(recovered)
}

fn stage_without_owner(journal: &Journal) -> std::io::Result<bool> {
    Ok(journal.stage.try_exists()? && !journal.stage.join("owner").try_exists()?)
}

/// 全部日志，连同各自的路径；身份与暂存位置都已核对，可以按它清理。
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
    Ok(())
}

fn rollback(journal: &Journal, groups: &ReferenceGroups) -> Result<(), BackupError> {
    if journal.stage.exists() && fs::read(journal.stage.join("owner"))? != journal.id.as_bytes() {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    // Validate all identities before deleting anything, including after a user moved/replaced a path.
    for restored in &journal.libraries {
        let info = restored;
        if info.root.parent() != journal.stage.parent() || info.root == journal.stage {
            return Err(RestoreProblem::ResultLocation.into());
        }
        if !info.root.exists() {
            continue;
        }
        let library = Library::open_read_only(&info.root, &info.id)?;
        if !library
            .restore_provenance()?
            .iter()
            .any(|p| p.old_library_id == restored.old_id && p.backup_id == journal.backup_id)
        {
            return Err(RestoreProblem::LibraryNotOwned.into());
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
    for restored in &journal.libraries {
        if restored.root.exists() {
            fs::remove_dir_all(&restored.root)?;
        }
    }
    Ok(remove_stage(&journal.stage)?)
}
