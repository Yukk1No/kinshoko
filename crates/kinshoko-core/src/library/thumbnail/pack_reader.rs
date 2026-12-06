use super::*;
use crate::search::fast_hash::FastMap;
use std::sync::{Arc, Mutex, OnceLock, Weak, mpsc};
use std::time::{Duration, Instant};

type LeaseState = Mutex<Option<ReadLease>>;
static READERS: Mutex<Vec<Weak<LeaseState>>> = Mutex::new(Vec::new());

/// Release an idle read burst before a local writer requests the exclusive
/// file lock. Other processes still coordinate through the bounded file lease.
pub(super) fn yield_to_writer(dir: &Path) {
    let readers: Vec<_> = READERS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .filter_map(Weak::upgrade)
        .collect();
    for reader in readers {
        if let Ok(mut active) = reader.try_lock()
            && active.as_ref().is_some_and(|lease| lease.pack.dir == dir)
        {
            active.take();
        }
    }
}

/// A short shared lock lets adjacent requests reuse the SQLite index without
/// pinning it against compaction, corruption recovery or library relocation.
#[derive(Default)]
pub(in crate::library) struct PackReader {
    lease: Arc<LeaseState>,
    expiry: OnceLock<mpsc::SyncSender<()>>,
}

impl Drop for PackReader {
    fn drop(&mut self) {
        self.lease.lock().unwrap_or_else(|e| e.into_inner()).take();
    }
}

impl PackReader {
    pub(in crate::library) fn get(
        &self,
        pack: impl FnOnce() -> MediaCachePack,
        key: &str,
    ) -> Option<Vec<u8>> {
        let mut active = self.lease.lock().unwrap_or_else(|e| e.into_inner());
        if active.as_ref().is_some_and(|l| l.until <= Instant::now()) {
            *active = None;
        }
        if active.is_none() {
            *active = Some(ReadLease::open(pack())?);
            self.schedule_expiry();
        }
        let lease = active.as_mut()?;
        if let Some(bytes) = lease.verified(key) {
            drop(active);
            return Some(bytes.to_vec());
        }
        let selected = lease.select(key);
        let epoch = verified_bytes::epoch();
        if selected.is_none() {
            *active = None;
        }
        drop(active);
        // An open segment is a lease on that generation. Large reads do not hold
        // the index mutex or extend its deadline while validating the payload.
        let (entry, segment) = selected?;
        segment
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .read(&entry, epoch)
            .ok()
    }

    fn schedule_expiry(&self) {
        let timer = self.expiry.get_or_init(|| {
            let state = Arc::clone(&self.lease);
            {
                let mut readers = READERS.lock().unwrap_or_else(|e| e.into_inner());
                readers.retain(|reader| reader.strong_count() > 0);
                readers.push(Arc::downgrade(&state));
            }
            let (send, wake) = mpsc::sync_channel(1);
            std::thread::spawn(move || {
                while wake.recv().is_ok() {
                    loop {
                        let mut active = state.lock().unwrap_or_else(|e| e.into_inner());
                        let Some(lease) = active.as_ref() else { break };
                        let remaining = lease.until.saturating_duration_since(Instant::now());
                        if remaining.is_zero() {
                            *active = None;
                            break;
                        }
                        drop(active);
                        std::thread::sleep(remaining);
                    }
                }
            });
            send
        });
        let _ = timer.try_send(());
    }
}

struct ReadLease {
    pack: MediaCachePack,
    index: Connection,
    query: String,
    segments: FastMap<String, OpenSegment>,
    nearby: FastMap<String, Entry>,
    until: Instant,
    burst_until: Instant,
    // Drop the SQLite connection before releasing this lock.
    _lock: File,
}

