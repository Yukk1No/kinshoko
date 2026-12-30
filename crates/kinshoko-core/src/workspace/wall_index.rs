//! Derived workspace indexes. Source coordinates are meaningful only for the exact
//! ordered inventories that produced them, including the last known facts of offline libraries.
use super::*;
use rusqlite::OptionalExtension;
use serde::de::DeserializeOwned;
mod chunk;

pub(super) fn open(conn: &Connection) -> Result<(), CatalogError> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS wall_inventory_proof (
             library_id TEXT PRIMARY KEY, digest TEXT NOT NULL
         );
         CREATE TRIGGER IF NOT EXISTS wall_inventory_insert AFTER INSERT ON provider_facts
         BEGIN DELETE FROM wall_inventory_proof WHERE library_id=NEW.library_id; END;
         CREATE TRIGGER IF NOT EXISTS wall_inventory_update AFTER UPDATE ON provider_facts
         BEGIN DELETE FROM wall_inventory_proof WHERE library_id=OLD.library_id; END;
         CREATE TRIGGER IF NOT EXISTS wall_inventory_delete AFTER DELETE ON provider_facts
         BEGIN DELETE FROM wall_inventory_proof WHERE library_id=OLD.library_id; END;",
    )?;
    // Groups of the stored inventories (`Chunks`); `provider_facts.images` holds their root.
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS provider_fact_chunk (
             library_id TEXT NOT NULL, bucket INTEGER NOT NULL,
             digest TEXT NOT NULL, payload BLOB NOT NULL,
             PRIMARY KEY (library_id, bucket)
         );",
    )?;
    // Unlike offline facts and their proofs, these slots can always be rebuilt.
    let _ = conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS wall_index (
        slot INTEGER PRIMARY KEY, proof TEXT NOT NULL, checksum BLOB NOT NULL, payload BLOB NOT NULL
    );",
    );
    Ok(())
}

/// Images are stored in groups of `seq >> CHUNK_BITS`. Inventories are newest first, so a
/// group is one contiguous run, and a change rewrites only the groups it touched (#147 S7-a).
const CHUNK_BITS: u32 = 10;

pub(super) fn bucket(seq: i64) -> i64 {
    seq >> CHUNK_BITS
}

/// The stored root: each group's key and the digest of its bytes, newest group first.
/// `provider_facts.images` holds it; the proof is its digest. Older rows hold the whole
/// inventory as a JSON array instead and are still read.
#[derive(Serialize, Deserialize)]
struct Root {
    chunks: Vec<(i64, String)>,
}

/// Digests of one online inventory's groups. Shared by the next delta, which rehashes only
/// the groups whose images it touched.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Chunks(BTreeMap<i64, String>);

pub(super) struct Staged {
    pub(super) chunks: Chunks,
    bytes: BTreeMap<i64, Vec<u8>>,
}

impl Chunks {
    /// The groups of a full read's rows, newest first: the groups [`snapshot::Images`] forms.
    pub(super) fn of_rows(rows: &[ProviderImage]) -> Result<Staged, CatalogError> {
        Self::default().stage(
            rows.chunk_by(|a, b| bucket(a.seq) == bucket(b.seq))
                .map(|part| (bucket(part[0].seq), part)),
        )
    }

    /// `images` must be newest first; groups outside `keys` keep their digests.
    pub(super) fn patched(
        &self,
        images: &snapshot::Images,
        keys: &BTreeSet<i64>,
    ) -> Result<Staged, CatalogError> {
        self.stage(keys.iter().map(|&key| (key, images.group(key))))
    }

    fn stage<'a>(
        &self,
        groups: impl Iterator<Item = (i64, &'a [ProviderImage])>,
    ) -> Result<Staged, CatalogError> {
        let mut chunks = self.clone();
        let mut bytes = BTreeMap::new();
        for (key, part) in groups {
            if part.is_empty() {
                chunks.0.remove(&key);
            } else {
                let payload = chunk::encode(part)?;
                chunks.0.insert(key, digest(&payload));
                bytes.insert(key, payload);
            }
        }
        Ok(Staged { chunks, bytes })
    }

