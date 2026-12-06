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
