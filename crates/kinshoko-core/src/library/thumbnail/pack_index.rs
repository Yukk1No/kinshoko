//! SQLite connections, writer handoff, and transactions for the cache pack.

use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak};

use rusqlite::Connection;

use super::{MediaCachePack, reader, sql, verified_bytes};
use crate::library::store::sqlite_path;

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS segment(id TEXT PRIMARY KEY, size INTEGER NOT NULL, level INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS segment_level ON segment(level);
    CREATE TABLE IF NOT EXISTS entry(key TEXT PRIMARY KEY, generation TEXT NOT NULL, pos INTEGER NOT NULL, bytes INTEGER NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS entry_generation ON entry(generation);
    DROP INDEX IF EXISTS entry_use;
    CREATE INDEX IF NOT EXISTS entry_use_key ON entry(used,key);
    CREATE TABLE IF NOT EXISTS retired(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS compact(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS usage(total INTEGER NOT NULL);
    INSERT INTO usage SELECT (SELECT coalesce(sum(bytes),0) FROM entry) WHERE NOT EXISTS (SELECT 1 FROM usage);
    CREATE TRIGGER IF NOT EXISTS entry_added AFTER INSERT ON entry BEGIN
        UPDATE usage SET total=total+NEW.bytes; END;
    CREATE TRIGGER IF NOT EXISTS entry_removed AFTER DELETE ON entry BEGIN
        UPDATE usage SET total=total-OLD.bytes; END;
    CREATE TRIGGER IF NOT EXISTS entry_changed AFTER UPDATE OF bytes ON entry BEGIN
        UPDATE usage SET total=total+NEW.bytes-OLD.bytes; END;
";

struct PackWriters {
    dir: PathBuf,
    // An index is reusable only while its original exclusive file lock is held.
    next: Mutex<Option<(Connection, File)>>,
}

fn writers_for(dir: &Path) -> Arc<PackWriters> {
    static ACTIVE: Mutex<Vec<Weak<PackWriters>>> = Mutex::new(Vec::new());
    let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
    active.retain(|group| group.strong_count() != 0);
    if let Some(group) = active
        .iter()
        .filter_map(Weak::upgrade)
        .find(|g| g.dir == dir)
    {
        return group;
    }
    let group = Arc::new(PackWriters {
        dir: dir.to_owned(),
        next: Mutex::default(),
    });
    active.push(Arc::downgrade(&group));
    group
}

impl MediaCachePack {
    pub(super) fn open_index_read_only(&self) -> io::Result<Connection> {
        Connection::open_with_flags(
            sqlite_path(&self.dir.join("index.sqlite"))?,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .map_err(sql)
    }
    pub(super) fn write<T>(
        &self,
        cache_insert: bool,
        action: impl Fn(&Connection) -> io::Result<T>,
    ) -> io::Result<T> {
        let group = writers_for(&self.dir);
        let mut next = group.next.lock().unwrap_or_else(|e| e.into_inner());
        let reusable = next.take();
        let first = reusable.is_none();
        let (mut connection, lock) = match reusable {
            Some((db, lock)) => (Some(db), lock),
            None => {
                reader::yield_to_writer(&self.dir);
                fs::create_dir_all(&self.dir)?;
                let lock = OpenOptions::new()
                    .create(true)
                    .truncate(false)
                    .read(true)
                    .write(true)
                    .open(self.dir.join("writer.lock"))?;
                lock.lock()?;
                (None, lock)
            }
        };
        verified_bytes::invalidate(&self.dir);
        let index = self.dir.join("index.sqlite");
        let mutate = |connection: &mut Option<Connection>| {
            if connection.is_none() {
                let db = Connection::open(sqlite_path(&index)?).map_err(sql)?;
                db.pragma_update(None, "journal_mode", "WAL").map_err(sql)?;
                db.set_db_config(
                    rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,
                    true,
                )
                .map_err(sql)?;
                *connection = Some(db);
            }
            let db = connection.as_mut().expect("opened pack index");
            db.pragma_update(
                None,
                "synchronous",
                if cache_insert { "NORMAL" } else { "FULL" },
            )
            .map_err(sql)?;
            self.commit(db, &action)
        };
        let result = match mutate(&mut connection) {
            Err(e)
                if e.get_ref()
                    .and_then(|e| e.downcast_ref::<rusqlite::Error>())
                    .is_some_and(|e| {
                        matches!(
                            e.sqlite_error_code(),
                            Some(
                                rusqlite::ErrorCode::DatabaseCorrupt
                                    | rusqlite::ErrorCode::NotADatabase
                            )
                        )
                    }) =>
            {
                // No other index handle survives the exclusive cache lock. A new index
                // publishes no entries; recovery can reap all previously staged segments.
                drop(connection.take());
                fs::remove_file(&index)?;
                for name in ["index.sqlite-wal", "index.sqlite-shm"] {
                    match fs::remove_file(self.dir.join(name)) {
                        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                        result => result?,
                    }
                }
                mutate(&mut connection)
            }
            result => result,
        };
        // Hand off once to an already waiting batch. Between independent calls
        // the connection closes before the file lock, including on error.
        if result.is_ok() && first && Arc::strong_count(&group) > 1 {
            *next = connection.take().map(|db| (db, lock));
        } else {
            drop(connection);
            drop(lock);
        }
        result
    }
    fn commit<T>(
        &self,
        db: &mut Connection,
        action: &impl Fn(&Connection) -> io::Result<T>,
    ) -> io::Result<T> {
        let tx = db.transaction().map_err(sql)?;
        // The file identifies its layout. A DDL change (including a lost
        // accounting trigger) changes SQLite's schema cookie and rechecks it.
        // KMP1 can have a matching cookie but only an index on used.
        const PACK_LAYOUT: i32 = 0x4b4d5032; // KMP2
        let initialized: bool = tx
            .query_row(
                "SELECT application_id=?1 AND user_version=schema_version
             FROM pragma_application_id,pragma_user_version,pragma_schema_version",
                [PACK_LAYOUT],
                |r| r.get(0),
            )
            .map_err(sql)?;
        if !initialized {
            tx.execute_batch(SCHEMA).map_err(sql)?;
            tx.execute(
                "UPDATE usage SET total=(SELECT coalesce(sum(bytes),0) FROM entry)",
                [],
            )
            .map_err(sql)?;
            let cookie: i32 = tx
                .query_row("PRAGMA schema_version", [], |r| r.get(0))
                .map_err(sql)?;
            tx.pragma_update(None, "application_id", PACK_LAYOUT)
                .map_err(sql)?;
            tx.pragma_update(None, "user_version", cookie)
                .map_err(sql)?;
        }
        let result = action(&tx)?;
        let (compact, retired): (bool, bool) = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM compact), EXISTS(SELECT 1 FROM retired)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(sql)?;
        tx.commit().map_err(sql)?;
        // Never unlink a segment until the index that supersedes it is committed.
        if compact {
            self.compact_pending(db)?;
        }
        if compact || retired {
            let tx = db.transaction().map_err(sql)?;
            self.reap(&tx)?;
            tx.commit().map_err(sql)?;
        }
        Ok(result)
    }

    fn compact_pending(&self, db: &mut Connection) -> io::Result<()> {
        let mut maintenance = db.transaction().map_err(sql)?;
        let pending = {
            let mut stmt = maintenance.prepare("SELECT id FROM compact").map_err(sql)?;
            stmt.query_map([], |r| r.get::<_, String>(0))
                .map_err(sql)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(sql)?
        };
        for id in pending {
            let savepoint = maintenance.savepoint().map_err(sql)?;
            match self.rewrite(&savepoint, std::slice::from_ref(&id), 0) {
                Ok(()) => savepoint.commit().map_err(sql)?,
                Err(e)
                    if e.kind() == io::ErrorKind::PermissionDenied
                        || e.raw_os_error() == Some(32) =>
                {
                    // The savepoint rolls back when dropped. Retry the queued ID on the next write.
                }
                Err(e) => return Err(e),
            }
        }
        maintenance.commit().map_err(sql)
    }
}

#[cfg(test)]
mod writer_tests {
    use super::*;

    #[test]
    fn a_schema_change_repairs_the_accounting_before_the_next_batch() {
        let root = tempfile::tempdir().unwrap();
        let pack = MediaCachePack::new(root.path().to_owned());
        pack.put_missing(&[("a".into(), b"one")]).unwrap();
        let index = Connection::open(root.path().join("index.sqlite")).unwrap();
        index
            .execute_batch("DROP TRIGGER entry_added; UPDATE usage SET total=0")
            .unwrap();
        pack.put_missing(&[("b".into(), b"two")]).unwrap();
        assert_eq!(
            index
                .query_row("SELECT total FROM usage", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            6
        );
    }

    #[test]
    fn waiting_batch_inherits_the_connection_and_then_releases_the_index() {
        let root = tempfile::tempdir().unwrap();
        let pack = MediaCachePack::new(root.path().join("pack"));
        let waiting = writers_for(&pack.dir);
        pack.put_missing(&[("a".into(), b"first")]).unwrap();
        {
            let slot = waiting.next.lock().unwrap();
            let (db, _) = slot.as_ref().expect("handoff to waiting batch");
            db.execute_batch(
                "CREATE TEMP TRIGGER record_handoff AFTER INSERT ON main.entry
                 WHEN NEW.key='b' BEGIN UPDATE entry SET used=77 WHERE key=NEW.key; END;",
            )
            .unwrap();
        }
        pack.put_missing(&[("b".into(), b"second")]).unwrap();
        assert!(waiting.next.lock().unwrap().is_none());
        let index = Connection::open(pack.dir.join("index.sqlite")).unwrap();
        assert_eq!(
            index
                .query_row("SELECT used FROM entry WHERE key='b'", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            77
        );
        assert_eq!(pack.get("a").as_deref(), Some(b"first".as_slice()));
        assert_eq!(pack.get("b").as_deref(), Some(b"second".as_slice()));
    }
}
