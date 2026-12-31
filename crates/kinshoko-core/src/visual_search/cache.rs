use super::{similar_ref::Spatial, source_match::Fingerprint};
use rusqlite::{Connection, ErrorCode, params, params_from_iter};
use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard, Weak},
};

#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct Key {
    pub image_id: String,
    /// SHA-256 of the original file.
    pub sha: [u8; 32],
}

pub struct Features {
    pub source: Fingerprint,
    pub similar: Spatial,
}

pub type Rows = HashMap<Key, Arc<Features>>;

/// The cache may be discarded. Skip indexing on failure and retry on next open.
#[derive(Debug)]
pub struct CacheUnavailable;
impl From<rusqlite::Error> for CacheUnavailable {
    fn from(_: rusqlite::Error) -> Self {
        Self
    }
}
type Result<T> = std::result::Result<T, CacheUnavailable>;

pub struct Cache(Connection);

const VERSIONS: (i64, i64, i64) = (1, 1, 1);

fn connect(path: &Path) -> rusqlite::Result<Connection> {
    let mut db = Connection::open(path)?;
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")?;
    if db.query_row("PRAGMA quick_check(1)", [], |row| row.get::<_, String>(0))? != "ok" {
        return Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
            None,
        ));
    }
    let tx = db.transaction()?;
    let current = tx.query_row(
        "SELECT schema_version,source_algo_version,similar_algo_version FROM versions",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    );
    if current.ok() != Some(VERSIONS)
        || tx
            .prepare("SELECT image_id,sha,source,similar,updated_at FROM features")
            .is_err()
    {
        tx.execute_batch("DROP TABLE IF EXISTS features;
            DROP TABLE IF EXISTS versions;
            CREATE TABLE versions(schema_version INTEGER,source_algo_version INTEGER,similar_algo_version INTEGER);
            CREATE TABLE features(image_id TEXT PRIMARY KEY,sha BLOB NOT NULL,source BLOB NOT NULL,
                similar BLOB NOT NULL,updated_at INTEGER NOT NULL) STRICT;")?;
        tx.execute("INSERT INTO versions VALUES(?,?,?)", VERSIONS)?;
    }
    tx.commit()?;
    Ok(db)
}

pub(super) fn cache_owner(dir: &Path) -> Arc<Mutex<()>> {
    static OWNERS: Mutex<BTreeMap<PathBuf, Weak<Mutex<()>>>> = Mutex::new(BTreeMap::new());
    let mut owners = OWNERS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(owner) = owners.get(dir).and_then(Weak::upgrade) {
        return owner;
    }
    owners.retain(|_, owner| owner.strong_count() > 0);
    let owner = Arc::new(Mutex::new(()));
    owners.insert(dir.to_owned(), Arc::downgrade(&owner));
    owner
}

impl Cache {
    /// One owner per library cache directory. Close before reopening for recovery.
    pub fn open(dir: &Path) -> Result<Self> {
        let owner = cache_owner(dir);
        let lease = owner.lock().unwrap_or_else(|e| e.into_inner());
        Self::open_owned(dir, &lease)
    }

    pub(super) fn open_owned(dir: &Path, _lease: &MutexGuard<'_, ()>) -> Result<Self> {
        let path = dir.join("visual-search.sqlite");
        match connect(&path) {
            Ok(db) => Ok(Self(db)),
            Err(e)
                if matches!(
                    e.sqlite_error_code(),
                    Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
                ) =>
            {
                for suffix in ["-wal", "-shm", "-journal", ""] {
                    match std::fs::remove_file(dir.join(format!("visual-search.sqlite{suffix}"))) {
                        Ok(()) => (),
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                        Err(_) => return Err(CacheUnavailable),
                    }
                }
                Ok(Self(connect(&path)?))
            }
            Err(_) => Err(CacheUnavailable),
        }
    }

    /// Stale keys and damaged records are misses.
    pub fn read(&self, keys: &[Key]) -> Result<Rows> {
        let mut result = Rows::new();
        for chunk in keys.chunks(256) {
            let wanted: HashMap<_, _> = chunk
                .iter()
                .map(|k| ((k.image_id.as_str(), k.sha.as_slice()), k))
                .collect();
            let marks = vec!["?"; chunk.len()].join(",");
            let mut stmt = self.0.prepare_cached(&format!(
                "SELECT image_id,sha,source,similar FROM features WHERE image_id IN ({marks})"
            ))?;
            let mut rows = stmt.query(params_from_iter(chunk.iter().map(|k| &k.image_id)))?;
            while let Some(row) = rows.next()? {
                let (Ok(id), Ok(sha)) = (row.get_ref(0)?.as_str(), row.get_ref(1)?.as_blob())
                else {
                    continue;
                };
                let Some(&key) = wanted.get(&(id, sha)) else {
                    continue;
                };
                let blob = |i: usize| row.get_ref(i).ok()?.as_blob().ok();
                if let (Some(source), Some(similar)) = (
                    blob(2).and_then(|b| Fingerprint::decode(&key.sha, b)),
                    blob(3).and_then(|b| Spatial::decode(&key.sha, b)),
                ) {
                    result.insert(key.clone(), Arc::new(Features { source, similar }));
                }
            }
        }
        Ok(result)
    }

    pub fn upsert(&mut self, rows: &Rows) -> Result<()> {
        self.write(rows, || false).map(|_| ())
    }

    pub(super) fn write(&mut self, rows: &Rows, cancelled: impl Fn() -> bool) -> Result<bool> {
        let tx = self.0.transaction()?;
        {
            let mut insert=tx.prepare("INSERT OR REPLACE INTO features(image_id,sha,source,similar,updated_at) VALUES(?,?,?,?,unixepoch())")?;
            for (k, v) in rows {
                insert.execute(params![
                    k.image_id,
                    k.sha,
                    v.source.encode(&k.sha),
                    v.similar.encode(&k.sha)
                ])?;
            }
        }
        if cancelled() {
            return Ok(false);
        }
        tx.commit()?;
        Ok(true)
    }

    /// Only pass a full library inventory, never a filtered visibility snapshot.
    pub fn prune(&mut self, live: &[Key]) -> Result<usize> {
        let tx = self.0.transaction()?;
        tx.execute_batch("CREATE TEMP TABLE live(image_id TEXT PRIMARY KEY)")?;
        {
            let mut insert = tx.prepare("INSERT OR IGNORE INTO live VALUES(?)")?;
            for key in live {
                insert.execute([&key.image_id])?;
            }
        }
        let n = tx.execute(
            "DELETE FROM features WHERE image_id NOT IN (SELECT image_id FROM live)",
            [],
        )?;
        tx.execute_batch("DROP TABLE temp.live")?;
        tx.commit()?;
        Ok(n)
    }
}
