//! Continue a live inventory from the library's change log, and the per-source veto counts
//! the sealed set is built from (#147 S7-a).
use super::*;
use crate::library::provider::{ChangeCursor, ProviderDelta, ProviderRead};
use crate::library::{ContentRating, SafeModeScope};
use crate::search::fast_hash::FastMap;
use std::sync::Arc;

/// A live inventory read in full, or patched from the change log onto the prior one.
pub(super) struct Online {
    pub(super) images: Images,
    pub(super) vocabulary: std::sync::Arc<Vocabulary>,
    pub(super) chunks: wall_index::Staged,
    pub(super) veto: Veto,
    /// `None` for a library without a complete change log; it is read in full every time.
    pub(super) cursor: Option<ChangeCursor>,
    pub(super) reader: std::sync::Weak<crate::Library>,
    pub(super) patched: bool,
    pub(super) same_order: bool,
}

/// Rated sources per original (by byte SHA-256) in one inventory, per rating rank (#147 S7-a).
/// Safe mode seals an original when any source in any library, including offline libraries'
/// last known facts and trashed images, has a rating the scope covers: the sealed set is the
/// OR over every provider's counts, so one library's change reseals another library's copy.
/// Ratings no scope covers are not counted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::workspace) struct Veto(Vec<Arc<FastMap<String, [u32; 4]>>>);

impl Default for Veto {
    fn default() -> Self {
        Self(vec![Default::default(); 256])
    }
}

impl Veto {
    pub(in crate::workspace) fn of(images: &[ProviderImage]) -> Self {
        let mut veto = Self::default();
        for image in images {
            veto.add(image);
        }
        veto
    }

    fn rank(image: &ProviderImage) -> Option<usize> {
        let rating = image.effective_rating()?;
        crate::library::SafeModeScope::Sensitive
            .covers(rating)
            .then_some(rating as usize)
    }

    pub(super) fn add(&mut self, image: &ProviderImage) {
        if let Some(rank) = Self::rank(image) {
            Arc::make_mut(&mut self.0[images::shard(&image.sha256)])
                .entry(image.sha256.clone())
                .or_default()[rank] += 1;
        }
    }

    pub(super) fn remove(&mut self, image: &ProviderImage) {
        let Some(rank) = Self::rank(image) else {
            return;
        };
        let bucket = Arc::make_mut(&mut self.0[images::shard(&image.sha256)]);
        if let Some(counts) = bucket.get_mut(&image.sha256) {
            counts[rank] = counts[rank].saturating_sub(1);
            if counts.iter().all(|&n| n == 0) {
                bucket.remove(&image.sha256);
            }
        }
    }

    pub(in crate::workspace) fn seals(
        &self,
        bucket: usize,
        scope: SafeModeScope,
    ) -> impl Iterator<Item = &String> + '_ {
        self.0[bucket]
            .iter()
            .filter(move |(_, counts)| {
                counts.iter().enumerate().any(|(rank, &n)| {
                    n > 0 && ContentRating::from_rank(rank as i64).is_some_and(|r| scope.covers(r))
                })
            })
            .map(|(sha, _)| sha)
    }
}

/// A change to a source invalidates only the corresponding hash shards of the all-source OR.
pub(in crate::workspace) struct Seals(Vec<Arc<BTreeSet<String>>>);

impl Seals {
    pub(super) fn collect(
        providers: &[Arc<Provider>],
        scope: SafeModeScope,
        prior: Option<&Snapshot>,
    ) -> Self {
        let previous = prior.filter(|s| s.scope == scope && s.providers.len() == providers.len());
        Self(
            (0..256)
                .map(|i| {
                    if let Some(s) = previous
                        && providers
                            .iter()
                            .zip(&s.providers)
                            .all(|(a, b)| Arc::ptr_eq(&a.veto.0[i], &b.veto.0[i]))
                    {
                        s.adult.0[i].clone()
                    } else {
                        Arc::new(
                            providers
                                .iter()
                                .flat_map(|p| p.veto.seals(i, scope))
                                .cloned()
                                .collect(),
                        )
                    }
                })
                .collect(),
        )
    }

    pub(in crate::workspace) fn contains(&self, sha: &str) -> bool {
        self.0[images::shard(sha)].contains(sha)
    }

    #[cfg(test)]
    pub(in crate::workspace) fn all(&self) -> BTreeSet<String> {
        self.0.iter().flat_map(|s| s.iter().cloned()).collect()
    }
}

type Patched = (Images, wall_index::Staged, Veto);

