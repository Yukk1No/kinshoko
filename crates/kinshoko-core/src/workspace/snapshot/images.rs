//! Ordered provider rows. Source coordinates are offsets within this snapshot. A delta
//! shares untouched sequence buckets, even if inserting a row shifts their offsets.
use super::*;
use crate::search::fast_hash::{FastHasher, FastMap};
use std::hash::Hasher;
use std::sync::Arc;

#[derive(Clone)]
pub(in crate::workspace) struct Images {
    groups: Vec<Group>,
    len: usize,
    // Image IDs survive a change of sequence. Copy only the affected shards on insert/delete.
    sequences: Vec<Arc<FastMap<String, i64>>>,
    // Keep stable sequences, since an insertion may move every following wall coordinate.
    sha_sequences: Vec<Arc<Vec<i64>>>,
}

#[derive(Clone)]
struct Group {
    key: i64,
    start: usize,
    rows: Arc<Vec<ProviderImage>>,
}

pub(super) const SHA_SHARDS: usize = 1024;

pub(super) fn sha_shard(key: &str) -> usize {
    let mut hash = FastHasher::default();
    hash.write(key.as_bytes());
    hash.finish() as usize & (SHA_SHARDS - 1)
}

pub(super) fn shard(key: &str) -> usize {
    sha_shard(key) & 255
}

impl Images {
    pub(in crate::workspace) fn new(images: Vec<ProviderImage>) -> Self {
        let len = images.len();
        let mut sequences: Vec<_> = (0..256)
            .map(|_| FastMap::with_capacity_and_hasher(len / 256, Default::default()))
            .collect();
        let mut sha_sequences: Vec<_> = (0..SHA_SHARDS)
            .map(|_| Vec::with_capacity(len / SHA_SHARDS))
            .collect();
        let mut groups = Vec::new();
        let mut rows = Vec::new();
        let mut start = 0;
        let mut key = 0;
        for image in images {
            let next = wall_index::bucket(image.seq);
            if next != key && !rows.is_empty() {
                let next_start = start + rows.len();
                groups.push(Group {
                    key,
                    start,
                    rows: Arc::new(std::mem::take(&mut rows)),
                });
                start = next_start;
            }
            key = next;
            sha_sequences[sha_shard(&image.sha256)].push(image.seq);
            sequences[shard(&image.id)].insert(image.id.clone(), image.seq);
            rows.push(image);
        }
        if !rows.is_empty() {
            groups.push(Group {
                key,
                start,
                rows: Arc::new(rows),
            });
        }
        let empty_ids = Arc::new(FastMap::default());
        let empty_seqs = Arc::new(Vec::new());
        Self {
            groups,
            len,
            sequences: sequences
                .into_iter()
                .map(|map| {
                    if map.is_empty() {
                        empty_ids.clone()
                    } else {
                        Arc::new(map)
                    }
                })
                .collect(),
            sha_sequences: sha_sequences
                .into_iter()
                .map(|seqs| {
                    if seqs.is_empty() {
                        empty_seqs.clone()
                    } else {
                        Arc::new(seqs)
                    }
                })
                .collect(),
        }
    }

    pub(in crate::workspace) fn groups(&self) -> impl Iterator<Item = (i64, &[ProviderImage])> {
        self.groups.iter().map(|g| (g.key, g.rows.as_slice()))
    }

    pub(in crate::workspace) fn group(&self, key: i64) -> &[ProviderImage] {
        self.groups
            .binary_search_by(|g| key.cmp(&g.key))
            .ok()
            .map_or(&[], |i| self.groups[i].rows.as_slice())
    }

    pub(in crate::workspace) fn by_id(&self, id: &str) -> Option<&ProviderImage> {
        self.locate(id).map(|(_, image)| image)
    }

    pub(in crate::workspace) fn locate(&self, id: &str) -> Option<(usize, &ProviderImage)> {
        let &seq = self.sequences[shard(id)].get(id)?;
        self.at_sequence(seq)
    }

