//! Stable source coordinates for the all-library wall. One numeric identity per original
//! and a newest-first list let a query project matches without sorting or hashing their SHAs.
use super::*;
use std::sync::Arc;

pub(in crate::workspace) type Coordinate = (usize, usize);
type SetSlot = (usize, Option<u32>);

pub(in crate::workspace) struct Entry {
    pub source: Coordinate,
    pub seq: i64,
    pub original: usize,
    pub set: Option<SetSlot>,
}

pub(in crate::workspace) struct WallOrder {
    pub entries: Vec<Entry>,
    pub originals: usize,
    pub sets: Vec<String>,
    pub duplicates: Arc<std::collections::HashMap<String, Vec<Coordinate>>>,
}

impl WallOrder {
    pub(super) fn new(providers: &[Arc<Provider>]) -> Self {
        let mut originals = FastMap::default();
        let mut set_ids = FastMap::default();
        let mut sets = Vec::new();
        let mut first = Vec::new();
        let mut fallback = Vec::new();
        let mut duplicates = std::collections::HashMap::<String, Vec<Coordinate>>::new();
        let mut entries = Vec::new();
        for (p, provider) in providers.iter().enumerate() {
            for (i, image) in provider.images.iter().enumerate() {
                let source = (p, i);
                let set = image.set.as_ref().map(|set| {
                    let id = *set_ids.entry(set.key.as_str()).or_insert_with(|| {
                        sets.push(set.key.clone());
                        sets.len() - 1
                    });
                    (id, set.page)
                });
                let original = *originals.entry(image.sha256.as_str()).or_insert_with(|| {
                    first.push(source);
                    fallback.push(None);
                    first.len() - 1
                });
                if first[original] != source {
                    if let Some(shared) = duplicates.get_mut(image.sha256.as_str()) {
                        shared.push(source);
                    } else {
                        duplicates.insert(image.sha256.clone(), vec![first[original], source]);
                    }
                }
                if fallback[original].is_none() {
                    fallback[original] = set;
                }
                if !image.deleted && provider.registration.unavailable.is_none() {
                    entries.push((
                        image.imported_at,
                        Entry {
                            source,
                            seq: image.seq,
                            original,
                            set,
                        },
                    ));
                }
            }
        }
        // Providers are registered in library-ID order; seq is unique in a provider.
        entries.sort_unstable_by_key(|(time, e)| std::cmp::Reverse((*time, e.source.0, e.seq)));
        let entries = entries
            .into_iter()
            .map(|(_, mut entry)| {
                entry.set = entry.set.or(fallback[entry.original]);
                entry
            })
            .collect();
        Self {
            entries,
            originals: first.len(),
            sets,
            duplicates: Arc::new(duplicates),
        }
    }
}

/// A wall order reused from the prior snapshot, or being built on its own thread from the rows
/// alone while the snapshot finishes its other parts.
pub(super) enum Building {
    Ready(Arc<WallOrder>),
    Thread(std::thread::JoinHandle<WallOrder>),
}

impl Building {
    /// `same_order`: no live inventory moved a row, so the prior order still holds when the
    /// providers are the same ones in the same state of availability.
    pub(super) fn start(
        providers: &[Arc<Provider>],
        prior: Option<&Snapshot>,
        same_order: bool,
    ) -> Self {
        if let Some(old) = prior.filter(|old| {
            same_order
                && old.providers.len() == providers.len()
                && old.providers.iter().zip(providers).all(|(a, b)| {
                    a.registration.library == b.registration.library
                        && a.registration.unavailable == b.registration.unavailable
                })
        }) {
            return Self::Ready(old.order.clone());
        }
        let rows = providers.to_vec();
        match std::thread::Builder::new().spawn(move || WallOrder::new(&rows)) {
            Ok(thread) => Self::Thread(thread),
            Err(_) => Self::Ready(Arc::new(WallOrder::new(providers))),
        }
    }

    pub(super) fn finish(self) -> Arc<WallOrder> {
        match self {
            Self::Ready(order) => order,
            Self::Thread(thread) => Arc::new(
                thread
                    .join()
                    .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
            ),
        }
    }
}
