//! 远端图片的磁盘缓存（#461）：应用内浏览看过的缩略图与原图存在这里，超过上限时先删最久没用的。
//! 缓存里的图不在资料库里，删掉随时可以重新下载。

use crate::library::media_cache_pack::MediaCachePack;
pub use crate::library::media_cache_pack::media_type as mime;
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use std::{collections::HashMap, fs, io, path::PathBuf, sync::Mutex};

pub const IMAGE_CACHE_BYTES: u64 = 1024 * 1024 * 1024;

#[derive(Debug)]
pub struct ImageCache {
    dir: PathBuf,
    pack: MediaCachePack,
    cap: u64,
    state: Mutex<State>,
}

#[derive(Debug, Default)]
struct State {
    epoch: u64,
    reads: HashMap<String, i64>,
}

fn timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
        .min(i64::MAX as u128) as i64
}

impl ImageCache {
    pub fn new(dir: impl Into<PathBuf>, cap: u64) -> Self {
        let dir = dir.into();
        Self {
            pack: MediaCachePack::new(dir.join("pack-v1")),
            dir,
            cap,
            state: Mutex::default(),
        }
    }
    pub(super) fn recover(&self) -> io::Result<()> {
        self.pack.recover()?;
        self.remove_loose()
    }
    fn remove_loose(&self) -> io::Result<()> {
        if !self.dir.exists() {
            return Ok(());
        }
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if (name.len() == 64 && name.bytes().all(|b| b.is_ascii_hexdigit())
                || name
                    .strip_suffix(".part")
                    .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok()))
                && entry.file_type()?.is_file()
                && let Err(e) = fs::remove_file(entry.path())
                && e.kind() != io::ErrorKind::NotFound
            {
                return Err(e);
            }
        }
        Ok(())
    }
    pub fn get(&self, key: &str) -> Option<Vec<u8>> {
        let generation = self.epoch();
        if self.dir.join("purge.pending").try_exists().ok()? {
            return None;
        }
        let key = format!("{:x}", Sha256::digest(key.as_bytes()));
        let bytes = self.pack.get(&key)?;
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.epoch != generation {
            return None;
        }
        state.reads.insert(key, timestamp());
        Some(bytes)
    }
    pub fn put(&self, key: &str, bytes: &[u8]) -> io::Result<()> {
        self.put_at(self.epoch(), key, bytes)
    }
    pub(super) fn epoch(&self) -> u64 {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).epoch
    }
    pub(super) fn put_at(&self, epoch: u64, key: &str, bytes: &[u8]) -> io::Result<()> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.epoch != epoch
            || bytes.len() as u64 > self.cap
            || self.dir.join("purge.pending").try_exists()?
        {
            return Ok(());
        }
        let key = format!("{:x}", Sha256::digest(key.as_bytes()));
        self.pack
            .put(&key, bytes, timestamp(), Some(self.cap), &state.reads)?;
        state.reads.clear();
        Ok(())
    }
    pub(super) fn prepare_purge(&self) -> io::Result<()> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        fs::create_dir_all(&self.dir)?;
        fs::File::create(self.dir.join("purge.pending"))?.sync_all()?;
        state.epoch += 1;
        Ok(())
    }
    pub(super) fn finish_purge(&self) -> io::Result<()> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let marker = self.dir.join("purge.pending");
        if marker.try_exists()? {
            self.pack.remove_prefix("")?;
            self.pack.recover()?;
            self.remove_loose()?;
            fs::remove_file(marker)?;
            state.reads.clear();
            state.epoch += 1;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn stores_and_reads_back_by_key() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ImageCache::new(dir.path().join("cache"), 1024);
        assert_eq!(cache.get("a"), None);
        cache.put("a", b"one").unwrap();
        assert_eq!(cache.get("a").as_deref(), Some(&b"one"[..]));
        cache.put("a", b"two").unwrap();
        assert_eq!(cache.get("a").as_deref(), Some(&b"two"[..]));
        // 太大的图不存。
        cache.put("big", &[0; 2048]).unwrap();
        assert_eq!(cache.get("big"), None);
    }

    #[test]
    fn reopening_a_populated_cache_reads_many_keys_from_fewer_files() {
        fn count_files(dir: &Path) -> usize {
            fs::read_dir(dir)
                .unwrap()
                .map(|entry| {
                    let path = entry.unwrap().path();
                    if path.is_dir() { count_files(&path) } else { 1 }
                })
                .sum()
        }

        let dir = tempfile::tempdir().unwrap();
        let payload = |i: u8| vec![0xff, 0xd8, 0xff, i];
        {
            let cache = ImageCache::new(dir.path(), 4096);
            for i in 0..64 {
                cache.put(&i.to_string(), &payload(i)).unwrap();
            }
        }
        assert!(count_files(dir.path()) < 32);
        let reopened = ImageCache::new(dir.path(), 4096);
        for i in 0..64 {
            assert_eq!(reopened.get(&i.to_string()), Some(payload(i)));
        }
    }

    #[test]
    fn over_the_cap_the_least_recently_used_go_first() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ImageCache::new(dir.path(), 300);
        for key in ["a", "b", "c"] {
            cache.put(key, &[0; 100]).unwrap();
        }
        let index = dir.path().join("pack-v1/index.sqlite");
        let modified = || fs::metadata(&index).unwrap().modified().unwrap();
        let before = modified();
        assert!(cache.get("a").is_some());
        assert_eq!(modified(), before);
        cache.put("d", &[0; 100]).unwrap();
        assert!(cache.get("a").is_some());
        assert!(cache.get("b").is_none());
        assert!(cache.get("c").is_none());
        assert!(cache.get("d").is_some());
    }

    #[test]
    fn logout_rejects_delayed_publication_and_recovers_an_interrupted_purge() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ImageCache::new(dir.path(), 1024);
        let late = cache.epoch();
        cache.put("old", b"old").unwrap();
        cache.prepare_purge().unwrap();
        assert_eq!(cache.get("old"), None);
        cache.finish_purge().unwrap();
        cache.put_at(late, "late", b"late").unwrap();
        assert_eq!(cache.get("late"), None);
        cache.put("new", b"new").unwrap();
        cache.prepare_purge().unwrap();
        drop(cache);
        let reopened = ImageCache::new(dir.path(), 1024);
        reopened.finish_purge().unwrap();
        assert_eq!(reopened.get("new"), None);
    }

    #[test]
    fn storing_the_same_image_again_is_counted_once() {
        let dir = tempfile::tempdir().unwrap();
        let cache = ImageCache::new(dir.path(), 100);
        // 实际 95 字节，没到上限；同一张图重复存时若重复记账，会以为超了上限而删图。
        for key in ["a", "b", "c", "d", "e", "f", "g", "h"] {
            cache.put(key, &[0; 10]).unwrap();
        }
        cache.put("i", &[0; 15]).unwrap();
        cache.put("a", &[0; 10]).unwrap();
        cache.put("a", &[0; 10]).unwrap();
        for key in ["a", "b", "c", "d", "e", "f", "g", "h", "i"] {
            assert!(cache.get(key).is_some(), "{key} 不该被删");
        }
    }

    #[test]
    fn formats_are_sniffed() {
        assert_eq!(mime(&[0xFF, 0xD8, 0xFF, 0xE0]), "image/jpeg");
        assert_eq!(mime(b"\x89PNG\r\n"), "image/png");
        assert_eq!(mime(b"RIFF\0\0\0\0WEBPVP8"), "image/webp");
        assert_eq!(mime(b"<html>"), "application/octet-stream");
    }
}
