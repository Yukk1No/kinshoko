//! Dense per-library index over image sequences: effective grade, liveness and an
//! ID digest per slot. It is patched from the provider change log between reads.

use rusqlite::{Connection, OptionalExtension};
use std::sync::Arc;

use super::COLLECTED_AT;
use crate::library::{ContentRating, Error};

/// Dense library sequences need one byte per image: the four rating bits and `LIVE_BIT`.
#[derive(Clone)]
pub(crate) struct RatingIndex {
    first: i64,
    pub(super) masks: Vec<u8>,
    live: Arc<crate::search::fast_hash::FastMap<String, i64>>,
    /// SHA-256 of each live image ID by sequence slot. A membership proof is then an
    /// XOR over set bits. Slots change only when the whole index is read again.
    pub(super) digests: Arc<Vec<[u8; 32]>>,
    pub(super) collected_at: Arc<Vec<i64>>,
    counts: [usize; 4],
    // Fingerprints compose for a union of disjoint grades. Moving a source
    // between two selected grades keeps the same query membership.
    proofs: [[u8; 32]; 4],
}

const RANKS: u8 = 0b1111;
pub(super) const LIVE_BIT: u8 = 1 << 4;

pub(super) fn include_identity(proof: &mut [u8; 32], id: &str) {
    combine(proof, &identity(id));
}

fn identity(id: &str) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(id.as_bytes()).into()
}

/// [`identity`] of each live image ID in order; deleted rows get none. Hashing is most of
/// seeding an index, so the two halves run side by side.
fn identities(images: &[crate::library::provider::ProviderImage]) -> Vec<[u8; 32]> {
    let hash = |part: &[crate::library::provider::ProviderImage]| -> Vec<[u8; 32]> {
        part.iter()
            .map(|image| {
                if image.deleted {
                    [0; 32]
                } else {
                    identity(&image.id)
                }
            })
            .collect()
    };
    let (first, second) = images.split_at(images.len() / 2);
    std::thread::scope(|scope| {
        let peer = std::thread::Builder::new().spawn_scoped(scope, || hash(second));
        let mut all = hash(first);
        all.extend(match peer {
            Ok(thread) => thread
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
            Err(_) => hash(second),
        });
        all
    })
}

pub(super) fn combine(proof: &mut [u8; 32], other: &[u8; 32]) {
    for (byte, rhs) in proof.iter_mut().zip(other) {
        *byte ^= rhs;
    }
}

impl RatingIndex {
    fn empty(first: i64, last: i64, len: usize) -> Option<Self> {
        // Older files with far apart sequences keep the exact ID-set path.
        let span = usize::try_from(last.checked_sub(first)?.checked_add(1)?).ok()?;
        if span > len.saturating_mul(4).max(64) {
            return None;
        }
        Some(Self {
            first,
            masks: vec![0; span],
            live: Default::default(),
            digests: Arc::new(vec![[0; 32]; span]),
            collected_at: Arc::new(vec![0; span]),
            counts: [0; 4],
            proofs: [[0; 32]; 4],
        })
    }

    fn from_inventory(images: &[crate::library::provider::ProviderImage]) -> Option<Self> {
        let mut index = Self::empty(
            images.last().map_or(0, |i| i.seq),
            images.first().map_or(0, |i| i.seq),
            images.len(),
        )?;
        for (image, digest) in images.iter().zip(identities(images)) {
            if image.deleted {
                continue;
            }
            index.insert_identified(
                image.id.clone(),
                digest,
                image.seq,
                image.effective_rating(),
                image.collected_at,
            );
        }
        Some(index)
    }

