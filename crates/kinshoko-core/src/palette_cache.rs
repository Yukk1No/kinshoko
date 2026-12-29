//! Rebuildable device-local palettes for collected originals (ADR 0009).
//! Callers supply current, authorized source identities. A hit says nothing
//! about membership, rating or visibility. Never publish these results without
//! the workspace's all-source veto and final visibility permit.

use crate::data_dirs::DataDirs;
use crate::fidelity::{Downscale, thumbnail_pipeline};
use crate::library::{
    DB_FILE, ENCODED_PALETTE_LEN, ImagePalette, PaletteError, extract_palette, sqlite_path,
};
use rusqlite::{Connection, OptionalExtension};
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

/// Reuse a connection on a background worker.
pub struct PaletteCache(Connection);

impl PaletteCache {
    pub fn open(dirs: &DataDirs) -> Result<Self, CacheError> {
        let path = cache_path(dirs).map_err(|_| CacheError::Open)?;
        // Do not even change journal mode on a misplaced database. A newly
        // created file may still be empty when a second process opens it.
        let db = match path.symlink_metadata() {
            Ok(meta) if meta.is_file() => {
                let db = crate::sqlite::open_existing(path).map_err(|_| CacheError::Open)?;
                let foreign: bool = db
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM sqlite_schema
                     WHERE name NOT IN ('palette','palette_expiry') AND name NOT GLOB 'sqlite_*')",
                        [],
                        |r| r.get(0),
                    )
                    .map_err(|_| CacheError::Open)?;
                if foreign {
                    return Err(CacheError::Open);
                }
                db.pragma_update(None, "journal_mode", "WAL")
                    .map_err(|_| CacheError::Open)?;
                db
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                crate::sqlite::open(path).map_err(|_| CacheError::Open)?
            }
            _ => return Err(CacheError::Open),
        };
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS palette (
                sha BLOB PRIMARY KEY, card BLOB NOT NULL, proof BLOB NOT NULL,
                written_ms INTEGER NOT NULL
            ) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS palette_expiry ON palette(written_ms);",
        )
        .map_err(|_| CacheError::Open)?;
        Ok(Self(db))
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
        let tx = self.0.transaction()?;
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
        self.0
            .execute(
                "DELETE FROM palette WHERE sha IN (
                SELECT sha FROM palette WHERE written_ms < ?1 ORDER BY written_ms LIMIT ?2
            )",
                (before_ms, BATCH as i64),
            )
            .map_err(|_| CacheError::Prune)
    }

    /// Supply only authorized keys. One SQLite snapshot, in input order with
    /// duplicates. On error discard the entire read. Keep the returned rows for
    /// this view only and release them on a visibility or source change.
    pub fn read(
        &mut self,
        keys: &[PaletteKey],
        mut cancelled: impl FnMut() -> bool,
    ) -> Result<Vec<PaletteState>, CacheError> {
        let tx = self.0.transaction().map_err(|_| CacheError::Read)?;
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
