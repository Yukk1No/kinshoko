//! Derived workspace indexes. Source coordinates are meaningful only for the exact
//! ordered inventories that produced them, including the last known facts of offline libraries.
use super::*;
use rusqlite::OptionalExtension;
use serde::de::DeserializeOwned;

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
    // Unlike offline facts and their proofs, these slots can always be rebuilt.
    let _ = conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS wall_index (
        slot INTEGER PRIMARY KEY, proof TEXT NOT NULL, checksum BLOB NOT NULL, payload BLOB NOT NULL
    );",
    );
    Ok(())
}

pub(super) struct Facts {
    json: String,
    proof: String,
}

impl Facts {
    pub(super) fn new(images: &[ProviderImage]) -> Result<Self, CatalogError> {
        let json = serde_json::to_string(images)?;
        let proof = digest(json.as_bytes());
        Ok(Self { json, proof })
    }

    pub(super) fn remember(
        self,
        tx: &rusqlite::Transaction<'_>,
        library: &str,
    ) -> Result<String, CatalogError> {
        let saved = tx
            .query_row(
                "SELECT images FROM wall_inventory_proof JOIN provider_facts USING(library_id)
                 WHERE library_id=?1 AND digest=?2",
                params![library, self.proof],
                |row| Ok(row.get_ref(0)? == rusqlite::types::ValueRef::Text(self.json.as_bytes())),
            )
            .optional()?
            .unwrap_or(false);
        if !saved {
            tx.execute(
                "INSERT INTO provider_facts(library_id,images) VALUES (?1,?2)
                 ON CONFLICT(library_id) DO UPDATE SET images=excluded.images",
                params![library, self.json],
            )?;
            tx.execute(
                "INSERT OR REPLACE INTO wall_inventory_proof(library_id,digest) VALUES (?1,?2)",
                params![library, self.proof],
            )?;
        }
        Ok(self.proof)
    }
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
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "offline provider inventory checksum mismatch",
        )
        .into());
    }
    Ok((serde_json::from_str(&facts)?, proof))
}

// Slot zero owns the cross-library veto. Four other slots own the ordinary wall,
// with and without the safe lens and with and without stacked sets.
pub(super) const SEALED: u8 = 0;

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
