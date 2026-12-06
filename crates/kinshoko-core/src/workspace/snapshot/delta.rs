//! Continue a live inventory from the library's change log, and the per-source veto counts
//! the sealed set is built from (#147 S7-a).
use super::*;
use crate::library::ContentRating;
use crate::library::provider::{ChangeCursor, ProviderDelta, ProviderRead};

/// A live inventory read in full, or patched from the change log onto the prior one.
pub(super) struct Online {
    pub(super) images: Vec<ProviderImage>,
    pub(super) vocabulary: Vocabulary,
    pub(super) chunks: wall_index::Chunks,
    pub(super) veto: Veto,
    /// `None` for a library without a complete change log; it is read in full every time.
    pub(super) cursor: Option<ChangeCursor>,
    pub(super) reader: std::sync::Weak<crate::Library>,
    pub(super) patched: bool,
}

/// Rated sources per original (by byte SHA-256) in one inventory, per rating rank (#147 S7-a).
/// Safe mode seals an original when any source in any library, including offline libraries'
/// last known facts and trashed images, has a rating the scope covers: the sealed set is the
/// OR over every provider's counts, so one library's change reseals another library's copy.
/// Ratings no scope covers are not counted.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(in crate::workspace) struct Veto(std::collections::HashMap<String, [u32; 4]>);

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

    fn add(&mut self, image: &ProviderImage) {
        if let Some(rank) = Self::rank(image) {
            self.0.entry(image.sha256.clone()).or_default()[rank] += 1;
        }
    }

    fn remove(&mut self, image: &ProviderImage) {
        let Some(rank) = Self::rank(image) else {
            return;
        };
        if let Some(counts) = self.0.get_mut(&image.sha256) {
            counts[rank] = counts[rank].saturating_sub(1);
            if counts.iter().all(|&n| n == 0) {
                self.0.remove(&image.sha256);
            }
        }
    }

    pub(in crate::workspace) fn seals(
        &self,
        scope: crate::library::SafeModeScope,
    ) -> impl Iterator<Item = &String> + '_ {
        self.0
            .iter()
            .filter(move |(_, counts)| {
                counts.iter().enumerate().any(|(rank, &n)| {
                    n > 0 && ContentRating::from_rank(rank as i64).is_some_and(|r| scope.covers(r))
                })
            })
            .map(|(sha, _)| sha)
    }
}

/// Merge two newest-first runs with distinct `seq`.
fn merge(kept: Vec<ProviderImage>, changed: Vec<ProviderImage>) -> Vec<ProviderImage> {
    let mut out = Vec::with_capacity(kept.len() + changed.len());
    let mut kept = kept.into_iter().peekable();
    let mut changed = changed.into_iter().peekable();
    loop {
        let from_kept = match (kept.peek(), changed.peek()) {
            (Some(a), Some(b)) => a.seq > b.seq,
            (Some(_), None) => true,
            (None, Some(_)) => false,
            (None, None) => break,
        };
        out.extend(if from_kept {
            kept.next()
        } else {
            changed.next()
        });
    }
    out
}

type Patched = (Vec<ProviderImage>, wall_index::Chunks, Veto);

/// Patch the prior inventory with a delta. `None` when the result cannot be the library's
/// inventory (a count or an order that does not hold); the caller then reads it in full.
fn patch(
    prior: &Provider,
    live: &Live,
    delta: ProviderDelta,
) -> Result<Option<Patched>, CatalogError> {
    let mut veto = prior.veto.clone();
    let mut keys = BTreeSet::new();
    let mut kept = Vec::with_capacity(prior.images.len());
    for image in &prior.images {
        if delta.touched.contains(&image.id) {
            veto.remove(image);
            keys.insert(wall_index::bucket(image.seq));
        } else {
            kept.push(image.clone());
        }
    }
    for image in &delta.changed {
        if !delta.touched.contains(&image.id) {
            return Ok(None);
        }
        veto.add(image);
        keys.insert(wall_index::bucket(image.seq));
    }
    let images = merge(kept, delta.changed);
    if images.len() != delta.total || images.windows(2).any(|w| w[0].seq <= w[1].seq) {
        return Ok(None);
    }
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
    let full = match prior {
        Some((prior, live)) => match read.library.provider_read(live.cursor)? {
            ProviderRead::Delta(delta) => {
                let (cursor, revisions) = (
                    delta.cursor,
                    (delta.list_revision, delta.vocabulary_revision),
                );
                if revisions != read.revisions {
                    return Err(Error::CursorExpired.into());
                }
                if let Some((images, chunks, veto)) = patch(prior, live, delta)? {
                    let vocabulary = match &prior.vocabulary {
                        Some(known) if prior.revision == read.revisions.1 => known.clone(),
                        _ => read.library.vocabulary()?,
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
                    });
                }
                read.library.provider_snapshot()?
            }
            ProviderRead::Full(snapshot) => snapshot,
        },
        None => read.library.provider_snapshot()?,
    };
    let vocabulary = read.library.vocabulary()?;
    if (full.list_revision, full.vocabulary_revision) != read.revisions
        || vocabulary.revision != read.revisions.1
    {
        return Err(Error::CursorExpired.into());
    }
    Ok(Online {
        chunks: wall_index::Chunks::all(&full.images)?,
        veto: Veto::of(&full.images),
        images: full.images,
        vocabulary,
        cursor: full.cursor,
        reader,
        patched: false,
    })
}