    fn at_sequence(&self, seq: i64) -> Option<(usize, &ProviderImage)> {
        let key = wall_index::bucket(seq);
        let group = &self.groups[self.groups.binary_search_by(|g| key.cmp(&g.key)).ok()?];
        // In a full bucket sequence numbers directly address the descending run.
        let dense = (group.rows[0].seq - seq) as usize;
        let i = if group.rows.get(dense).is_some_and(|image| image.seq == seq) {
            dense
        } else {
            group
                .rows
                .binary_search_by(|image| seq.cmp(&image.seq))
                .ok()?
        };
        Some((group.start + i, &group.rows[i]))
    }

    pub(super) fn sha_rows(&self, shard: usize) -> impl Iterator<Item = (usize, &ProviderImage)> {
        self.sha_sequences[shard]
            .iter()
            .map(|&seq| self.at_sequence(seq).expect("indexed inventory sequence"))
    }

    pub(in crate::workspace) fn len(&self) -> usize {
        self.len
    }

    pub(in crate::workspace) fn iter(&self) -> impl Iterator<Item = &ProviderImage> {
        self.groups.iter().flat_map(|g| g.rows.iter())
    }

    pub(super) fn patched(
        &self,
        delta: crate::library::provider::ProviderDelta,
        veto: &mut Veto,
    ) -> Option<(Self, BTreeSet<i64>)> {
        let mut sequences = self.sequences.clone();
        let mut sha_sequences = self.sha_sequences.clone();
        let mut edits = BTreeMap::<i64, Vec<ProviderImage>>::new();
        let mut count = self.len;
        let mut new_sequences = BTreeMap::new();
        for id in &delta.touched {
            if let Some(old) = self.by_id(id) {
                edits.entry(wall_index::bucket(old.seq)).or_default();
                veto.remove(old);
                let seqs = Arc::make_mut(&mut sha_sequences[sha_shard(&old.sha256)]);
                seqs.remove(seqs.binary_search_by(|s| old.seq.cmp(s)).ok()?);
                count -= 1;
            }
        }
        for image in delta.changed {
            if !delta.touched.contains(&image.id) {
                return None;
            }
            count += 1;
            new_sequences.insert(image.id.clone(), image.seq);
            veto.add(&image);
            let seqs = Arc::make_mut(&mut sha_sequences[sha_shard(&image.sha256)]);
            let at = seqs.binary_search_by(|s| image.seq.cmp(s)).err()?;
            seqs.insert(at, image.seq);
            edits
                .entry(wall_index::bucket(image.seq))
                .or_default()
                .push(image);
        }
        if count != delta.total {
            return None;
        }
        let keys = edits.keys().copied().collect();
        let mut groups = self.groups.clone();
        for (key, mut changed) in edits {
            let at = groups.binary_search_by(|g| key.cmp(&g.key));
            if let Ok(at) = at {
                for old in groups[at].rows.iter() {
                    if !delta.touched.contains(&old.id) {
                        changed.push(old.clone());
                    }
                }
                groups.remove(at);
            }
            if !changed.is_empty() {
                changed.sort_unstable_by_key(|row| std::cmp::Reverse(row.seq));
                if changed.windows(2).any(|w| w[0].seq == w[1].seq) {
                    return None;
                }
                groups.insert(
                    at.unwrap_or_else(|i| i),
                    Group {
                        key,
                        start: 0,
                        rows: Arc::new(changed),
                    },
                );
            }
        }
        let mut start = 0;
        for group in &mut groups {
            group.start = start;
            start += group.rows.len();
        }
        for id in &delta.touched {
            let shard = &mut sequences[shard(id)];
            if shard.get(id) != new_sequences.get(id) {
                if let Some(seq) = new_sequences.remove(id) {
                    Arc::make_mut(shard).insert(id.clone(), seq);
                } else {
                    Arc::make_mut(shard).remove(id);
                }
            }
        }
        Some((
            Self {
                groups,
                sequences,
                sha_sequences,
                len: count,
            },
            keys,
        ))
    }
}

impl std::ops::Index<usize> for Images {
    type Output = ProviderImage;
    fn index(&self, index: usize) -> &Self::Output {
        let group = &self.groups[self.groups.partition_point(|g| g.start <= index) - 1];
        &group.rows[index - group.start]
    }
}

impl<'a> IntoIterator for &'a Images {
    type Item = &'a ProviderImage;
    type IntoIter = Box<dyn Iterator<Item = Self::Item> + 'a>;
    fn into_iter(self) -> Self::IntoIter {
        Box::new(self.iter())
    }
}
