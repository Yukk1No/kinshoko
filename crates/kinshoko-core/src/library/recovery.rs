//! 打开资料库时的对账：先按 pending 撤回中断的导入项，再接受读写。
//!
//! - 每条剩下的 pending 都是没有提交的导入项：删掉它的暂存文件；它发布的原文件若没有
//!   参考图引用、内容与预期一致、且不是发布前就已存在的文件，也删掉；最后结束 pending。
//!   先删文件再删记录，对账本身中断后重来也安全。
//! - 后台清理无人持有的暂存文件，再盘点孤立原文件。
//! - 永久删除（#67）已提交、原文件还没清除的，接着清除。
//! - `originals/` 里没有参考图引用的其他文件只报告，不删除。

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use rusqlite::Connection;

use crate::error_projection::Failure;

use super::import::Pending;
use super::types::RecoveryReport;
use super::{Error, ORIGINALS_DIR, STAGING_DIR};

pub(super) fn reconcile(conn: &mut Connection, root: &Path) -> Result<RecoveryReport, Error> {
    let started = std::time::Instant::now();
    let guard = super::import::lock_file(root, ".import.lock")?;
    guard.lock()?;
    let pending = {
        let mut stmt = conn.prepare(
            "SELECT id, sha256, size, staging_path, rel_path, target_existed, location
             FROM import_pending ORDER BY created_at, rowid",
        )?;
        stmt.query_map([], |row| {
            Ok(Pending {
                id: row.get(0)?,
                sha: row.get(1)?,
                size: row.get(2)?,
                staging_path: row.get(3)?,
                staging_file: None,
                rel_path: row.get(4)?,
                target_existed: row.get(5)?,
                location: row.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?
    };

    undo(conn, root, &pending)?;

    // 永久删除提交后没来得及清除的原文件，接着清。
    for sha in super::permanent_delete::clear_removals(conn, root)? {
        super::thumbnail::remove_for(root, &sha);
    }

    crate::diagnostics::took("资料库：对账（中断的导入、待清原文件）", started, None);
    Ok(RecoveryReport {
        interrupted: pending
            .into_iter()
            .map(|p| PathBuf::from(p.location))
            .collect(),
        ..RecoveryReport::default()
    })
}

/// Sweep only after open. The publication lock protects files between releasing their
/// private staging lock and linking/renaming them. The creation lock covers create+lock.
fn sweep_staging(
    root: &Path,
    library_id: &str,
    cancelled: &impl Fn() -> bool,
) -> Result<u32, Error> {
    if cancelled() {
        return Ok(0);
    }
    let Some(_guard) = super::import::publication_lock(root, cancelled)? else {
        return Ok(0);
    };
    if super::Library::inspect(root)?.id != library_id {
        return Err(Error::SourceChanged);
    }
    let mut discarded = 0;
    let staging_guard = super::import::lock_file(root, ".staging.lock")?;
    staging_guard.lock()?;
    if let Ok(entries) = std::fs::read_dir(root.join(STAGING_DIR)) {
        for entry in entries.flatten() {
            if cancelled() {
                break;
            }
            let path = entry.path();
            let removed = if path.is_dir() {
                std::fs::remove_dir_all(&path)
            } else {
                // Another process can be preparing this file without an intent yet.
                let Ok(file) = std::fs::File::open(&path) else {
                    continue;
                };
                if file.try_lock().is_err() {
                    continue;
                }
                drop(file);
                std::fs::remove_file(&path)
            };
            if removed.is_ok() {
                discarded += 1;
            }
        }
    }

    Ok(discarded)
}

/// Keep every retry location until the whole batch can be reported. File cleanup
/// can be replayed, so only the pending deletes need a transaction.
pub(super) fn undo(conn: &mut Connection, root: &Path, pending: &[Pending]) -> Result<(), Error> {
    if pending.is_empty() {
        return Ok(());
    }
    for p in pending {
        undo_files(conn, root, p)?;
    }
    let tx = conn.transaction()?;
    {
        let mut delete = tx.prepare_cached("DELETE FROM import_pending WHERE id = ?1")?;
        for p in pending {
            delete.execute([&p.id])?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn undo_files(conn: &Connection, root: &Path, p: &Pending) -> Result<(), Error> {
    fn if_present<T>(operation: std::io::Result<T>) -> std::io::Result<Option<T>> {
        match operation {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }
    if_present(std::fs::remove_file(root.join(&p.staging_path)))?;
    if !p.target_existed {
        let referenced: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM image WHERE rel_path = ?1)",
            [&p.rel_path],
            |row| row.get(0),
        )?;
        let target = root.join(&p.rel_path);
        if !referenced
            && if_present(std::fs::metadata(&target))?.is_some_and(|m| m.len() == p.size as u64)
            && if_present(super::hash_file(&target))?.as_deref() == Some(p.sha.as_str())
        {
            if_present(std::fs::remove_file(target))?;
        }
    }
    Ok(())
}

/// Status of the inventory requested when opening an existing writable library.
#[derive(Debug)]
pub enum OrphanScanStatus<'a> {
    NotRequested,
    Scanning,
    Complete(&'a RecoveryReport),
    Failed(&'a Failure),
}

#[derive(Default)]
pub(super) struct Recovery {
    required: RecoveryReport,
    scan: Option<Arc<OnceLock<Result<RecoveryReport, Failure>>>>,
}

impl Recovery {
    pub(super) fn start(
        root: PathBuf,
        library_id: String,
        required: RecoveryReport,
    ) -> Result<Self, Error> {
        let result = Arc::new(OnceLock::new());
        let worker = Arc::clone(&result);
        let mut report = required.clone();
        std::thread::Builder::new()
            .name("kinshoko-orphans".into())
            .spawn(move || {
                let started = std::time::Instant::now();
                let cancelled = || Arc::strong_count(&worker) == 1;
                let scanned = sweep_staging(&root, &library_id, &cancelled).and_then(|count| {
                    report.discarded_staging = count;
                    orphans(&root, cancelled)
                });
                if let Some(scanned) = scanned.transpose() {
                    let _ = worker.set(scanned.map_err(Failure::project).map(|paths| {
                        report.orphans = paths;
                        report
                    }));
                }
                crate::diagnostics::took("资料库：对账（找孤立原文件）", started, None);
            })?;
        Ok(Self {
            required,
            scan: Some(result),
        })
    }

    pub(super) fn status(&self) -> OrphanScanStatus<'_> {
        match self.scan.as_ref().map(|scan| scan.get()) {
            None => OrphanScanStatus::NotRequested,
            Some(None) => OrphanScanStatus::Scanning,
            Some(Some(Ok(report))) => OrphanScanStatus::Complete(report),
            Some(Some(Err(error))) => OrphanScanStatus::Failed(error),
        }
    }

    pub(super) fn report(&self) -> &RecoveryReport {
        self.scan
            .as_ref()
            .and_then(|scan| scan.wait().as_ref().ok())
            .unwrap_or(&self.required)
    }
}

/// Inventory disk first. A file published during the walk is protected by either its
/// durable intent or its image row in the subsequent single SQLite snapshot.
pub(super) fn orphans(
    root: &Path,
    cancelled: impl Fn() -> bool,
) -> Result<Option<Vec<PathBuf>>, Error> {
    let mut files = HashSet::new();
    let mut stack = vec![PathBuf::from(ORIGINALS_DIR)];
    while let Some(rel) = stack.pop() {
        if cancelled() {
            return Ok(None);
        }
        for entry in std::fs::read_dir(root.join(&rel))? {
            if cancelled() {
                return Ok(None);
            }
            let entry = entry?;
            let child = rel.join(entry.file_name());
            if entry.file_type()?.is_dir() {
                stack.push(child);
            } else {
                files.insert(child);
            }
        }
    }
    let conn = super::store::inspect_db(&root.join(super::DB_FILE))?;
    let mut stmt =
        conn.prepare("SELECT rel_path FROM image UNION ALL SELECT rel_path FROM import_pending")?;
    for path in stmt.query_map([], |row| row.get::<_, String>(0))? {
        if cancelled() {
            return Ok(None);
        }
        files.remove(Path::new(&path?));
    }
    let mut found: Vec<_> = files.into_iter().collect();
    found.sort();
    Ok(Some(found))
}

impl super::Library {
    /// Poll the open-time inventory without waiting for disk traversal.
    pub fn orphan_scan_status(&self) -> OrphanScanStatus<'_> {
        self.inner.recovery.status()
    }

    /// Explicit full inventory, including files added after opening.
    pub fn inspect_orphans(&self) -> Result<Vec<PathBuf>, Error> {
        Ok(orphans(&self.inner.root, || false)?.expect("uninterrupted inventory"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error_projection::ErrorKind;

    #[test]
    fn missing_library_is_a_failed_inventory() {
        let root = tempfile::tempdir().unwrap();
        let recovery = Recovery::start(
            root.path().into(),
            "missing".into(),
            RecoveryReport::default(),
        )
        .unwrap();
        recovery.report();
        assert!(
            matches!(recovery.status(), OrphanScanStatus::Failed(failure) if matches!(failure.kind, ErrorKind::NotALibrary { .. }))
        );
    }
}
