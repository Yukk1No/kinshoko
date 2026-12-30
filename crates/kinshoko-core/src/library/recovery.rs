//! Opening a library withdraws interrupted publications under the publication lock.
//! The private staging file is a durable witness of the rename until SQLite has
//! replaced the intents with retry-only receipts. A receipt owns no file.
//! Unrecognised originals are inventoried in the background, never swept.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use rusqlite::Connection;

use crate::error_projection::Failure;

use super::import::Pending;
use super::types::RecoveryReport;
use super::{Error, ORIGINALS_DIR, STAGING_DIR};

pub(super) mod ownership;

#[derive(Default)]
pub(super) struct Reconciled {
    report: RecoveryReport,
    receipts: Vec<String>,
}

pub(super) fn reconcile(conn: &mut Connection, root: &Path) -> Result<Reconciled, Error> {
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

    // Recovered databases carry paths from the source device. Validate the
    // entire active batch before the first filesystem mutation.
    for item in pending.iter().filter(|item| !item.rel_path.is_empty()) {
        if !super::backup::safe_key(&item.rel_path)
            || !matches!(item.staging_path.split_once('/'), Some((STAGING_DIR, name))
                if super::backup::safe_component(name) && !name.contains('/'))
        {
            return Err(Error::NotALibrary(root.to_owned()));
        }
    }
    {
        let mut removals = conn.prepare("SELECT rel_path FROM original_removal")?;
        let mut rows = removals.query([])?;
        while let Some(row) = rows.next()? {
            if !super::backup::safe_key(&row.get::<_, String>(0)?) {
                return Err(Error::NotALibrary(root.to_owned()));
            }
        }
    }
    withdraw(conn, root, &pending, true)?;

    // 永久删除提交后没来得及清除的原文件，接着清。
    let removed = super::permanent_delete::clear_removals(conn, root)?;
    super::thumbnail::remove_many(root, &removed);

    crate::diagnostics::took("资料库：对账（中断的导入、待清原文件）", started, None);
    Ok(Reconciled {
        receipts: pending.iter().map(|p| p.id.clone()).collect(),
        report: RecoveryReport {
            receipt_id: (!pending.is_empty()).then(|| uuid::Uuid::new_v4().to_string()),
            interrupted: pending
                .into_iter()
                .map(|p| PathBuf::from(p.location))
                .collect(),
            ..RecoveryReport::default()
        },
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
    // A different writer may have crashed since this open. Its private stage
    // and any completed renames are evidence for the next reconciliation.
    let protected = protected_staging(root)?;
    let staging_guard = super::import::lock_file(root, ".staging.lock")?;
    staging_guard.lock()?;
    if let Ok(entries) = std::fs::read_dir(root.join(STAGING_DIR)) {
        for entry in entries.flatten() {
            if cancelled() {
                break;
            }
            let path = entry.path();
            if protected.contains(&path) {
                continue;
            }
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

fn protected_staging(root: &Path) -> Result<HashSet<PathBuf>, Error> {
    let db = super::store::inspect_db(&root.join(super::DB_FILE))?;
    let mut query = db.prepare(
        "SELECT rel_path, staging_path FROM import_pending WHERE rel_path <> ''
         UNION ALL SELECT rel_path, NULL FROM original_removal",
    )?;
    let mut protected = HashSet::new();
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let rel = row.get::<_, String>(0)?;
        protected.insert(retired(root, &rel));
        protected.insert(ownership::proof(root, &rel));
        if let Some(stage) = row.get::<_, Option<String>>(1)? {
            protected.insert(root.join(stage));
        }
    }
    Ok(protected)
}

fn retired(root: &Path, rel: &str) -> PathBuf {
    use sha2::{Digest, Sha256};
    root.join(STAGING_DIR)
        .join(format!(".retired-{:x}", Sha256::digest(rel.as_bytes())))
}

/// Called under the publication lock, before registering any new owner of this path.
/// A crash or failed unlink can leave the previous withdrawal's witness behind.
/// First settle any old debt and turn interrupted imports into retry-only receipts.
/// Otherwise losing the witness could rearm a deletion, or the old intent could
/// block cleanup of the next original. If either step fails, do not publish.
pub(super) fn prepare_publication(inner: &super::Inner, rel: &str) -> Result<(), Error> {
    let private = retired(&inner.root, rel);
    if !private.try_exists()? && !ownership::resume_detached(inner, rel)? {
        return Ok(());
    }
    let rel = rel.to_owned();
    inner.commit(move |tx, _| {
        tx.execute(
            "UPDATE import_pending SET rel_path='', target_existed=1 WHERE rel_path=?1",
            [&rel],
        )?;
        tx.execute("DELETE FROM original_removal WHERE rel_path=?1", [&rel])?;
        Ok(())
    })?;
    std::fs::remove_file(private)?;
    Ok(())
}

/// Rename, never unlink and then checkpoint. The destination is shared by all
/// interrupted intents until the next publication. Even a byte-identical replacement
/// at the public name is out of bounds once the private name exists.
pub(super) fn retire(
    root: &Path,
    rel: &str,
    sha: &str,
    size: Option<i64>,
    stamp: Option<&str>,
) -> std::io::Result<PathBuf> {
    let private = retired(root, rel);
    if private.try_exists()? {
        return Ok(private);
    }
    if ownership::withdraw(&root.join(rel), &private, sha, size, stamp)? {
        super::fault::hit("recovery_after_withdrawal");
        return Ok(private);
    }
    // Missing or foreign: record the decision too, before processing another row.
    std::fs::File::create_new(&private)?;
    Ok(private)
}

/// A live import rolls back only its own intent. Its caller already has the error.
pub(super) fn undo(conn: &mut Connection, root: &Path, pending: &[Pending]) -> Result<(), Error> {
    withdraw(conn, root, pending, false)
}

// The publication lock excludes image publication and removal debt changes until
// withdrawal finishes. Only these two path checks can share a snapshot.
fn protected_paths(
    conn: &mut Connection,
    pending: &[&Pending],
) -> rusqlite::Result<HashSet<String>> {
    let tx = conn.transaction()?;
    tx.execute_batch(
        "CREATE TEMP TABLE withdrawal_paths(rel_path TEXT PRIMARY KEY) WITHOUT ROWID",
    )?;
    {
        let mut insert = tx.prepare("INSERT OR IGNORE INTO temp.withdrawal_paths VALUES(?1)")?;
        for p in pending.iter().filter(|p| !p.target_existed) {
            insert.execute([&p.rel_path])?;
        }
    }
    // Drive the unindexed scan from image, probing the small temporary set.
    let paths = tx.prepare(
        "SELECT w.rel_path FROM image i CROSS JOIN temp.withdrawal_paths w ON w.rel_path=i.rel_path
         UNION ALL
         SELECT w.rel_path FROM temp.withdrawal_paths w JOIN original_removal r ON r.rel_path=w.rel_path",
    )?.query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
    tx.rollback()?; // Discard the temporary table before any durable staging updates.
    Ok(paths)
}

fn withdraw(
    conn: &mut Connection,
    root: &Path,
    pending: &[Pending],
    report: bool,
) -> Result<(), Error> {
    let active: Vec<_> = pending.iter().filter(|p| !p.rel_path.is_empty()).collect();
    if active.is_empty() {
        return Ok(());
    }
    let library: String = conn.query_row("SELECT id FROM library", [], |r| r.get(0))?;
    let cleanup = super::backup::try_cleanup(root, &library)?;
    let mut retired_files = HashSet::new();
    let mut deferred = Vec::new();
    let mut protected = None;
    for (index, p) in active.iter().enumerate() {
        let staging = root.join(&p.staging_path);
        // If the private stage is still present, publication has not finished.
        // Give up the public name durably before losing that evidence. A
        // matching file may have been supplied by someone else in the meantime.
        if staging.try_exists()? {
            if !p.target_existed {
                conn.execute(
                    "UPDATE import_pending SET target_existed=1 WHERE id=?1",
                    [&p.id],
                )?;
            }
            std::fs::remove_file(staging)?;
            continue;
        }
        if p.target_existed {
            continue;
        }
        // Defer the scan until a missing stage actually needs a path check.
        let remaining = &active[index..];
        if protected.is_none() && remaining.len() >= 8 {
            protected = Some(protected_paths(conn, remaining)?);
        }
        let claimed = match &protected {
            Some(paths) => paths.contains(&p.rel_path),
            None => conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM image WHERE rel_path=?1)
                 OR EXISTS(SELECT 1 FROM original_removal WHERE rel_path=?1)",
                [&p.rel_path],
                |r| r.get::<_, bool>(0),
            )?,
        };
        if claimed || super::capture_move::sha_reserved(conn, &p.sha)? {
            continue;
        }
        // A live rollback cannot clean through a different pending owner.
        // Transfer the debt: that owner may still be in staging, so its own
        // rollback cannot infer ownership of the file we just published.
        let shared = !report
            && conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM import_pending WHERE rel_path=?1 AND id<>?2)",
                [&p.rel_path, &p.id],
                |r| r.get::<_, bool>(0),
            )?;
        if shared || cleanup.is_none() {
            if ownership::defer(root, p)? {
                deferred.push(*p);
            }
        } else {
            retired_files.insert(retire(
                root,
                &p.rel_path,
                &p.sha,
                Some(p.size),
                ownership::owner(&p.id),
            )?);
        }
    }

    // Exchange the selected intents for receipts in order. An empty relative
    // path is never a publication, and cannot keep a permanent removal alive.
    let tx = conn.transaction()?;
    let mut receipts = Vec::new();
    for p in active {
        let created: i64 = tx
            .prepare_cached("DELETE FROM import_pending WHERE id=?1 RETURNING created_at")?
            .query_row([&p.id], |r| r.get(0))?;
        if report {
            receipts.push((p, created));
        }
    }
    for (p, created) in receipts {
        tx.prepare_cached(
            "INSERT INTO import_pending (id,sha256,size,staging_path,rel_path,target_existed,location,created_at)
             VALUES (?1,?2,?3,?4,'',1,?5,?6)",
        )?.execute(rusqlite::params![p.id,p.sha,p.size,p.staging_path,p.location,created])?;
    }
    for p in deferred {
        tx.execute(
            "INSERT OR IGNORE INTO original_removal (rel_path,sha256) VALUES (?1,?2)",
            [&p.rel_path, &p.sha],
        )?;
    }
    tx.commit()?;
    for path in retired_files {
        std::fs::remove_file(path)?;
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
    required: Reconciled,
    scan: Option<Arc<OnceLock<Result<RecoveryReport, Failure>>>>,
}

#[cfg(test)]
thread_local! {
    pub(super) static SCANS_STARTED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl Recovery {
    pub(super) fn start(
        root: PathBuf,
        library_id: String,
        required: Reconciled,
    ) -> Result<Self, Error> {
        #[cfg(test)]
        SCANS_STARTED.set(SCANS_STARTED.get() + 1);
        let result = Arc::new(OnceLock::new());
        let worker = Arc::clone(&result);
        let mut report = required.report.clone();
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
            .unwrap_or(&self.required.report)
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
    if cancelled() {
        return Ok(None);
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
    /// Reading a report (including through IPC) does not deliver the notice.
    /// A late dismissal from another opening must not consume any newer paths.
    pub fn acknowledge_recovery(&self, receipt_id: &str) -> Result<(), Error> {
        let required = &self.inner.recovery.required;
        if required.report.receipt_id.as_deref() != Some(receipt_id) {
            return Ok(());
        }
        let ids = required.receipts.clone();
        self.inner.commit(move |tx, _| {
            let mut delete =
                tx.prepare_cached("DELETE FROM import_pending WHERE id=?1 AND rel_path=''")?;
            for id in ids {
                delete.execute([id])?;
            }
            Ok(())
        })
    }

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
    fn withdrawal_scans_images_once_for_many_missing_paths() {
        use rusqlite::functions::FunctionFlags;
        use std::sync::atomic::{AtomicUsize, Ordering};

        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("library");
        drop(crate::Library::create(&root, "batch").unwrap());
        let mut db = Connection::open(root.join(crate::library::DB_FILE)).unwrap();
        let visits = Arc::new(AtomicUsize::new(0));
        let counter = visits.clone();
        db.create_scalar_function("visit", 1, FunctionFlags::SQLITE_UTF8, move |ctx| {
            counter.fetch_add(1, Ordering::Relaxed);
            ctx.get::<String>(0)
        })
        .unwrap();
        db.execute_batch(
            "CREATE TEMP TABLE live(path TEXT);
             INSERT INTO live VALUES('live');
             CREATE TEMP VIEW image AS SELECT visit(path) AS rel_path FROM live;
             INSERT INTO original_removal(rel_path,sha256) VALUES('debt','old');",
        )
        .unwrap();
        for n in [1, 7, 8, 32, 256] {
            let mut pending = Vec::new();
            for i in 0..n {
                let rel = match i {
                    1 | 3 => "live".to_string(),
                    2 => "debt".to_string(),
                    _ => format!("missing-{i}"),
                };
                let id = format!("{n}-{i}");
                db.execute("INSERT INTO import_pending(id,sha256,size,staging_path,rel_path,target_existed,location,created_at)
                            VALUES(?1,?1,1,?1,?2,0,?1,0)", [&id,&rel]).unwrap();
                std::fs::write(retired(&root, &rel), b"witness").unwrap();
                pending.push(Pending {
                    id: id.clone(),
                    sha: id.clone(),
                    size: 1,
                    staging_path: id.clone(),
                    staging_file: None,
                    rel_path: rel,
                    target_existed: false,
                    location: id,
                });
            }
            visits.store(0, Ordering::Relaxed);
            withdraw(&mut db, &root, &pending, true).unwrap();
            for p in pending {
                assert_eq!(
                    retired(&root, &p.rel_path).exists(),
                    matches!(p.rel_path.as_str(), "live" | "debt")
                );
            }
            assert_eq!(
                visits.load(Ordering::Relaxed),
                if n < 8 { n } else { 1 },
                "batch {n}"
            );
        }
    }

    #[test]
    fn cancelled_inventory_skips_opening_the_database_after_the_walk() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(ORIGINALS_DIR)).unwrap();
        let walked = std::cell::Cell::new(false);
        assert!(
            orphans(dir.path(), || walked.replace(true))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn reconcile_validates_pending_paths_before_withdrawing_any_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut db =
            super::super::store::create_db(&root.join(super::super::DB_FILE), "test").unwrap();
        std::fs::create_dir(root.join(STAGING_DIR)).unwrap();
        for (id, stage) in [("a", ".staging/first"), ("b", "unrelated")] {
            std::fs::write(root.join(stage), b"keep").unwrap();
            db.execute(
                "INSERT INTO import_pending(id,sha256,size,staging_path,rel_path,target_existed,location,created_at)
                 VALUES(?1,?1,4,?2,'originals/ab/file.png',1,'source',1)",
                [id, stage],
            ).unwrap();
        }
        assert!(reconcile(&mut db, root).is_err());
        assert!(root.join(".staging/first").exists());
        assert!(root.join("unrelated").exists());
    }

    #[test]
    fn missing_library_is_a_failed_inventory() {
        let root = tempfile::tempdir().unwrap();
        let recovery =
            Recovery::start(root.path().into(), "missing".into(), Reconciled::default()).unwrap();
        recovery.report();
        assert!(
            matches!(recovery.status(), OrphanScanStatus::Failed(failure) if matches!(failure.kind, ErrorKind::NotALibrary { .. }))
        );
    }
}