fn patch(
    prior: &Provider,
    live: &Live,
    delta: ProviderDelta,
) -> Result<Option<Patched>, CatalogError> {
    let mut veto = prior.veto.clone();
    let Some((images, keys)) = prior.images.patched(delta, &mut veto) else {
        return Ok(None);
    };
    let chunks = live.chunks.patched(&images, &keys)?;
    Ok(Some((images, chunks, veto)))
}

pub(super) struct LiveRead<'a> {
    pub(super) position: usize,
    pub(super) library: &'a std::sync::Arc<crate::Library>,
    pub(super) revisions: (i64, i64),
    /// The cached inventory of this same reader, which a delta may continue.
    pub(super) prior: Option<std::sync::Arc<Provider>>,
}

/// One live inventory: a delta onto `read.prior` when the change log vouches for it,
/// otherwise the whole library.
pub(super) fn read_inventory(read: &LiveRead<'_>) -> Result<Online, CatalogError> {
    let reader = std::sync::Arc::downgrade(read.library);
    let prior = read
        .prior
        .as_deref()
        .and_then(|p| Some((p, p.live.as_ref()?)));
    let mut seed = None;
    let full = match prior {
        Some((prior, live)) => match read.library.provider_read(live.cursor, |touched| {
            // A counted row's former tags are known only to `tag_usage` (#147 S24).
            touched
                .iter()
                .any(|id| prior.images.by_id(id).is_some() && !prior.images.tags().is_listed(id))
        })? {
            ProviderRead::Delta(delta) => {
                let (cursor, revisions) = (
                    delta.cursor,
                    (delta.list_revision, delta.vocabulary_revision),
                );
                if revisions != read.revisions {
                    return Err(Error::CursorExpired.into());
                }
                let same_order = delta.changed.len()
                    == delta
                        .touched
                        .iter()
                        .filter(|id| prior.images.by_id(id).is_some())
                        .count()
                    && delta.changed.iter().all(|new| {
                        prior.images.by_id(&new.id).is_some_and(|old| {
                            old.sha256 == new.sha256
                                && old.seq == new.seq
                                && old.imported_at == new.imported_at
                                && old.deleted == new.deleted
                                && old.set == new.set
                        })
                    });
                if let Some((images, chunks, veto)) = patch(prior, live, delta)? {
                    let vocabulary = match &prior.vocabulary {
                        Some(known) if prior.revision == read.revisions.1 => known.clone(),
                        _ => read.library.shared_vocabulary()?,
                    };
                    if vocabulary.revision != read.revisions.1 {
                        return Err(Error::CursorExpired.into());
                    }
                    return Ok(Online {
                        images,
                        vocabulary,
                        chunks,
                        veto,
                        cursor: Some(cursor),
                        reader,
                        patched: true,
                        same_order,
                    });
                }
                read.library.provider_snapshot()?
            }
            ProviderRead::Full(snapshot) => snapshot,
        },
        None => {
            let __t = std::time::Instant::now();
            let (full, rating) = read.library.provider_inventory()?;
            seed = Some(rating);
            prof!(__t, "inv.provider_inventory");
            full
        }
    };
    let __t = std::time::Instant::now();
    // The rating index seed and the stored groups only read the rows: they run beside the
    // vocabulary and the veto.
    let (vocabulary, veto, chunks) = std::thread::scope(|scope| {
        let rows = &full;
        let seeding = seed.and_then(|seed| {
            std::thread::Builder::new()
                .spawn_scoped(scope, move || seed.store(rows))
                .inspect_err(|_| seed.store(rows))
                .ok()
        });
        let staging = std::thread::Builder::new()
            .spawn_scoped(scope, move || wall_index::Chunks::of_rows(&rows.images))
            .ok();
        let vocabulary = read.library.shared_vocabulary();
        let veto = Veto::of(&full.images);
        let chunks = match staging {
            Some(thread) => thread
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
            None => wall_index::Chunks::of_rows(&full.images),
        };
        if let Some(seeding) = seeding {
            seeding
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic));
        }
        (vocabulary, veto, chunks)
    });
    let (vocabulary, chunks) = (vocabulary?, chunks?);
    prof!(__t, "inv.vocabulary_veto_seed_chunks");
    if (full.list_revision, full.vocabulary_revision) != read.revisions
        || vocabulary.revision != read.revisions.1
    {
        return Err(Error::CursorExpired.into());
    }
    let images = Images::new(full.images).with_tags(full.tags);
    prof!(__t, "inv.images_new");
    Ok(Online {
        chunks,
        veto,
        images,
        vocabulary,
        cursor: full.cursor,
        reader,
        patched: false,
        same_order: false,
    })
}
