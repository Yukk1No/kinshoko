//! Rebuildable device-local palettes for collected originals (ADR 0009).
//! Callers supply current, authorized source identities. A hit says nothing
//! about membership, rating or visibility. Never publish these results without
//! the workspace's all-source veto and final visibility permit.

use crate::data_dirs::DataDirs;
use crate::fidelity::{Downscale, thumbnail_pipeline};
use crate::library::{
    DB_FILE, ENCODED_PALETTE_LEN, ImagePalette, PaletteError, extract_palette, sqlite_path,
};
use rusqlite::{Connection, OpenFlags, OptionalExtension, Transaction, TransactionBehavior};
use sha2::{Digest, Sha256};
use std::path::Path;

const BATCH: usize = 512;
// Separate namespace: never open or convert an earlier WAL database.
const FILE: &str = "palettes-v2.sqlite";
const SPARE: &str = "palettes-v2-spare.sqlite";

fn occupied(path: &Path) -> std::io::Result<bool> {
    match path.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

// Check before creating even a missing device directory. Resolve existing
// ancestors so a link to a library cannot put a new database in it.
fn cache_path(dirs: &DataDirs) -> std::io::Result<std::path::PathBuf> {
    let root = std::path::absolute(dirs.device())?;
    if dirs.device().as_os_str().is_empty()
        || root
            .components()
            .any(|c| c == std::path::Component::ParentDir)
    {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    for parent in root.ancestors() {
        if occupied(parent)? {
            for dir in parent.canonicalize()?.ancestors() {
                if occupied(&dir.join(DB_FILE))? {
                    return Err(std::io::ErrorKind::InvalidInput.into());
                }
            }
            break;
        }
    }
    std::fs::create_dir_all(&root)?;
    sqlite_path(&root.join(FILE))
}

// Original bytes only, through extract_palette. Bump this domain for a new
// pixel source or extraction policy. The card itself includes its codec version.
// This guards against corruption and mix-ups, not a writer forging a new digest.
fn binding(key: PaletteKey, card: &[u8]) -> [u8; 32] {
    Sha256::new()
        .chain_update(b"kinshoko/original/colour-sample/v1/")
        .chain_update(thumbnail_pipeline(Downscale::LinearLight))
        .chain_update(key.0)
        .chain_update(card)
        .finalize()
        .into()
}

#[derive(Debug, PartialEq, Eq)]
pub enum PrepareError {
    IdentityMismatch,
    Extract(PaletteError),
}

/// Prepared off the database lock. No original bytes are retained.
#[derive(Clone)]
pub struct PreparedPalette {
    key: PaletteKey,
    card: [u8; ENCODED_PALETTE_LEN],
}

impl PreparedPalette {
    pub(crate) fn imported(frame: crate::library::ImportedPalette) -> (PaletteKey, Self) {
        let (key, card) = frame.into_parts();
        (
            key,
            Self {
                key,
                card: card.encode(),
            },
        )
    }

    /// 刚算好的色卡与它属于哪份内容。编码由本机刚写出，解不开只会是程序错误，按没有算。
    pub(crate) fn card(&self) -> Option<(PaletteKey, ImagePalette)> {
        Some((self.key, ImagePalette::decode(&self.card).ok()?))
    }

    /// The caller obtains a collected original under its current source lease.
    /// Verify and sample the same borrowed bytes, never a preview or metadata.
    /// Run off the workspace lock. An in-flight decode cannot be cancelled.
    pub fn extract(key: PaletteKey, original: &[u8]) -> Result<Self, PrepareError> {
        Self::checked(key, PaletteKey::digest(original), original)
    }

    pub(crate) fn verified(
        key: PaletteKey,
        source: &crate::library::VerifiedSource,
    ) -> Result<Self, PrepareError> {
        Self::checked(key, source.key(), source.bytes())
    }

    fn checked(key: PaletteKey, actual: PaletteKey, original: &[u8]) -> Result<Self, PrepareError> {
        if actual != key {
            return Err(PrepareError::IdentityMismatch);
        }
        Ok(Self {
            key,
            card: extract_palette(original)
                .map_err(PrepareError::Extract)?
                .encode(),
        })
    }
}

/// Parse the original's provider SHA-256 once when preparing the visible pages.
/// A file name, image id or workspace copy id is not a content identity.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct PaletteKey([u8; 32]);

#[cfg(test)]
thread_local! { pub(crate) static SOURCE_HASHES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }

impl PaletteKey {
    pub(crate) fn digest(bytes: &[u8]) -> Self {
        #[cfg(test)]
        SOURCE_HASHES.set(SOURCE_HASHES.get() + 1);
        Self(Sha256::digest(bytes).into())
    }

    pub fn from_sha256(sha: &str) -> Option<Self> {
        if sha.len() != 64 || !sha.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')) {
            return None;
        }
        let mut key = [0; 32];
        for (byte, pair) in key.iter_mut().zip(sha.as_bytes().as_chunks::<2>().0) {
            *byte = u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok()?;
        }
        Some(Self(key))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaletteState {
    /// No row yet.
    Pending,
    /// Includes a computed, completely transparent original.
    Ready(ImagePalette),
    /// Recompute from the original. Do not reuse even a decodable card.
    Invalid,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CacheError {
    Open,
    Read,
    Prune,
    Cancelled { committed: usize },
    Write { committed: usize },
}

// 不上界面：只进日志，界面按错误代码显示（error_projection）
impl std::fmt::Display for CacheError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "色卡缓存不可用：{self:?}")
    }
}

impl std::error::Error for CacheError {}

// This layout is published as a complete database. An empty schema can
// also be a different database whose tables are still in its own WAL.
const APPLICATION_ID: i32 = 0x4b504c32; // KPL2, in-memory rollback journal
const TABLE: &str = "CREATE TABLE palette (
    sha BLOB PRIMARY KEY, card BLOB NOT NULL, proof BLOB NOT NULL, written_ms INTEGER NOT NULL
) WITHOUT ROWID";
const EXPIRY: &str = "CREATE INDEX palette_expiry ON palette(written_ms)";

