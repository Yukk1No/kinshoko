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

const BATCH: usize = 512;
const FILE: &str = "palettes-v1.sqlite";

// Check before creating even a missing device directory. Resolve existing
// ancestors so a link to a library cannot put a new database in it.
fn cache_path(dirs: &DataDirs) -> std::io::Result<std::path::PathBuf> {
    let root = std::path::absolute(dirs.device())?;
    for parent in root.ancestors() {
        if parent.try_exists()? {
            for dir in parent.canonicalize()?.ancestors() {
                if dir.join(DB_FILE).try_exists()? {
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
    /// The caller obtains a collected original under its current source lease.
    /// Verify and sample the same borrowed bytes, never a preview or metadata.
    /// Run off the workspace lock. An in-flight decode cannot be cancelled.
    pub fn extract(key: PaletteKey, original: &[u8]) -> Result<Self, PrepareError> {
        if Sha256::digest(original)[..] != key.0 {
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

impl PaletteKey {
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

// This layout is published as a complete database. An empty schema can
// also be a different database whose tables are still in its own WAL.
const APPLICATION_ID: i32 = 0x4b504c31; // KPL1
const TABLE: &str = "CREATE TABLE palette (
    sha BLOB PRIMARY KEY, card BLOB NOT NULL, proof BLOB NOT NULL, written_ms INTEGER NOT NULL
) WITHOUT ROWID";
const EXPIRY: &str = "CREATE INDEX palette_expiry ON palette(written_ms)";

fn publish_empty(path: &std::path::Path) -> std::io::Result<()> {
    let temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?.into_temp_path();
    {
        let db = crate::sqlite::open(sqlite_path(&temp)?).map_err(std::io::Error::other)?;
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

// An ordinary read-only WAL connection can itself create sidecars. Inspect
// only the published main file before opening the live database.
fn check_main(path: &std::path::Path) -> Result<(), CacheError> {
    let name = path
        .to_str()
        .ok_or(CacheError::Open)?
        .replace('%', "%25")
        .replace('?', "%3F")
        .replace('#', "%23");
    let db = Connection::open_with_flags(
        format!("file:{name}?immutable=1"),
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_URI
            | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|_| CacheError::Open)?;
    verify(&db).map_err(|_| CacheError::Open)
}

/// Reuse a connection on a background worker.
pub struct PaletteCache(Connection);

impl PaletteCache {
    pub fn open(dirs: &DataDirs) -> Result<Self, CacheError> {
        let path = cache_path(dirs).map_err(|_| CacheError::Open)?;
        // Check companions first. A concurrent publisher always installs the
        // complete main file before its first reader can create a WAL.
        let mut companions = false;
        for suffix in ["-wal", "-shm", "-journal"] {
            match path
                .with_file_name(format!("{FILE}{suffix}"))
                .symlink_metadata()
            {
                Ok(meta) if meta.is_file() => companions = true,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                _ => return Err(CacheError::Open),
            }
        }
        match path.symlink_metadata() {
            Ok(meta) if meta.is_file() => {}
            Err(e) if !companions && e.kind() == std::io::ErrorKind::NotFound => {
                publish_empty(&path).map_err(|_| CacheError::Open)?;
            }
            _ => return Err(CacheError::Open),
        }
        check_main(&path)?;
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(|_| CacheError::Open)?;
        verify(&db).map_err(|_| CacheError::Open)?;
        Ok(Self(db))
    }

    // Inspect the live schema in the same snapshot as the operation. Writers
    // take the write reservation first, avoiding a read-to-write upgrade race.
    fn transaction(&mut self, behavior: TransactionBehavior) -> rusqlite::Result<Transaction<'_>> {
        let tx = self.0.transaction_with_behavior(behavior)?;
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
    /// duplicates. On error discard the entire read. Keep the returned rows for
    /// this view only and release them on a visibility or source change.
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