    fn root(&self) -> Result<String, CatalogError> {
        let chunks = self.0.iter().rev().map(|(k, d)| (*k, d.clone())).collect();
        Ok(serde_json::to_string(&Root { chunks })?)
    }
}

/// Commit an online inventory's facts inside the workspace transaction and return its proof.
/// Unchanged groups are left alone. `verify` rehashes the stored bytes first; a workspace does
/// that once per library after it opens, so damage on disk is repaired by the next live read.
pub(super) fn remember(
    tx: &rusqlite::Transaction<'_>,
    library: &str,
    staged: &Staged,
    images: &snapshot::Images,
    verify: bool,
) -> Result<String, CatalogError> {
    let chunks = &staged.chunks;
    let root = chunks.root()?;
    let proof = digest(root.as_bytes());
    let stored: BTreeMap<i64, String> = if verify {
        let mut stmt = tx.prepare_cached(
            "SELECT bucket,digest,payload FROM provider_fact_chunk WHERE library_id=?1
             AND typeof(bucket)='integer' AND typeof(digest)='text' AND typeof(payload)='blob'",
        )?;
        let mut rows = stmt.query([library])?;
        let mut valid = BTreeMap::new();
        while let Some(row) = rows.next()? {
            let key = row.get(0)?;
            let sum: String = row.get(1)?;
            let rusqlite::types::ValueRef::Blob(payload) = row.get_ref(2)? else {
                continue;
            };
            if chunks.0.get(&key) == Some(&sum)
                && staged
                    .bytes
                    .get(&key)
                    .map_or_else(|| digest(payload) == sum, |expected| expected == payload)
            {
                valid.insert(key, sum);
            }
        }
        valid
    } else {
        let mut stmt = tx.prepare(
            "SELECT bucket,digest FROM provider_fact_chunk WHERE library_id=?1
             AND typeof(bucket)='integer' AND typeof(digest)='text'",
        )?;
        stmt.query_map([library], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?
    };
    let mut insert = tx.prepare_cached(
        "INSERT OR REPLACE INTO provider_fact_chunk(library_id,bucket,digest,payload)
         VALUES (?1,?2,?3,?4)",
    )?;
    for (&key, sum) in &chunks.0 {
        if stored.get(&key) != Some(sum) {
            // Another workspace may have replaced a group outside this delta.
            let repair;
            let payload = match staged.bytes.get(&key) {
                Some(bytes) => bytes,
                None => {
                    repair = chunk::encode(images.group(key))?;
                    &repair
                }
            };
            insert.execute(params![library, key, sum, payload])?;
        }
    }
    tx.execute(
        "DELETE FROM provider_fact_chunk WHERE library_id=?1
         AND (typeof(bucket)<>'integer' OR bucket NOT IN (SELECT value FROM json_each(?2)))",
        params![
            library,
            serde_json::to_string(&chunks.0.keys().collect::<Vec<_>>())?
        ],
    )?;
    let saved = tx
        .query_row(
            "SELECT images FROM wall_inventory_proof JOIN provider_facts USING(library_id)
             WHERE library_id=?1 AND digest=?2",
            params![library, proof],
            |row| Ok(row.get_ref(0)? == rusqlite::types::ValueRef::Text(root.as_bytes())),
        )
        .optional()?
        .unwrap_or(false);
    if !saved {
        tx.execute(
            "INSERT INTO provider_facts(library_id,images) VALUES (?1,?2)
             ON CONFLICT(library_id) DO UPDATE SET images=excluded.images",
            params![library, root],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO wall_inventory_proof(library_id,digest) VALUES (?1,?2)",
            params![library, proof],
        )?;
    }
    Ok(proof)
}

/// Forget the facts of libraries no longer registered, with their groups.
pub(super) fn forget(tx: &rusqlite::Transaction<'_>, library: &str) -> Result<(), CatalogError> {
    tx.execute("DELETE FROM provider_facts WHERE library_id=?1", [library])?;
    tx.execute(
        "DELETE FROM provider_fact_chunk WHERE library_id=?1",
        [library],
    )?;
    Ok(())
}

fn damaged(what: &str) -> CatalogError {
    std::io::Error::new(std::io::ErrorKind::InvalidData, what.to_owned()).into()
}

pub(super) fn offline(
    conn: &Connection,
    library: &str,
) -> Result<(Vec<ProviderImage>, String), CatalogError> {
    let saved = conn
        .query_row(
            "SELECT f.images,p.digest FROM provider_facts f LEFT JOIN wall_inventory_proof p
             USING(library_id) WHERE f.library_id=?1",
            [library],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
        )
        .optional()?;
    let Some((facts, stored)) = saved else {
        return Ok((Vec::new(), digest(b"[]")));
    };
    let proof = digest(facts.as_bytes());
    if stored.is_some_and(|s| s != proof) {
        return Err(damaged("offline provider inventory checksum mismatch"));
    }
    if !facts.trim_start().starts_with('{') {
        return Ok((serde_json::from_str(&facts)?, proof));
    }
    let root: Root = serde_json::from_str(&facts)?;
    // Both streams are newest first. Borrow one payload at a time instead
    // of copying the entire encoded inventory before decoding its first row.
    let mut stmt = conn.prepare_cached(
        "SELECT bucket,digest,payload FROM provider_fact_chunk WHERE library_id=?1
         AND typeof(bucket)='integer' AND typeof(digest)='text' AND typeof(payload)='blob'
         ORDER BY bucket DESC",
    )?;
    let mut rows = stmt.query([library])?;
    let mut images = Vec::new();
    for (key, sum) in root.chunks {
        let row = loop {
            let Some(row) = rows.next()? else {
                return Err(damaged("missing offline provider fact chunk"));
            };
            // Ignore unreferenced rows. A missing, repeated or out-of-order
            // key cannot be supplied by a later row.
            match row.get::<_, i64>(0)?.cmp(&key) {
                std::cmp::Ordering::Greater => continue,
                std::cmp::Ordering::Equal => break row,
                std::cmp::Ordering::Less => return Err(damaged("invalid offline chunk order")),
            }
        };
        let payload = row.get_ref(2)?.as_blob().map_err(rusqlite::Error::from)?;
        if row.get_ref(1)? != rusqlite::types::ValueRef::Text(sum.as_bytes())
            || digest(payload) != sum
        {
            return Err(damaged("offline provider fact chunk checksum mismatch"));
        }
        images.extend(chunk::decode(payload)?);
    }
    Ok((images, proof))
}

// Four slots own the ordinary wall, with and without the safe lens and with and without
// stacked sets. Slot zero held the cross-library veto until each provider carried its own
// veto counts (#147 S7-a); a stale row there is discarded with the other stale slots.

pub(super) fn discard_stale(conn: &Connection, proof: &str) {
    let _ = conn.execute("DELETE FROM wall_index WHERE proof <> ?1", [proof]);
}

fn checksum(slot: u8, proof: &str, data: &[u8]) -> [u8; 32] {
    let mut hash = Sha256::new();
    hash.update([slot]);
    hash.update(proof.as_bytes());
    hash.update(data);
    hash.finalize().into()
}

pub(super) fn read<T: DeserializeOwned>(conn: &Connection, slot: u8, proof: &str) -> Option<T> {
    conn.query_row(
        "SELECT checksum,payload FROM wall_index WHERE slot=?1 AND proof=?2
             AND typeof(checksum)='blob' AND typeof(payload)='blob'",
        params![slot, proof],
        |row| {
            let expected = row.get_ref(0)?.as_blob()?;
            let payload = row.get_ref(1)?.as_blob()?;
            Ok(if expected == checksum(slot, proof, payload) {
                serde_json::from_slice(payload).ok()
            } else {
                None
            })
        },
    )
    .ok()
    .flatten()
}

pub(super) fn write(conn: &Connection, slot: u8, proof: &str, value: &impl Serialize) {
    let Ok(payload) = serde_json::to_vec(value) else {
        return;
    };
    let _ = conn.execute(
        "INSERT OR REPLACE INTO wall_index(slot,proof,checksum,payload) VALUES (?1,?2,?3,?4)",
        params![slot, proof, checksum(slot, proof, &payload), payload],
    );
}