impl ReadLease {
    fn open(pack: MediaCachePack) -> Option<Self> {
        let lock = File::open(pack.dir.join("writer.lock")).ok()?;
        lock.lock_shared().ok()?;
        let index = Connection::open_with_flags(
            pack.dir.join("index.sqlite"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .ok()?;
        // The file lock already fixes this generation for the lease. Keep one
        // SQLite snapshot so every key does not reacquire the WAL read lock.
        index.execute_batch("BEGIN").ok()?;
        let opened = Instant::now();
        Some(Self {
            pack,
            index,
            query: format!("{SELECT} WHERE key=?1"),
            segments: FastMap::default(),
            nearby: FastMap::default(),
            until: opened + Duration::from_millis(3),
            burst_until: opened + Duration::from_millis(16),
            _lock: lock,
        })
    }

    // Both the index and the open segment belong to this shared lock. A hit
    // needs neither another SQL lookup nor the segment's seek mutex.
    fn verified(&self, key: &str) -> Option<Arc<[u8]>> {
        let entry = self.nearby.get(key)?;
        let segment = self.segments.get(&entry.generation)?;
        if entry.size != segment.size {
            return None;
        }
        verified_bytes::get(&self.pack.dir, entry, segment.modified?)
    }

    fn select(&mut self, key: &str) -> Option<(Entry, Arc<Mutex<ReadSegment>>)> {
        let entry = match self.nearby.remove(key) {
            Some(entry) => entry,
            None => self
                .index
                .prepare_cached(&self.query)
                .ok()?
                .query_row([key], Entry::row)
                .ok()?,
        };
        if let Some(segment) = self.segments.get_mut(&entry.generation) {
            // The second request for a segment can share the offsets as well
            // as the file. Bound speculative work for large packs and discard
            // all offsets together with their SQLite snapshot.
            if !segment.loaded_offsets {
                segment.loaded_offsets = true;
                if remember_offsets(&self.index, &entry.generation, &mut self.nearby).is_ok() {
                    // Keep the prefetched offsets for one frame from open.
                    // Further hits cannot extend this deadline.
                    self.until = self.burst_until;
                }
            }
            return (segment.size == entry.size).then(|| (entry, Arc::clone(&segment.file)));
        }
        let mut file = File::open(self.pack.path(&entry.generation).ok()?).ok()?;
        let metadata = entry.validate_segment(&mut file).ok()?;
        let modified = metadata.modified().ok();
        let segment = Arc::new(Mutex::new(ReadSegment {
            root: self.pack.dir.clone(),
            modified,
            file,
            read_once: false,
            contents: None,
        }));
        if self.segments.len() >= 8 {
            self.segments.clear();
        }
        self.segments.insert(
            entry.generation.clone(),
            OpenSegment {
                size: entry.size,
                modified,
                file: Arc::clone(&segment),
                loaded_offsets: false,
            },
        );
        Some((entry, segment))
    }
}

struct OpenSegment {
    size: u64,
    modified: Option<std::time::SystemTime>,
    file: Arc<Mutex<ReadSegment>>,
    loaded_offsets: bool,
}

fn remember_offsets(
    index: &Connection,
    generation: &str,
    nearby: &mut FastMap<String, Entry>,
) -> rusqlite::Result<()> {
    let remaining = 128_usize.saturating_sub(nearby.len());
    if remaining != 0 {
        let mut stmt = index.prepare_cached(&format!("{SELECT} WHERE generation=?1 LIMIT ?2"))?;
        for entry in stmt.query_map(params![generation, remaining as u32], Entry::row)? {
            let entry = entry?;
            nearby.insert(entry.key.clone(), entry);
        }
    }
    Ok(())
}

struct ReadSegment {
    root: PathBuf,
    modified: Option<std::time::SystemTime>,
    file: File,
    read_once: bool,
    contents: Option<Vec<u8>>,
}

impl ReadSegment {
    fn read(&mut self, entry: &Entry, epoch: u64) -> io::Result<Vec<u8>> {
        if let Some(modified) = self.modified
            && let Some(bytes) = verified_bytes::get(&self.root, entry, modified)
        {
            return Ok(bytes.to_vec());
        }
        // A second lookup in the same small immutable segment can serve the
        // rest of the burst from one contiguous read. Isolated requests and
        // larger segments read only their requested record.
        if self.read_once && self.contents.is_none() && entry.size <= 2 << 20 {
            self.file.rewind()?;
            let mut contents = vec![0; entry.size as usize];
            self.file.read_exact(&mut contents)?;
            self.contents = Some(contents);
        }
        self.read_once = true;
        let bytes = match &self.contents {
            Some(bytes) => entry.read_record(&mut io::Cursor::new(bytes)),
            None => entry.read_record(&mut self.file),
        }?;
        if let Some(modified) = self.modified {
            verified_bytes::retain(
                &self.root,
                &entry.key,
                &bytes,
                Some((&entry.generation, entry.pos, modified)),
                epoch,
            );
        }
        Ok(bytes)
    }
}
