//! Immutable cache segments. SQLite publishes offsets and the segment UUID in one transaction.
//! An opened segment is the reader's lease. Compaction never modifies its contents.
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};
use uuid::Uuid;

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
fn record(key: &str, bytes: &[u8]) -> [u8; RECORD] {
    let mut crc = flate2::Crc::new();
    crc.update(bytes);
    let mut header = [0; RECORD];
    header[..32].copy_from_slice(&Sha256::digest(key.as_bytes()));
    header[32..40].copy_from_slice(&(bytes.len() as u64).to_le_bytes());
    header[40..44].copy_from_slice(&crc.sum().to_le_bytes());
    header[44] = match media_type(bytes) {
        "image/jpeg" => 1,
        "image/png" => 2,
        "image/gif" => 3,
        "image/webp" => 4,
        _ => 0,
    };
    header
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
            pos: row.get(2)?,
            bytes: row.get(3)?,
            used: row.get(4)?,
            size: row.get(5)?,
        })
    }
    fn read(&self, mut file: File) -> io::Result<Vec<u8>> {
        let mut head = [0; HEADER as usize];
        file.read_exact(&mut head)?;
        let end = self
            .pos
            .checked_add(RECORD as u64)
            .and_then(|n| n.checked_add(self.bytes));
        if &head[..8] != MAGIC
            || head[8..] != *uuid(&self.generation)?.as_bytes()
            || self.pos < HEADER
            || end.is_none_or(|end| end > self.size)
            || self.size > LIMIT
            || file.metadata()?.len() != self.size
        {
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
        if header != record(&self.key, &bytes) {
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
            "INSERT OR REPLACE INTO entry VALUES(?1,?2,?3,?4,?5)",
            params![key, self.id, pos, bytes.len(), used],
        )
        .map_err(sql)?;
        Ok(())
    }
    fn seal(self, db: &Connection) -> io::Result<()> {
        self.file.sync_all()?;
        db.execute(
            "INSERT INTO segment VALUES(?1,?2,?3)",
            params![self.id, self.size, self.level],
        )
        .map_err(sql)?;
        Ok(())
    }
}

impl MediaCachePack {
    pub(crate) fn new(dir: PathBuf) -> Self {
        Self { dir }
    }
    fn path(&self, id: &str) -> io::Result<PathBuf> {
        uuid(id)?;
        Ok(self.dir.join(format!("{id}.pack")))
    }
    fn write<T>(&self, action: impl FnOnce(&Connection) -> io::Result<T>) -> io::Result<T> {
        fs::create_dir_all(&self.dir)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(self.dir.join("writer.lock"))?;
        lock.lock()?;
        let index = self.dir.join("index.sqlite");
        let open = || -> rusqlite::Result<Connection> {
            let db = Connection::open(&index)?;
            db.execute_batch(SCHEMA)?;
            Ok(db)
        };
        let mut db = match open() {
            Err(e)
                if matches!(
                    e.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)
                ) =>
            {
                fs::remove_file(&index)?;
                open().map_err(sql)?
            }
            result => result.map_err(sql)?,
        };
        let tx = db.transaction().map_err(sql)?;
        let result = action(&tx)?;
        tx.commit().map_err(sql)?;
        self.reap(&db)?;
        Ok(result)
    }
    pub(crate) fn get(&self, key: &str) -> Option<Vec<u8>> {
        // Hold the shared lock only until we have the file handle for this generation.
        let (entry, file) = {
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
        entry.read(file).ok()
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
        self.write(|db| {
            let previous: Option<String> = db.query_row("SELECT generation FROM entry WHERE key=?1",[key],|r|r.get(0)).optional().map_err(sql)?;
            let mut segment = Segment::create(&self.dir, 0)?;
            segment.append(db, key, bytes, used)?;
            segment.seal(db)?;
            if let Some(previous) = previous { self.rewrite(db, &[previous], 0)?; }
            if let Some(cap) = cap {
                let total: u64 = db.query_row("SELECT coalesce(sum(bytes),0) FROM entry",[],|r|r.get(0)).map_err(sql)?;
                for (key, used) in reads {
                        db.execute("UPDATE entry SET used=max(used,?1) WHERE key=?2",params![used,key]).map_err(sql)?;
                    }
                if total > cap {
                    let mut query = db.prepare("SELECT key,generation,bytes FROM entry ORDER BY used,key").map_err(sql)?;
                    let mut rows = query.query([]).map_err(sql)?;
                    let mut remaining = total;
                    let mut removed = Vec::new();
                    let mut touched = std::collections::BTreeSet::new();
                    while remaining > cap / 10 * 9 {
                        let row = rows.next().map_err(sql)?.ok_or_else(invalid)?;
                        removed.push(row.get::<_,String>(0).map_err(sql)?);
                        touched.insert(row.get::<_,String>(1).map_err(sql)?);
                        remaining -= row.get::<_,u64>(2).map_err(sql)?;
                    }
                    drop(rows);
                    for key in removed { db.execute("DELETE FROM entry WHERE key=?1",[key]).map_err(sql)?; }
                    for id in touched { self.rewrite(db, &[id], 0)?; }
                }
            }
            // An eight-way merge writes each live record once per level.
            for level in 0..32 {
                let mut stmt = db.prepare("SELECT id,size FROM segment WHERE level=?1 AND size<=?2 ORDER BY size LIMIT ?3").map_err(sql)?;
                let groups = stmt.query_map(params![level,LIMIT / FAN_IN as u64,FAN_IN], |r|r.get::<_,String>(0)).map_err(sql)?.collect::<Result<Vec<_>,_>>().map_err(sql)?;
                if groups.len() < FAN_IN { break; }
                self.rewrite(db, &groups, level+1)?;
            }
            Ok(())
        })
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
            for entry in entries {
                let bytes = File::open(self.path(id)?).and_then(|file| entry.read(file));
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
            return Ok(());
        }
        self.write(|db| {
            let mut stmt = db
                .prepare("SELECT DISTINCT generation FROM entry WHERE substr(key,1,length(?1))=?1")
                .map_err(sql)?;
            let ids = stmt
                .query_map([prefix], |r| r.get::<_, String>(0))
                .map_err(sql)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(sql)?;
            db.execute(
                "DELETE FROM entry WHERE substr(key,1,length(?1))=?1",
                [prefix],
            )
            .map_err(sql)?;
            for id in ids {
                self.rewrite(db, &[id], 0)?;
            }
            Ok(())
        })
    }
    // Called on opening a cache. Adopt unpublished crash tails for the next deletion retry.
    pub(crate) fn recover(&self) -> io::Result<()> {
        if !self.dir.exists() {
            return Ok(());
        }
        self.write(|db| {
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
        let mut stmt = db.prepare("SELECT id FROM retired").map_err(sql)?;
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
