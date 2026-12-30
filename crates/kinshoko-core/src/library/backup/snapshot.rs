use std::cell::RefCell;
use std::path::Path;
use std::sync::mpsc::{self, Sender};
use std::time::{Duration, Instant};

use rusqlite::Connection;
use rusqlite::backup::{Backup, StepResult};

use super::{
    DB_FILE, Error, Library, LibrarySnapshot, OriginalsLease, checked_connection, curation,
    originals, store,
};
use crate::library::fault;

pub(crate) enum SnapshotError {
    Source(Error),
    WriteCopy(Error),
    ReadCopy(Error),
}

const BUSY_LIMIT: Duration = Duration::from_secs(5);
const RETRY_INTERVAL: Duration = Duration::from_millis(50);

type CancelCheck = Sender<Sender<()>>;

thread_local! {
    static CANCEL_CHECK: RefCell<Option<CancelCheck>> = const { RefCell::new(None) };
}

fn check_cancel() -> Result<(), Error> {
    CANCEL_CHECK.with_borrow(|slot| {
        let Some(check) = slot else {
            return Ok(());
        };
        let (reply, answer) = mpsc::channel();
        if check.send(reply).is_err() || answer.recv().is_err() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::Interrupted,
                "SQLite snapshot cancelled",
            )
            .into());
        }
        Ok(())
    })
}

impl Library {
    // The shared multi-library preparation has no callback parameter. Keep the borrowed,
    // possibly non-Sync callback on its caller, scoped to one export's worker.
    pub(crate) fn with_snapshot_cancel<T: Send>(
        cancel: &dyn Fn() -> bool,
        prepare: impl FnOnce() -> T + Send,
    ) -> std::io::Result<Option<T>> {
        std::thread::scope(|scope| {
            let (check, requests) = mpsc::channel();
            let worker = std::thread::Builder::new().spawn_scoped(scope, move || {
                CANCEL_CHECK.set(Some(check));
                let result = prepare();
                CANCEL_CHECK.set(None);
                result
            })?;
            for reply in requests {
                if cancel() {
                    // Disconnect so further libraries also stop before opening a database.
                    return Ok(None);
                }
                let _ = reply.send(());
            }
            Ok(Some(
                worker
                    .join()
                    .unwrap_or_else(|e| std::panic::resume_unwind(e)),
            ))
        })
    }

    /// 取得原文件租约，再用 SQLite Online Backup 把数据库一致地快照到 `into` 下，依赖清单与整理信息
    /// 摘要都按快照读出。`into` 不存在时建立。
    pub fn snapshot_at(
        root: &Path,
        expected_id: &str,
        into: &Path,
    ) -> Result<LibrarySnapshot, Error> {
        Self::snapshot_for_backup(root, expected_id, into).map_err(|error| match error {
            SnapshotError::Source(e) | SnapshotError::WriteCopy(e) | SnapshotError::ReadCopy(e) => {
                e
            }
        })
    }

    pub(crate) fn snapshot_for_backup(
        root: &Path,
        expected_id: &str,
        into: &Path,
    ) -> Result<LibrarySnapshot, SnapshotError> {
        check_cancel().map_err(SnapshotError::WriteCopy)?;
        let (library, source) =
            checked_connection(root, expected_id).map_err(SnapshotError::Source)?;
        let lease = OriginalsLease::take(root, &library.id).map_err(SnapshotError::Source)?;
        let database = into.join(DB_FILE);
        write_copy(&source, into, &database, BUSY_LIMIT).map_err(SnapshotError::WriteCopy)?;
        let conn = store::inspect_db(&database).map_err(SnapshotError::ReadCopy)?;
        Ok(LibrarySnapshot {
            originals: originals(&conn, &library.root).map_err(SnapshotError::ReadCopy)?,
            curation: curation(&conn, None).map_err(SnapshotError::ReadCopy)?,
            database,
            library,
            _lease: lease,
        })
    }
}