// A valid main database cannot vouch for a pre-existing WAL, shared
// memory file or rollback journal. Never claim one, even on cold start.
fn has_sidecar(path: &Path) -> std::io::Result<bool> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        if occupied(Path::new(&name))? {
            return Ok(true);
        }
    }
    Ok(false)
}

// On Unix, closing *any* descriptor releases this process's SQLite locks on
// the inode. Share one header reader for the lifetime of all live handles,
// following the cache pack's weak lease pattern. Never probe hard-link aliases.
#[cfg(unix)]
fn header_reader(path: &Path) -> std::io::Result<std::sync::Arc<std::fs::File>> {
    use std::os::unix::fs::MetadataExt;
    use std::sync::{Arc, Mutex, Weak};
    type Reader = ((u64, u64), Weak<std::fs::File>);
    static ACTIVE: Mutex<Vec<Reader>> = Mutex::new(Vec::new());
    let meta = path.symlink_metadata()?;
    let id = (meta.dev(), meta.ino());
    let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
    active.retain(|(_, file)| file.strong_count() != 0);
    if let Some(file) = active
        .iter()
        .find(|(key, _)| *key == id)
        .and_then(|(_, f)| f.upgrade())
    {
        return Ok(file);
    }
    let file = Arc::new(std::fs::File::open(path)?);
    active.push((id, Arc::downgrade(&file)));
    Ok(file)
}

// A normal SQLite open can recover journals or create WAL sidecars even
// before the first query. Check both format bytes and our id first.
fn rollback_header(file: &std::fs::File) -> std::io::Result<bool> {
    let mut header = [0; 72];
    #[cfg(unix)]
    let result = std::os::unix::fs::FileExt::read_exact_at(file, &mut header, 0);
    #[cfg(not(unix))]
    let result = {
        let mut reader = file;
        std::io::Read::read_exact(&mut reader, &mut header)
    };
    match result {
        Ok(()) => Ok(&header[..16] == b"SQLite format 3\0"
            && header[18..20] == [1, 1]
            && header[68..] == APPLICATION_ID.to_be_bytes()),
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => Ok(false),
        Err(e) => Err(e),
    }
}

