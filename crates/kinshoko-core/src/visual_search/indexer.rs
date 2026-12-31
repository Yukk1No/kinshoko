use super::{
    Cache, CacheUnavailable, Features, Key, Rows, sample, similar_ref::Spatial,
    source_match::Fingerprint,
};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};

/// Clone for the controller. Use a fresh token for each generation.
#[derive(Clone, Default)]
pub struct Cancel(Arc<AtomicBool>);
impl Cancel {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release)
    }
    fn cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub struct Progress {
    pub total: usize,
    pub ready: usize,
    pub pending: usize,
    pub failed: usize,
}

fn extract(key: &Key, bytes: Vec<u8>) -> Option<Features> {
    if Sha256::digest(&bytes)[..] != key.sha {
        return None;
    }
    let gray = sample(&bytes)?;
    Some(Features {
        similar: Spatial::extract(&gray)?,
        source: Fingerprint::extract(&gray),
    })
}

impl Cache {
    /// Run on a background thread after releasing session locks. Supply one key
    /// per authorized image ID and a bounded file reader (None for unavailable).
    /// Cancellation keeps committed batches and leaves unfinished work pending.
    pub fn index(
        &mut self,
        keys: &[Key],
        workers: usize,
        token: &Cancel,
        load: impl Fn(&Key) -> Option<Vec<u8>> + Sync,
        mut report: impl FnMut(Progress),
    ) -> Result<Progress, CacheUnavailable> {
        let mut progress = Progress {
            total: keys.len(),
            pending: keys.len(),
            ..Default::default()
        };
        report(progress);
        for batch in keys.chunks(256) {
            if token.cancelled() {
                break;
            }
            let hits = self.read(batch)?;
            let mut known: HashMap<_, _> = hits.iter().map(|(k, v)| (k.sha, v.clone())).collect();
            let mut groups = HashMap::<_, Vec<&Key>>::new();
            for key in batch {
                if !hits.contains_key(key) {
                    groups.entry(key.sha).or_default().push(key);
                }
            }
            let jobs: Vec<_> = groups
                .iter()
                .filter(|(sha, _)| !known.contains_key(*sha))
                .collect();
            if !jobs.is_empty() {
                let width = workers.clamp(1, 8).min(jobs.len());
                thread::scope(|scope| {
                    let mut handles = Vec::new();
                    for chunk in jobs.chunks(jobs.len().div_ceil(width)) {
                        let load = &load;
                        handles.push(scope.spawn(move || {
                            let mut done = Vec::new();
                            for (sha, group) in chunk {
                                for key in group.iter() {
                                    if token.cancelled() {
                                        return done;
                                    }
                                    if let Some(features) = load(key)
                                        .filter(|_| !token.cancelled())
                                        .and_then(|bytes| extract(key, bytes))
                                    {
                                        done.push((**sha, Arc::new(features)));
                                        break;
                                    }
                                }
                            }
                            done
                        }));
                    }
                    for handle in handles {
                        known.extend(handle.join().expect("visual worker panicked"))
                    }
                });
            }
            if token.cancelled() {
                break;
            }
            let mut writes = Rows::new();
            let mut failed = 0;
            for (sha, group) in groups {
                if let Some(features) = known.get(&sha) {
                    for key in group {
                        writes.insert(key.clone(), features.clone());
                    }
                } else {
                    failed += group.len();
                }
            }
            if !writes.is_empty() && !self.write(&writes, || token.cancelled())? {
                break;
            }
            // Progress counts input positions, even when several share one cache row.
            progress.ready += batch.len() - failed;
            progress.failed += failed;
            progress.pending -= batch.len();
            report(progress);
        }
        Ok(progress)
    }
}