fn retry_backup(
    limit: Duration,
    mut step: impl FnMut() -> rusqlite::Result<StepResult>,
) -> Result<(), Error> {
    let mut blocked_since = None;
    loop {
        check_cancel()?;
        if blocked_since.is_some_and(|start: Instant| start.elapsed() >= limit) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "SQLite snapshot timed out waiting for a database lock",
            )
            .into());
        }
        match step()? {
            StepResult::Done => return Ok(()),
            StepResult::More => blocked_since = None,
            _ => {
                let start = blocked_since.get_or_insert_with(Instant::now);
                check_cancel()?;
                std::thread::sleep(RETRY_INTERVAL.min(limit.saturating_sub(start.elapsed())));
            }
        }
    }
}

fn write_copy(
    source: &Connection,
    into: &Path,
    database: &Path,
    limit: Duration,
) -> Result<(), Error> {
    std::fs::create_dir_all(into)?;
    let database = store::sqlite_path(database)?;
    let created = match std::fs::File::create_new(&database) {
        Ok(_) => true,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => false,
        Err(e) => return Err(e.into()),
    };
    let result = copy_pages(source, &database, limit);
    if created && result.is_err() {
        crate::package::cleanup::remove_temporary("Unfinished snapshot cleanup failed", || {
            std::fs::remove_file(&database)
        });
    }
    result
}

fn copy_pages(source: &Connection, database: &Path, limit: Duration) -> Result<(), Error> {
    let mut copy = Connection::open(database)?;
    // A single SQLite busy handler must not consume the whole cancellation window.
    // The upgrade connection is reused for migration, so restore its previous timeout.
    let timeout: u32 = source.pragma_query_value(None, "busy_timeout", |row| row.get(0))?;
    copy.busy_timeout(Duration::ZERO)?;
    source.busy_timeout(Duration::ZERO)?;
    let result = (|| -> Result<(), Error> {
        // Pin one read snapshot across page batches, even with concurrent WAL writes.
        let _read = source
            .is_autocommit()
            .then(|| source.unchecked_transaction())
            .transpose()?;
        let backup = Backup::new(source, &mut copy)?;
        fault::storage("backup_database_copy")?;
        let mut pinned = false;
        retry_backup(limit, || {
            if !pinned {
                if let Err(error) =
                    source.query_row("SELECT count(*) FROM sqlite_schema", [], |_| Ok(()))
                {
                    return match error.sqlite_error_code() {
                        Some(rusqlite::ErrorCode::DatabaseBusy) => Ok(StepResult::Busy),
                        Some(rusqlite::ErrorCode::DatabaseLocked) => Ok(StepResult::Locked),
                        _ => Err(error),
                    };
                }
                pinned = true;
            }
            backup.step(256)
        })
    })();
    source.busy_timeout(Duration::from_millis(timeout.into()))?;
    result?;
    // 快照是一个自足的文件，不带 -wal。
    copy.pragma_update(None, "journal_mode", "DELETE")?;
    Ok(())
}