    fn read(conn: &Connection) -> Result<Option<Self>, Error> {
        let (first, last, len) = conn.query_row(
            "SELECT coalesce(min(seq),0),coalesce(max(seq),0),count(*) FROM image",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)?)),
        )?;
        let Some(mut index) = Self::empty(first, last, usize::try_from(len).unwrap_or(usize::MAX))
        else {
            return Ok(None);
        };
        let mut stmt = conn.prepare(&format!(
            "SELECT id,seq,effective_rank,{COLLECTED_AT} FROM image WHERE deleted_at IS NULL"
        ))?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            index.insert(
                row.get(0)?,
                row.get(1)?,
                row.get::<_, Option<i64>>(2)?
                    .and_then(ContentRating::from_rank),
                row.get(3)?,
            );
        }
        Ok(Some(index))
    }

    fn insert(&mut self, id: String, seq: i64, rank: Option<ContentRating>, collected_at: i64) {
        let digest = identity(&id);
        self.insert_identified(id, digest, seq, rank, collected_at);
    }

    fn insert_identified(
        &mut self,
        id: String,
        digest: [u8; 32],
        seq: i64,
        rank: Option<ContentRating>,
        collected_at: i64,
    ) {
        let slot = self.slot(seq);
        Arc::make_mut(&mut self.digests)[slot] = digest;
        Arc::make_mut(&mut self.collected_at)[slot] = collected_at;
        self.masks[slot] |= LIVE_BIT;
        self.set_rank(seq, rank);
        Arc::make_mut(&mut self.live).insert(id, seq);
    }

    /// The slot of a sequence inside the index span; callers pass a known sequence.
    pub(super) fn slot(&self, seq: i64) -> usize {
        (seq - self.first) as usize
    }

    pub(super) fn offset(&self, seq: i64) -> Option<usize> {
        seq.checked_sub(self.first)
            .and_then(|n| usize::try_from(n).ok())
            .filter(|n| *n < self.masks.len())
    }

    fn rank_bits(&self, seq: i64) -> u8 {
        self.masks[self.slot(seq)] & RANKS
    }

    fn set_rank(&mut self, seq: i64, rank: Option<ContentRating>) {
        let slot = self.slot(seq);
        let old = self.masks[slot] & RANKS;
        let new = rank.map_or(0, |r| 1_u8 << r.rank());
        if old == new {
            return;
        }
        let digest = self.digests[slot];
        if old != 0 {
            let r = old.trailing_zeros() as usize;
            self.counts[r] -= 1;
            combine(&mut self.proofs[r], &digest);
        }
        if new != 0 {
            let r = new.trailing_zeros() as usize;
            self.counts[r] += 1;
            combine(&mut self.proofs[r], &digest);
        }
        self.masks[slot] = (self.masks[slot] & !RANKS) | new;
    }

    pub(crate) fn contains(&self, seq: i64, mask: u8) -> bool {
        self.offset(seq)
            .is_some_and(|n| self.masks[n] & mask & RANKS != 0)
    }

    pub(crate) fn live_seq(&self, id: &str) -> Option<i64> {
        self.live.get(id).copied()
    }

    pub(super) fn live_count(&self) -> usize {
        self.live.len()
    }

    pub(super) fn count(&self, mask: u8) -> usize {
        self.counts
            .iter()
            .enumerate()
            .filter(|(rank, _)| mask & (1 << rank) != 0)
            .map(|(_, n)| *n)
            .sum()
    }

    pub(super) fn proof(&self, mask: u8) -> [u8; 32] {
        let mut proof = [0; 32];
        for (rank, part) in self.proofs.iter().enumerate() {
            if mask & (1 << rank) != 0 {
                combine(&mut proof, part);
            }
        }
        proof
    }
}

pub(in crate::library) struct CachedRatings {
    version: i64,
    cursor: Option<crate::library::provider::ChangeCursor>,
    index: Option<Arc<RatingIndex>>,
}

impl CachedRatings {
    pub(in crate::library) fn from_inventory(
        version: i64,
        snapshot: &crate::library::provider::ProviderSnapshot,
    ) -> Self {
        Self {
            version,
            cursor: snapshot.cursor,
            index: RatingIndex::from_inventory(&snapshot.images).map(Arc::new),
        }
    }

    pub(super) fn current(
        slot: &mut Option<Self>,
        conn: &Connection,
        version: i64,
    ) -> Result<Option<Arc<RatingIndex>>, Error> {
        if let Some(saved) = slot {
            if saved.version == version {
                return Ok(saved.index.clone());
            }
            if let (Some(previous), Some(prev)) = (&saved.index, saved.cursor)
                && let Some((cursor, ids)) = crate::library::provider::changes_since(conn, prev)?
            {
                let mut index = previous.clone();
                let mut structural = false;
                let mut stmt = conn.prepare_cached(&format!(
                    "SELECT seq,effective_rank,{COLLECTED_AT} FROM image WHERE id=?1 AND deleted_at IS NULL"
                ))?;
                for id in ids {
                    let row = stmt
                        .query_row([&id], |r| {
                            Ok((
                                r.get::<_, i64>(0)?,
                                r.get::<_, Option<i64>>(1)?,
                                r.get::<_, i64>(2)?,
                            ))
                        })
                        .optional()?;
                    if index.live_seq(&id) != row.map(|(seq, _, _)| seq) {
                        structural = true;
                        break;
                    }
                    if let Some((seq, rank, collected_at)) = row {
                        let rank = rank.and_then(ContentRating::from_rank);
                        let mask = rank.map_or(0, |r| 1_u8 << r.rank());
                        if index.rank_bits(seq) != mask {
                            Arc::make_mut(&mut index).set_rank(seq, rank);
                        }
                        let slot = index.slot(seq);
                        if index.collected_at[slot] != collected_at {
                            let index = Arc::make_mut(&mut index);
                            Arc::make_mut(&mut index.collected_at)[slot] = collected_at;
                        }
                    }
                }
                if !structural {
                    saved.index = Some(index);
                    saved.cursor = Some(cursor);
                    saved.version = version;
                    return Ok(saved.index.clone());
                }
            }
        }
        let index = RatingIndex::read(conn)?.map(Arc::new);
        *slot = Some(Self {
            version,
            cursor: crate::library::provider::change_cursor(conn)?,
            index: index.clone(),
        });
        Ok(index)
    }
}
