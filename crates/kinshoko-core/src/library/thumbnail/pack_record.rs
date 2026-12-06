use super::*;

pub(super) struct Entry {
    pub(super) key: String,
    pub(super) generation: String,
    pub(super) pos: u64,
    pub(super) bytes: u64,
    pub(super) used: i64,
    pub(super) size: u64,
}

impl Entry {
    pub(super) fn row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            key: row.get(0)?,
            generation: row.get(1)?,
            pos: u64::from(row.get::<_, u32>(2)?),
            bytes: u64::from(row.get::<_, u32>(3)?),
            used: row.get(4)?,
            size: u64::from(row.get::<_, u32>(5)?),
        })
    }
    pub(super) fn read(&self, file: &mut File) -> io::Result<Vec<u8>> {
        self.validate_segment(file)?;
        self.read_record(file)
    }

    pub(super) fn validate_segment(&self, file: &mut File) -> io::Result<fs::Metadata> {
        let mut head = [0; HEADER as usize];
        file.rewind()?;
        file.read_exact(&mut head)?;
        let metadata = file.metadata()?;
        if &head[..8] != MAGIC
            || head[8..] != *uuid(&self.generation)?.as_bytes()
            || self.size > LIMIT
            || metadata.len() != self.size
        {
            return Err(invalid());
        }
        Ok(metadata)
    }

    pub(super) fn read_record(&self, file: &mut (impl Read + Seek)) -> io::Result<Vec<u8>> {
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

pub(super) fn record(key: &str, bytes: &[u8]) -> [u8; RECORD] {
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
