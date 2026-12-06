//! Immutable cache segments. SQLite publishes offsets and the segment UUID in one transaction.
//! An opened segment is the reader's lease. Compaction never modifies its contents.
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};
use uuid::Uuid;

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
const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS segment(id TEXT PRIMARY KEY, size INTEGER NOT NULL, level INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS segment_level ON segment(level);
    CREATE TABLE IF NOT EXISTS entry(key TEXT PRIMARY KEY, generation TEXT NOT NULL, pos INTEGER NOT NULL, bytes INTEGER NOT NULL, used INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS entry_generation ON entry(generation);
    CREATE INDEX IF NOT EXISTS entry_use ON entry(used);
    CREATE TABLE IF NOT EXISTS retired(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS compact(id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS usage(total INTEGER NOT NULL);
    INSERT INTO usage SELECT (SELECT coalesce(sum(bytes),0) FROM entry) WHERE NOT EXISTS (SELECT 1 FROM usage);
    CREATE TRIGGER IF NOT EXISTS entry_added AFTER INSERT ON entry BEGIN
        UPDATE usage SET total=total+NEW.bytes; END;
    CREATE TRIGGER IF NOT EXISTS entry_removed AFTER DELETE ON entry BEGIN
        UPDATE usage SET total=total-OLD.bytes; END;
    CREATE TRIGGER IF NOT EXISTS entry_changed AFTER UPDATE OF bytes ON entry BEGIN
        UPDATE usage SET total=total+NEW.bytes-OLD.bytes; END;
";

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
fn record(key: &str, bytes: &[u8]) -> [u8; RECORD] {
    let mut header = [0; RECORD];
    header[..32].copy_from_slice(&Sha256::digest(key.as_bytes()));
    header[32..40].copy_from_slice(&(bytes.len() as u64).to_le_bytes());
    header[40..44].copy_from_slice(&checksum(bytes).to_le_bytes());
    header[44] = mime_tag(bytes);
    header
}

fn checksum(bytes: &[u8]) -> u32 {
    let mut crc = flate2::Crc::new();
    crc.update(bytes);
    crc.sum()
}

fn mime_tag(bytes: &[u8]) -> u8 {
    match media_type(bytes) {
        "image/jpeg" => 1,
        "image/png" => 2,
        "image/gif" => 3,
        "image/webp" => 4,
        _ => 0,
    }
}

#[derive(Debug, Clone)]
pub(crate) struct MediaCachePack {
    dir: PathBuf,
}

struct Entry {
    key: String,
    generation: String,
    pos: u64,
    bytes: u64,
    used: i64,
    size: u64,
}

impl Entry {
    fn row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            key: row.get(0)?,
            generation: row.get(1)?,
            pos: u64::from(row.get::<_, u32>(2)?),
            bytes: u64::from(row.get::<_, u32>(3)?),
            used: row.get(4)?,
            size: u64::from(row.get::<_, u32>(5)?),
        })
    }
    fn read(&self, file: &mut File) -> io::Result<Vec<u8>> {
        self.validate_segment(file)?;
        self.read_record(file)
    }

    fn validate_segment(&self, file: &mut File) -> io::Result<()> {
        let mut head = [0; HEADER as usize];
        file.rewind()?;
        file.read_exact(&mut head)?;
        if &head[..8] != MAGIC
            || head[8..] != *uuid(&self.generation)?.as_bytes()
            || self.size > LIMIT
            || file.metadata()?.len() != self.size
        {
            return Err(invalid());
        }
        Ok(())
    }

    fn read_record(&self, file: &mut (impl Read + Seek)) -> io::Result<Vec<u8>> {
        let end = self
            .pos
            .checked_add(RECORD as u64)
            .and_then(|n| n.checked_add(self.bytes));
        if self.pos < HEADER || end.is_none_or(|end| end > self.size) {
            return Err(invalid());
        }
        file.seek(SeekFrom::Start(self.pos))?;
        let mut header = [0; RECORD];
        file.read_exact(&mut header)?;
        if header[..32] != Sha256::digest(self.key.as_bytes())[..]
            || header[32..40] != self.bytes.to_le_bytes()
        {
            return Err(invalid());
        }
        let mut bytes = vec![0; self.bytes as usize];
        file.read_exact(&mut bytes)?;
        if header[40..44] != checksum(&bytes).to_le_bytes() || header[44] != mime_tag(&bytes) {
            return Err(invalid());
        }
        Ok(bytes)
    }
}
fn uuid(id: &str) -> io::Result<Uuid> {
    Uuid::parse_str(id)
        .ok()
        .filter(|u| u.simple().to_string() == id)
        .ok_or_else(invalid)
}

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
        db.execute(
            "INSERT INTO entry VALUES(?1,?2,?3,?4,?5) ON CONFLICT(key) DO UPDATE SET
             generation=excluded.generation,pos=excluded.pos,bytes=excluded.bytes,used=excluded.used",
            params![key, self.id, pos as u32, bytes.len() as u32, used],
        )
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
    fn write<T>(
        &self,
        cache_insert: bool,
        action: impl Fn(&Connection) -> io::Result<T>,
    ) -> io::Result<T> {
        fs::create_dir_all(&self.dir)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(self.dir.join("writer.lock"))?;
        lock.lock()?;
        verified_bytes::invalidate(&self.dir);
        let index = self.dir.join("index.sqlite");
        let mutate = || {
            let mut db = Connection::open(&index).map_err(sql)?;
            db.pragma_update(None, "journal_mode", "WAL").map_err(sql)?;
            if cache_insert {
                db.pragma_update(None, "synchronous", "NORMAL")
                    .map_err(sql)?;
            }
            // SQLite still checkpoints at its normal WAL size threshold. Closing a
            // short-lived writer between thumbnails need not flush the whole index.
            db.set_db_config(
                rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,
                true,
            )
            .map_err(sql)?;
            // Install the complete schema atomically, including on an older index.
            let tx = db.transaction().map_err(sql)?;
            tx.execute_batch(SCHEMA).map_err(sql)?;
            tx.commit().map_err(sql)?;
            self.commit(&mut db, &action)
        };
        match mutate() {
            Err(e)
                if e.get_ref()
                    .and_then(|e| e.downcast_ref::<rusqlite::Error>())
                    .is_some_and(|e| {
                        matches!(
                            e.sqlite_error_code(),
                            Some(
                                rusqlite::ErrorCode::DatabaseCorrupt
                                    | rusqlite::ErrorCode::NotADatabase
                            )
                        )
                    }) =>
            {
                // No other index handle survives the exclusive cache lock. A new index
                // publishes no entries; recovery can reap all previously staged segments.
                fs::remove_file(&index)?;
                for name in ["index.sqlite-wal", "index.sqlite-shm"] {
                    match fs::remove_file(self.dir.join(name)) {
                        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                        result => result?,
                    }
                }
                mutate()
            }
            result => result,
        }
    }
    fn commit<T>(
        &self,
        db: &mut Connection,
        action: &impl Fn(&Connection) -> io::Result<T>,
    ) -> io::Result<T> {
        let tx = db.transaction().map_err(sql)?;
        let result = action(&tx)?;
        tx.commit().map_err(sql)?;
        // Logical removal is already committed. A sharing violation can only delay
        // physical compaction, and the work survives a process restart.
        let mut maintenance = db.transaction().map_err(sql)?;
        let pending = {
            let mut stmt = maintenance.prepare("SELECT id FROM compact").map_err(sql)?;
            stmt.query_map([], |r| r.get::<_, String>(0))
                .map_err(sql)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(sql)?
        };
        for id in pending {
            let savepoint = maintenance.savepoint().map_err(sql)?;
            match self.rewrite(&savepoint, std::slice::from_ref(&id), 0) {
                Ok(()) => savepoint.commit().map_err(sql)?,
                Err(e)
                    if e.kind() == io::ErrorKind::PermissionDenied
                        || e.raw_os_error() == Some(32) =>
                {
                    // The savepoint rolls back when dropped. Retry the queued ID on the next write.
                }
                Err(e) => return Err(e),
            }
        }
        maintenance.commit().map_err(sql)?;
        let retired = db.transaction().map_err(sql)?;
        self.reap(&retired)?;
        retired.commit().map_err(sql)?;
        Ok(result)
    }
    pub(crate) fn get(&self, key: &str) -> Option<Vec<u8>> {
        // Hold the shared lock only until we have the file handle for this generation.
        let (entry, mut file) = {
            let lock = File::open(self.dir.join("writer.lock")).ok()?;
            lock.lock_shared().ok()?;
            let db = Connection::open_with_flags(
                self.dir.join("index.sqlite"),
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
            )
            .ok()?;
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
        db.execute("INSERT OR IGNORE INTO compact VALUES(?1)", [id])
            .map_err(sql)?;
        Ok(())
    }

    fn trim(
        db: &Connection,
        cap: u64,
        reads: &std::collections::HashMap<String, i64>,
    ) -> io::Result<()> {
        let mut touch = db
            .prepare("UPDATE entry SET used=max(used,?1) WHERE key=?2")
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
        let mut oldest = db
            .prepare("SELECT key,generation,bytes FROM entry ORDER BY used,key LIMIT 1")
            .map_err(sql)?;
        while total > cap / 10 * 9 {
            let (key, id, len): (String, String, u32) = oldest
                .query_row([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map_err(sql)?;
            db.execute("DELETE FROM entry WHERE key=?1", [key])
                .map_err(sql)?;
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
        if !self.dir.exists() {
            verified_bytes::invalidate(&self.dir);
            return Ok(());
        }
        self.write(false, |db| {
            // All keys are ASCII. This prefix range uses the entry primary key.
            db.execute("INSERT OR IGNORE INTO compact SELECT generation FROM entry WHERE key>=?1 AND key < ?1 || char(127)",[prefix]).map_err(sql)?;
            db.execute("DELETE FROM entry WHERE key>=?1 AND key < ?1 || char(127)",[prefix]).map_err(sql)?;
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
