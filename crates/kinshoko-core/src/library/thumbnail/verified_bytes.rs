//! Recently verified small thumbnail payloads. The pack index still selects
//! the key and generation on every byte read. No cache or file handle is needed
//! for permanent deletion to reclaim the resident copies.
use super::Entry;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::SystemTime;

#[derive(Default)]
struct Cache {
    roots: HashMap<PathBuf, HashMap<String, Payload>>,
    bytes: usize,
    entries: usize,
    epoch: u64,
}

struct Payload {
    bytes: Arc<[u8]>,
    record: Option<(String, u64, SystemTime)>,
}

static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(Mutex::default);

pub(crate) fn epoch() -> u64 {
    CACHE.lock().unwrap_or_else(|e| e.into_inner()).epoch
}

pub(super) fn get(root: &Path, entry: &Entry, modified: SystemTime) -> Option<Arc<[u8]>> {
    let cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let payload = cache.roots.get(root)?.get(&entry.key)?;
    let (generation, pos, stamp) = payload.record.as_ref()?;
    (generation == &entry.generation
        && *pos == entry.pos
        && *stamp == modified
        && payload.bytes.len() as u64 == entry.bytes)
        .then(|| Arc::clone(&payload.bytes))
}

pub(in crate::library) fn retain(
    root: &Path,
    key: &str,
    bytes: &[u8],
    record: Option<(&str, u64, SystemTime)>,
    epoch: u64,
) -> Option<Weak<[u8]>> {
    if bytes.len() > 64 * 1024 {
        return None;
    }
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if cache.epoch != epoch {
        return None;
    }
    if let Some(old) = cache
        .roots
        .get_mut(root)
        .and_then(|entries| entries.get_mut(key))
        && old.bytes.as_ref() == bytes
    {
        if let Some((id, pos, modified)) = record {
            old.record = Some((id.to_owned(), pos, modified));
        }
        return Some(Arc::downgrade(&old.bytes));
    }
    if cache.bytes + bytes.len() > 4 << 20 || cache.entries >= 256 {
        cache.roots.clear();
        cache.bytes = 0;
        cache.entries = 0;
    }
    let bytes: Arc<[u8]> = bytes.into();
    let weak = Arc::downgrade(&bytes);
    cache.bytes += bytes.len();
    let previous = cache.roots.entry(root.to_owned()).or_default().insert(
        key.to_owned(),
        Payload {
            bytes,
            record: record.map(|(id, pos, modified)| (id.to_owned(), pos, modified)),
        },
    );
    if let Some(old) = previous {
        cache.bytes -= old.bytes.len();
    } else {
        cache.entries += 1;
    }
    Some(weak)
}

pub(super) fn invalidate(root: &Path) {
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    cache.epoch = cache.epoch.wrapping_add(1);
    if let Some(entries) = cache.roots.remove(root) {
        cache.entries -= entries.len();
        cache.bytes -= entries.values().map(|p| p.bytes.len()).sum::<usize>();
    }
}