// SQLite still locks across processes. Keep the rollback journal off disk
// for this disposable cache only. A crash may require discarding the cache.
fn memory_journal(db: &Connection) -> rusqlite::Result<()> {
    db.pragma_update(None, "cache_spill", false)?;
    let mode: String = db.query_row("PRAGMA journal_mode=MEMORY", [], |r| r.get(0))?;
    if mode != "memory" {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(())
}

fn publish_empty(path: &Path) -> std::io::Result<()> {
    let temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?.into_temp_path();
    {
        let db = Connection::open_with_flags(
            sqlite_path(&temp)?,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(std::io::Error::other)?;
        memory_journal(&db).map_err(std::io::Error::other)?;
        db.execute_batch(TABLE).map_err(std::io::Error::other)?;
        db.execute_batch(EXPIRY).map_err(std::io::Error::other)?;
        db.pragma_update(None, "application_id", APPLICATION_ID)
            .map_err(std::io::Error::other)?;
        db.close().map_err(|(_, e)| std::io::Error::other(e))?;
    }
    match temp.persist_noclobber(path) {
        Ok(()) => Ok(()),
        Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e.error),
    }
}

fn verify(db: &Connection) -> rusqlite::Result<()> {
    let owned: bool = db.query_row(
        "SELECT (SELECT application_id FROM pragma_application_id)=?1
            AND count(*)=2 AND count(*) FILTER (WHERE sql=?2)=1 AND count(*) FILTER (WHERE sql=?3)=1
         FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*'",
        (APPLICATION_ID, TABLE, EXPIRY),
        |row| row.get(0),
    )?;
    if !owned {
        return Err(rusqlite::Error::InvalidQuery);
    }
    Ok(())
}

/// Reuse a connection on a background worker.
pub struct PaletteCache {
    db: Connection,
    #[cfg(unix)]
    _header: std::sync::Arc<std::fs::File>,
}

impl PaletteCache {
    /// Work off workspace locks. Only a definite collision or corruption
    /// permits the single spare. Busy and I/O errors stay on the chosen file.
    pub fn open(dirs: &DataDirs) -> Result<Self, CacheError> {
        let path = cache_path(dirs).map_err(|_| CacheError::Open)?;
        if let Some(cache) = Self::open_at(&path)? {
            return Ok(cache);
        }
        Self::open_at(&path.with_file_name(SPARE))?.ok_or(CacheError::Open)
    }

    fn open_at(path: &Path) -> Result<Option<Self>, CacheError> {
        if has_sidecar(path).map_err(|_| CacheError::Open)? {
            return Ok(None);
        }
        match path.symlink_metadata() {
            #[cfg(unix)]
            Ok(meta) if std::os::unix::fs::MetadataExt::nlink(&meta) > 1 => return Ok(None),
            Ok(meta) if meta.is_file() => {}
            Ok(_) => return Ok(None),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                publish_empty(path).map_err(|_| CacheError::Open)?;
            }
            Err(_) => return Err(CacheError::Open),
        }
        #[cfg(unix)]
        let header = header_reader(path).map_err(|_| CacheError::Open)?;
        #[cfg(not(unix))]
        let header = std::fs::File::open(path).map_err(|_| CacheError::Open)?;
        if !rollback_header(&header).map_err(|_| CacheError::Open)? {
            return Ok(None);
        }
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(|_| CacheError::Open)?;
        db.busy_timeout(std::time::Duration::from_millis(100))
            .map_err(|_| CacheError::Open)?;
        match verify(&db)
            .and_then(|()| db.query_row("PRAGMA quick_check(1)", [], |row| row.get::<_, String>(0)))
        {
            Ok(status) if status == "ok" => {}
            Ok(_) | Err(rusqlite::Error::InvalidQuery) => return Ok(None),
            Err(e)
                if matches!(
                    e.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)
                ) =>
            {
                return Ok(None);
            }
            Err(_) => return Err(CacheError::Open),
        }
        memory_journal(&db).map_err(|_| CacheError::Open)?;
        Ok(Some(Self {
            db,
            #[cfg(unix)]
            _header: header,
        }))
    }

    // Inspect the live schema in the same snapshot as the operation. Writers
    // take the write reservation first, avoiding a read-to-write upgrade race.
    fn transaction(&mut self, behavior: TransactionBehavior) -> rusqlite::Result<Transaction<'_>> {
        if self
            .db
            .path()
            .is_none_or(|name| has_sidecar(Path::new(name)).unwrap_or(true))
        {
            return Err(rusqlite::Error::InvalidQuery);
        }
        let tx = self.db.transaction_with_behavior(behavior)?;
        verify(&tx)?;
        Ok(tx)
    }

    /// Check cancellation between transactions. On failure or cancellation
    /// committed counts input rows, including duplicates, safe to skip on retry.
    pub fn write(
        &mut self,
        cards: &[PreparedPalette],
        mut cancelled: impl FnMut() -> bool,
    ) -> Result<(), CacheError> {
        let mut committed = 0;
        for batch in cards.chunks(BATCH) {
            if cancelled() {
                return Err(CacheError::Cancelled { committed });
            }
            self.write_batch(batch)
                .map_err(|_| CacheError::Write { committed })?;
            committed += batch.len();
        }
        Ok(())
    }

    fn write_batch(&mut self, batch: &[PreparedPalette]) -> rusqlite::Result<()> {
        let tx = self.transaction(TransactionBehavior::Immediate)?;
        {
            let now = crate::library::now_ms();
            let mut put = tx.prepare_cached(
                "INSERT OR REPLACE INTO palette (sha,card,proof,written_ms) VALUES(?1,?2,?3,?4)",
            )?;
            for item in batch {
                put.execute((&item.key.0, &item.card, binding(item.key, &item.card), now))?;
            }
        }
        tx.commit()
    }

    /// Reclaim at most one batch written before this Unix timestamp (ms).
    /// Use only for device maintenance. Reads never record access or search history.
    pub fn prune(&mut self, before_ms: i64) -> Result<usize, CacheError> {
        let tx = self
            .transaction(TransactionBehavior::Immediate)
            .map_err(|_| CacheError::Prune)?;
        let count = tx
            .execute(
                "DELETE FROM palette WHERE sha IN (
                SELECT sha FROM palette WHERE written_ms < ?1 ORDER BY written_ms LIMIT ?2
            )",
                (before_ms, BATCH as i64),
            )
            .map_err(|_| CacheError::Prune)?;
        tx.commit().map_err(|_| CacheError::Prune)?;
        Ok(count)
    }

    /// Supply only authorized keys. One SQLite snapshot, in input order with
    /// duplicates. On error discard the entire read. The session remembers the
    /// colours by content hash ([`crate::palette_table`]), which says nothing
    /// about an image being visible: whatever leaves the session is taken
    /// through a snapshot confirmed against the current visibility.
    pub fn read(
        &mut self,
        keys: &[PaletteKey],
        mut cancelled: impl FnMut() -> bool,
    ) -> Result<Vec<PaletteState>, CacheError> {
        let tx = self
            .transaction(TransactionBehavior::Deferred)
            .map_err(|_| CacheError::Read)?;
        let mut get = tx
            .prepare_cached("SELECT card,proof FROM palette WHERE sha=?1")
            .map_err(|_| CacheError::Read)?;
        let mut rows = Vec::with_capacity(keys.len());
        for batch in keys.chunks(BATCH) {
            if cancelled() {
                return Err(CacheError::Cancelled { committed: 0 });
            }
            for key in batch {
                let state = get
                    .query_row([&key.0], |row| {
                        let bytes = row.get_ref(0)?.as_blob().ok();
                        let proof = row.get_ref(1)?.as_blob().ok();
                        Ok(match (bytes, proof) {
                            (Some(b), Some(p))
                                if b.len() == ENCODED_PALETTE_LEN && binding(*key, b) == p =>
                            {
                                ImagePalette::decode(b)
                                    .map_or(PaletteState::Invalid, PaletteState::Ready)
                            }
                            _ => PaletteState::Invalid,
                        })
                    })
                    .optional()
                    .map_err(|_| CacheError::Read)?;
                rows.push(state.unwrap_or(PaletteState::Pending));
            }
        }
        if cancelled() {
            return Err(CacheError::Cancelled { committed: 0 });
        }
        Ok(rows)
    }
}

#[cfg(test)]
mod tests;
