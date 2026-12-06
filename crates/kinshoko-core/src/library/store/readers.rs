//! 只读连接池。读不经过写线程，WAL 下与写入并发。
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};

use rusqlite::Connection;

use super::{Error, reader};

/// 只读连接池。读不经过写线程，WAL 下与写入并发。
pub(in crate::library) struct Readers {
    pool: Vec<Mutex<Connection>>,
    /// A pool of one opens a second connection only when work first runs beside it.
    spare: OnceLock<Option<Mutex<Connection>>>,
    path: PathBuf,
    current: bool,
    pub(in crate::library) thumbnails: crate::library::media_cache_pack::PackReader,
    pub(in crate::library) materialized: Mutex<crate::library::thumbnail::Materialized>,
    pub(in crate::library) ratings: Mutex<Option<crate::library::filter::CachedRatings>>,
    pub(in crate::library) vocabulary: Mutex<crate::library::tags::VocabularyCache>,
}

impl Readers {
    /// SQLite data_version values can only be compared on the same connection.
    pub(in crate::library) fn first(&self) -> MutexGuard<'_, Connection> {
        self.pool[0].lock().unwrap_or_else(|e| e.into_inner())
    }
    pub(in crate::library) fn open(path: &Path, size: usize) -> Result<Readers, Error> {
        Self::pool(path, size, false)
    }

    // The writer just installed the projections. Let SQLite load each reader's
    // schema on its first query without probing all four copies at startup.
    pub(in crate::library) fn current(path: &Path, size: usize) -> Result<Readers, Error> {
        Self::pool(path, size, true)
    }

    fn pool(path: &Path, size: usize, current: bool) -> Result<Readers, Error> {
        let pool = (0..size.max(1))
            .map(|_| reader(path, current).map(Mutex::new))
            .collect::<Result<_, Error>>()?;
        Ok(Readers {
            pool,
            spare: OnceLock::new(),
            path: path.to_path_buf(),
            current,
            thumbnails: Default::default(),
            materialized: Mutex::default(),
            vocabulary: Mutex::default(),
            ratings: Mutex::default(),
        })
    }

    pub(in crate::library) fn get(&self) -> MutexGuard<'_, Connection> {
        for slot in &self.pool {
            if let Ok(conn) = slot.try_lock() {
                return conn;
            }
        }
        self.pool[0].lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A connection other than [`Self::first`], for a read that runs beside one on it; it
    /// never waits for the first connection. A pool of one opens its second connection here,
    /// on first use. `None` when that connection cannot be opened.
    pub(in crate::library) fn beside(&self) -> Option<MutexGuard<'_, Connection>> {
        if let Some((last, others)) = self.pool[1..].split_last() {
            for slot in others {
                if let Ok(conn) = slot.try_lock() {
                    return Some(conn);
                }
            }
            return Some(last.lock().unwrap_or_else(|e| e.into_inner()));
        }
        let spare = self
            .spare
            .get_or_init(|| reader(&self.path, self.current).ok().map(Mutex::new));
        Some(spare.as_ref()?.lock().unwrap_or_else(|e| e.into_inner()))
    }
}
