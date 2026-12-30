//! Immutable cache segments. SQLite publishes offsets and the segment UUID in one transaction.
//! An opened segment is the reader's lease. Compaction never modifies its contents.
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[cfg(test)]
use std::fs::OpenOptions;

#[path = "pack_index.rs"]
mod index;

#[path = "pack_reader.rs"]
mod reader;
pub(super) use reader::PackReader;
#[path = "verified_bytes.rs"]
pub(super) mod verified_bytes;

const MAGIC: &[u8; 8] = b"KMPACK01";
const HEADER: u64 = 24;
const RECORD: usize = 45; // key digest, length, CRC32, MIME tag
const LIMIT: u64 = 256 << 20;
const FAN_IN: usize = 8;

fn sql(e: rusqlite::Error) -> io::Error {
    io::Error::other(e)
}
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid media cache record")
}

pub fn media_type(bytes: &[u8]) -> &'static str {
    match bytes {
        [0xff, 0xd8, 0xff, ..] => "image/jpeg",
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => "image/webp",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
#[path = "pack_tests.rs"]
mod tests;
#[derive(Debug, Clone)]
pub(crate) struct MediaCachePack {
    dir: PathBuf,
}

#[path = "pack_record.rs"]
mod records;
use records::{Entry, record};

fn uuid(id: &str) -> io::Result<Uuid> {
    Uuid::parse_str(id)
        .ok()
        .filter(|u| u.simple().to_string() == id)
        .ok_or_else(invalid)
}

const OLDEST: &str = "SELECT key,generation,bytes FROM entry ORDER BY used,key LIMIT 1";
const SELECT: &str =
    "SELECT key,generation,pos,bytes,used,size FROM entry JOIN segment ON id=generation";

struct Segment {
    id: String,
    file: File,
    size: u64,
    level: u32,
}

impl Segment {
    fn create(dir: &Path, level: u32) -> io::Result<Self> {
        let generation = Uuid::new_v4();
        let id = generation.simple().to_string();
        let mut file = File::create_new(dir.join(format!("{id}.pack")))?;
        file.write_all(MAGIC)?;
        file.write_all(generation.as_bytes())?;
        Ok(Self {
            id,
            file,
            size: HEADER,
            level,
        })
    }
    fn append(&mut self, db: &Connection, key: &str, bytes: &[u8], used: i64) -> io::Result<()> {
        let pos = self.size;
        self.size += RECORD as u64 + bytes.len() as u64;
        if self.size > LIMIT {
            return Err(invalid());
        }
        self.file.write_all(&record(key, bytes))?;
        self.file.write_all(bytes)?;
        db.prepare_cached(
            "INSERT INTO entry VALUES(?1,?2,?3,?4,?5) ON CONFLICT(key) DO UPDATE SET
             generation=excluded.generation,pos=excluded.pos,bytes=excluded.bytes,used=excluded.used",
        )
        .map_err(sql)?
        .execute(params![key, self.id, pos as u32, bytes.len() as u32, used])
        .map_err(sql)?;
        Ok(())
    }
    fn seal(self, db: &Connection) -> io::Result<()> {
        // Segments contain only reproducible bytes. A torn segment fails the UUID,
        // bounds and CRC checks on read and the caller regenerates the derivative.
        db.execute(
            "INSERT INTO segment VALUES(?1,?2,?3)",
            params![self.id, self.size as u32, self.level],
        )
        .map_err(sql)?;
        Ok(())
    }
}

impl MediaCachePack {
    pub(crate) fn new(dir: PathBuf) -> Self {
        Self { dir }
    }
    pub(super) fn remember_file(
        &self,
        key: &str,
        bytes: &[u8],
        epoch: u64,
    ) -> Option<std::sync::Weak<[u8]>> {
        verified_bytes::retain(&self.dir, key, bytes, None, epoch)
    }
    fn path(&self, id: &str) -> io::Result<PathBuf> {
        uuid(id)?;
        Ok(self.dir.join(format!("{id}.pack")))
    }
    pub(crate) fn get(&self, key: &str) -> Option<Vec<u8>> {
        // Hold the shared lock only until we have the file handle for this generation.
        let (entry, mut file) = {
            let lock = File::open(self.dir.join("writer.lock")).ok()?;
            lock.lock_shared().ok()?;
            let db = self.open_index_read_only().ok()?;
            let entry = db
                .query_row(&format!("{SELECT} WHERE key=?1"), [key], Entry::row)
                .ok()?;
            let file = File::open(self.path(&entry.generation).ok()?).ok()?;
            (entry, file)
        };
        entry.read(&mut file).ok()
    }
    pub(crate) fn put(
        &self,
        key: &str,
        bytes: &[u8],
        used: i64,
        cap: Option<u64>,
        reads: &std::collections::HashMap<String, i64>,
    ) -> io::Result<()> {
        if bytes.len() as u64 + HEADER + RECORD as u64 > LIMIT {
            return Ok(());
        }
        self.write(cap.is_none(), |db| {
            let previous: Option<String> = db
                .query_row("SELECT generation FROM entry WHERE key=?1", [key], |r| {
                    r.get(0)
                })
                .optional()
                .map_err(sql)?;
            let mut segment = Segment::create(&self.dir, 0)?;
            segment.append(db, key, bytes, used)?;
            segment.seal(db)?;
            if let Some(id) = previous {
                Self::schedule_compaction(db, &id)?;
            }
            if let Some(cap) = cap {
                Self::trim(db, cap, reads)?;
            }
            self.merge_levels(db)
        })
    }

    /// Imported grids already have authoritative originals. Publish a commit batch
    /// together, retaining valid entries produced by a concurrent renderer.
    pub(crate) fn put_missing(&self, grids: &[(String, &[u8])]) -> io::Result<()> {
        if grids.is_empty() {
            return Ok(());
        }
        self.write(true, |db| {
            let mut lookup = db.prepare(&format!("{SELECT} WHERE key=?1")).map_err(sql)?;
            let mut segment: Option<Segment> = None;
            let mut appended = std::collections::HashSet::new();
            for (key, bytes) in grids {
                let len = RECORD as u64 + bytes.len() as u64;
                if HEADER + len > LIMIT || !appended.insert(key) {
                    continue;
                }
                if let Some((previous, entry)) = lookup
                    .query_row([key], |row| {
                        Ok((row.get::<_, String>(1)?, Entry::row(row).ok()))
                    })
                    .optional()
                    .map_err(sql)?
                {
                    if entry.is_some_and(|entry| {
                        self.path(&entry.generation)
                            .and_then(File::open)
                            .and_then(|mut file| entry.read(&mut file))
                            .is_ok()
                    }) {
                        continue;
                    }
                    if uuid(&previous).is_ok() {
                        Self::schedule_compaction(db, &previous)?;
                    }
                }
                if segment.as_ref().is_some_and(|s| s.size + len > LIMIT) {
                    segment.take().expect("full segment").seal(db)?;
                }
                if segment.is_none() {
                    segment = Some(Segment::create(&self.dir, 0)?);
                }
                segment
                    .as_mut()
                    .expect("open segment")
                    .append(db, key, bytes, 0)?;
            }
            if let Some(segment) = segment {
                segment.seal(db)?;
                self.merge_levels(db)?;
            }
            Ok(())
        })
    }

    fn schedule_compaction(db: &Connection, id: &str) -> io::Result<()> {
        db.prepare_cached("INSERT OR IGNORE INTO compact VALUES(?1)")
            .map_err(sql)?
            .execute([id])
            .map_err(sql)?;
        Ok(())
    }

    fn trim(
        db: &Connection,
        cap: u64,
        reads: &std::collections::HashMap<String, i64>,
    ) -> io::Result<()> {
        let mut touch = db
            .prepare("UPDATE entry SET used=?1 WHERE key=?2 AND used<?1")
            .map_err(sql)?;
        for (key, time) in reads {
            touch.execute(params![time, key]).map_err(sql)?;
        }
        let signed: i64 = db
            .query_row("SELECT total FROM usage", [], |r| r.get(0))
            .map_err(sql)?;
        let mut total = u64::try_from(signed).map_err(|_| invalid())?;
        if total <= cap {
            return Ok(());
        }
        let mut oldest = db.prepare(OLDEST).map_err(sql)?;
        let mut delete = db.prepare("DELETE FROM entry WHERE key=?1").map_err(sql)?;
        while total > cap / 10 * 9 {
            let (key, id, len): (String, String, u32) = oldest
                .query_row([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map_err(sql)?;
            delete.execute([key]).map_err(sql)?;
            Self::schedule_compaction(db, &id)?;
            total = total.checked_sub(u64::from(len)).ok_or_else(invalid)?;
        }
        Ok(())
    }

    fn merge_levels(&self, db: &Connection) -> io::Result<()> {
        let mut stmt = db
            .prepare("SELECT id FROM segment WHERE level=?1 AND size<=?2 ORDER BY size LIMIT ?3")
            .map_err(sql)?;
        for level in 0..32 {
            let ids = stmt
                .query_map(
                    params![level, (LIMIT / FAN_IN as u64) as u32, FAN_IN as u32],
                    |r| r.get::<_, String>(0),
                )
                .map_err(sql)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(sql)?;
            if ids.len() < FAN_IN {
                break;
            }
            self.rewrite(db, &ids, level + 1)?;
        }
        Ok(())
    }
    fn rewrite(&self, db: &Connection, ids: &[String], level: u32) -> io::Result<()> {
        let mut fresh = None;
        for id in ids {
            let mut stmt = db
                .prepare(&format!("{SELECT} WHERE generation=?1 ORDER BY pos"))
                .map_err(sql)?;
            let entries = stmt
                .query_map([id], Entry::row)
                .map_err(sql)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(sql)?;
            let mut source = match File::open(self.path(id)?) {
                Ok(file) => Some(file),
                Err(e) if e.kind() == io::ErrorKind::NotFound => None,
                Err(e) => return Err(e),
            };
            for entry in entries {
                let bytes = source
                    .as_mut()
                    .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))
                    .and_then(|f| entry.read(f));
                match bytes {
                    Ok(bytes) => {
                        if fresh.is_none() {
                            fresh = Some(Segment::create(&self.dir, level)?);
                        }
                        if let Some(segment) = &mut fresh {
                            segment.append(db, &entry.key, &bytes, entry.used)?;
                        }
                    }
                    Err(e)
                        if matches!(
                            e.kind(),
                            io::ErrorKind::InvalidData
                                | io::ErrorKind::UnexpectedEof
                                | io::ErrorKind::NotFound
                        ) =>
                    {
                        db.execute("DELETE FROM entry WHERE key=?1", [entry.key])
                            .map_err(sql)?;
                    }
                    Err(e) => return Err(e),
                }
            }
            db.execute("DELETE FROM compact WHERE id=?1", [id])
                .map_err(sql)?;
            db.execute("DELETE FROM segment WHERE id=?1", [id])
                .map_err(sql)?;
            db.execute("INSERT OR IGNORE INTO retired VALUES(?1)", [id])
                .map_err(sql)?;
        }
        if let Some(segment) = fresh {
            segment.seal(db)?;
        }
        Ok(())
    }
    pub(crate) fn remove_prefix(&self, prefix: &str) -> io::Result<()> {
        self.remove_prefixes(&[prefix.to_owned()])
    }

    pub(super) fn remove_prefixes(&self, prefixes: &[String]) -> io::Result<()> {
        if prefixes.is_empty() {
            return Ok(());
        }
        if !self.dir.try_exists()? {
            verified_bytes::invalidate(&self.dir);
            return Ok(());
        }
        self.write(false, |db| {
            // ASCII key ranges use the primary key. The compact primary key coalesces
            // all hits on the same generation before post-commit maintenance.
            let mut schedule = db
                .prepare_cached(
                    "INSERT OR IGNORE INTO compact SELECT generation FROM json_each(?1) p
                 CROSS JOIN entry e WHERE e.key >= p.value AND e.key < p.value || char(127)",
                )
                .map_err(sql)?;
            let mut delete = db
                .prepare_cached(
                    "DELETE FROM entry WHERE key IN (SELECT e.key FROM json_each(?1) p
                 CROSS JOIN entry e WHERE e.key >= p.value AND e.key < p.value || char(127))",
                )
                .map_err(sql)?;
            for chunk in prefixes.chunks(256) {
                let batch = serde_json::to_string(chunk).map_err(io::Error::other)?;
                schedule.execute([&batch]).map_err(sql)?;
                delete.execute([&batch]).map_err(sql)?;
            }
            Ok(())
        })
    }
    // Called on opening a cache. Adopt unpublished crash tails for the next deletion retry.
    pub(crate) fn recover(&self) -> io::Result<()> {
        if !self.dir.exists() {
            return Ok(());
        }
        self.write(false, |db| {
            for entry in fs::read_dir(&self.dir)? {
                let path = entry?.path();
                if path.extension().is_some_and(|ext| ext == "pack")
                    && let Some(id) = path.file_stem().and_then(|s|s.to_str())
                    && uuid(id).is_ok() {
                    db.execute("INSERT OR IGNORE INTO retired SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM segment WHERE id=?1)",[id]).map_err(sql)?;
                }
            }
            Ok(())
        })
    }
    fn reap(&self, db: &Connection) -> io::Result<()> {
        let mut stmt = db
            .prepare("SELECT id FROM retired WHERE id NOT IN (SELECT id FROM segment)")
            .map_err(sql)?;
        let ids = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(sql)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(sql)?;
        for id in ids {
            match fs::remove_file(self.path(&id)?) {
                Ok(()) => (),
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                Err(_) => continue,
            }
            db.execute("DELETE FROM retired WHERE id=?1", [id])
                .map_err(sql)?;
        }
        Ok(())
    }
}