impl Library {
    /// No reconciliation or activation. Keep the pre-upgrade database next to its
    /// originals. SQLite's online backup includes changes still in the WAL.
    pub(crate) fn upgrade_at(
        root: &Path,
        expected_id: &str,
    ) -> Result<Option<std::path::PathBuf>, Error> {
        let path = store::sqlite_path(&root.join(DB_FILE))?;
        let mut source = crate::sqlite::open_existing(path)?;
        let id: String = source.query_row("SELECT id FROM library", [], |row| row.get(0))?;
        if id != expected_id {
            return Err(Error::NotALibrary(root.to_owned()));
        }
        if store::is_current(&source)? {
            return Ok(None);
        }
        let stem = format!("library.before-upgrade-{}", uuid::Uuid::now_v7().simple());
        let pending = root.join(format!(".{stem}.tmp"));
        let backup = root.join(format!("{stem}.sqlite"));
        if let Err(error) = write_copy(&source, root, &pending, BUSY_LIMIT).and_then(|()| {
            if !crate::sqlite::quick_check_copy(store::sqlite_path(&pending)?)? {
                return Err(Error::LibraryUpgradeVerification);
            }
            Ok(std::fs::rename(&pending, &backup)?)
        }) {
            let _ = std::fs::remove_file(&pending);
            return Err(error);
        }
        store::migrate(&mut source)?;
        Ok(Some(backup))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_recovers_after_busy_and_locked() {
        let mut steps = [StepResult::Busy, StepResult::Locked, StepResult::Done].into_iter();
        retry_backup(Duration::from_secs(5), || Ok(steps.next().unwrap())).unwrap();
        assert!(steps.next().is_none());
    }

    #[test]
    fn snapshot_times_out_and_removes_the_unfinished_copy() {
        let dir = tempfile::tempdir().unwrap();
        let source = Connection::open_in_memory().unwrap();
        source
            .execute_batch("CREATE TABLE t(x); BEGIN; INSERT INTO t VALUES(1);")
            .unwrap();
        let pending = dir.path().join(".before-upgrade.tmp");
        let error =
            write_copy(&source, dir.path(), &pending, Duration::from_millis(75)).unwrap_err();
        assert!(matches!(error, Error::Io(e) if e.kind() == std::io::ErrorKind::TimedOut));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        source.execute_batch("COMMIT").unwrap();
        write_copy(&source, dir.path(), &pending, BUSY_LIMIT).unwrap();
        let copy = Connection::open(pending).unwrap();
        assert_eq!(
            copy.query_row("SELECT x FROM t", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }

    #[test]
    fn snapshot_can_cancel_between_page_batches_and_retry() {
        let dir = tempfile::tempdir().unwrap();
        let pending = dir.path().join("copy.sqlite");
        let source = || {
            let conn = Connection::open_in_memory().unwrap();
            conn.execute_batch("CREATE TABLE t(x); INSERT INTO t VALUES(zeroblob(8388608));")
                .unwrap();
            conn
        };
        let checks = std::cell::Cell::new(0);
        let result = Library::with_snapshot_cancel(
            &|| {
                checks.set(checks.get() + 1);
                checks.get() == 2
            },
            {
                let dir = dir.path();
                let target = &pending;
                move || write_copy(&source(), dir, target, BUSY_LIMIT)
            },
        )
        .unwrap();
        assert!(result.is_none());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        write_copy(&source(), dir.path(), &pending, BUSY_LIMIT).unwrap();
        let copy = Connection::open(pending).unwrap();
        assert_eq!(
            copy.query_row("SELECT length(x) FROM t", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            8388608
        );
    }

    #[test]
    fn snapshot_page_batches_share_one_wal_read_transaction() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.sqlite");
        let target = dir.path().join("copy.sqlite");
        let writer = Connection::open(&source).unwrap();
        writer
            .execute_batch(
                "PRAGMA journal_mode=WAL;
             CREATE TABLE t(version, data);
             INSERT INTO t VALUES(1, zeroblob(8388608));",
            )
            .unwrap();
        let checks = std::cell::Cell::new(0);
        Library::with_snapshot_cancel(
            &|| {
                checks.set(checks.get() + 1);
                if checks.get() == 2 {
                    writer.execute("UPDATE t SET version=2", []).unwrap();
                }
                false
            },
            || {
                write_copy(
                    &Connection::open(&source).unwrap(),
                    dir.path(),
                    &target,
                    BUSY_LIMIT,
                )
            },
        )
        .unwrap()
        .unwrap()
        .unwrap();
        assert!(checks.get() > 1);
        let copy = Connection::open(target).unwrap();
        assert_eq!(
            copy.query_row("SELECT version FROM t", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}
