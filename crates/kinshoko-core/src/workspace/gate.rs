//! 缩略图请求的放行（#313）：不拿登记表、标签目录与工作区这三把全局锁，也不重开资料库。
//!
//! 工作区每次取快照都把它发布到这里；每个登记的资料库保留一个长期打开的只读句柄，快照与放行
//! 共用。放行只回答“这张图现在能不能给”：发布的快照仍对应当前的登记表、安全模式范围，且每个
//! 资料库的修订号与快照取到的相同，才按快照里的身份与封印判断；任何一项对不上都交还调用方走
//! 慢路（拿锁、重取快照，快照随之重新发布）。被封印的图绝不能从这里给出。
//!
//! 这些句柄多处共用，始终是不按安全模式过滤的视角（与快照取清单时一样），谁也不改它的开关：
//! 封印由快照按全部来源判断，比单个库自己的判断更严。
use super::*;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub struct ImageGate {
    published: Mutex<Option<Published>>,
    readers: Mutex<BTreeMap<String, Held>>,
    /// 快照不能代表现在时，只让一个请求拿全局锁重取，其余请求等它发布后再按快照放行。
    refresh: Mutex<()>,
}

struct Published {
    snapshot: Arc<Snapshot>,
    /// Registry membership at publication, rechecked against the durable registration file.
    registry: crate::device::RegistrationVersion,
}

/// 一个登记的资料库长期打开的只读句柄，和打开时数据库文件的标识。
struct Held {
    root: PathBuf,
    stamp: Option<FileStamp>,
    library: Arc<crate::library::Library>,
}

type ReaderAtRevision = (Arc<crate::Library>, (i64, i64));

pub(crate) struct AuthorizedImage {
    pub(crate) library: Arc<crate::Library>,
    pub(crate) sha256: String,
}

impl Workspace {
    pub(crate) fn image_reader_with_identity(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        image_id: &str,
        safe: bool,
    ) -> Result<AuthorizedImage, CatalogError> {
        let library = self.image_reader(device, catalog, library_id, image_id, safe)?;
        // image_reader just confirmed and published this snapshot under the workspace lock.
        let sha256 = self
            .cache
            .as_ref()
            .and_then(|snapshot| snapshot.identity(library_id, image_id))
            .ok_or(Error::UnknownImage)?
            .clone();
        Ok(AuthorizedImage { library, sha256 })
    }
}

/// 数据库文件的标识：文件被换掉（恢复备份、整个文件夹换成另一个库）就不同，句柄要重开。
/// Windows 上 SQLite 打开的文件不允许删除或改名，握着句柄时换不掉，创建时间足以区分重开前后；
/// 其他系统按设备号与 inode。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FileStamp(u64, u64);

fn stamp(root: &std::path::Path) -> Option<FileStamp> {
    let meta = std::fs::metadata(root.join(crate::library::DB_FILE)).ok()?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Some(FileStamp(meta.creation_time(), 0))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(FileStamp(meta.dev(), meta.ino()))
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = meta;
        None
    }
}

impl ImageGate {
    /// 放掉所有句柄与发布的快照：切换、登记变化、设置整份替换时，释放数据库文件。
    pub fn clear(&self) {
        *lock(&self.published) = None;
        lock(&self.readers).clear();
    }

    /// 走加锁路径重取快照前持有，见 `refresh` 字段。不在会话的取锁顺序里：持有期间按顺序取的
    /// 会话锁照常取，但不能反过来在会话锁里等它。
    pub(crate) fn refresh(&self) -> std::sync::MutexGuard<'_, ()> {
        lock(&self.refresh)
    }

    /// Swap in `snapshot` unless the published one was committed after it: a slow publisher
    /// never replaces a newer generation (#147 S7-a). Readers only clone the `Arc` under this
    /// lock. Every outward action still rechecks through `VisibilityPermit`.
    pub(super) fn publish(
        &self,
        snapshot: Arc<Snapshot>,
        registry: crate::device::RegistrationVersion,
    ) {
        let mut published = lock(&self.published);
        if published
            .as_ref()
            .is_some_and(|p| p.snapshot.generation.supersedes(&snapshot.generation))
        {
            return;
        }
        *published = Some(Published { snapshot, registry });
    }

    /// 这条登记的长期只读句柄；没有、位置变了或数据库文件换了时重新打开（身份核对同
    /// [`DeviceLibraries::read_registered`]）。打开不在表的锁里做。
    pub(super) fn reader(
        &self,
        registration: &crate::RegisteredLibrary,
        scope: crate::library::SafeModeScope,
    ) -> Result<Arc<crate::library::Library>, crate::DeviceLibraryError> {
        let now = stamp(&registration.root);
        {
            let mut readers = lock(&self.readers);
            if let Some(held) = readers.get(&registration.id)
                && held.root == registration.root
                && now.is_some()
                && held.stamp == now
            {
                held.library.init_safe_mode_scope(scope);
                return Ok(held.library.clone());
            }
            // 打开失败时不能再按 id 删除并发请求刚换上的句柄。
            readers.remove(&registration.id);
        }
        let library = DeviceLibraries::read_registered(registration)?;
        library.init_safe_mode_scope(scope);
        library.set_safe_mode(false);
        lock(&self.readers).insert(
            registration.id.clone(),
            Held {
                root: registration.root.clone(),
                stamp: now,
                library: library.clone(),
            },
        );
        Ok(library)
    }

    // 同一块盘接回后文件标识可能不变，但原连接已经失效。
    fn evict_if_disconnected(
        &self,
        id: &str,
        library: &Arc<crate::Library>,
        error: &Error,
    ) -> bool {
        use rusqlite::ErrorCode::{CannotOpen, SystemIoFailure};
        if !matches!(error, Error::Db(e) if matches!(e.sqlite_error_code(), Some(SystemIoFailure | CannotOpen)))
        {
            return false;
        }
        let mut readers = lock(&self.readers);
        if readers
            .get(id)
            .is_some_and(|held| Arc::ptr_eq(&held.library, library))
        {
            readers.remove(id);
        }
        true
    }

    fn reader_at_revision(
        &self,
        registration: &crate::RegisteredLibrary,
        scope: crate::library::SafeModeScope,
        mut revision: impl FnMut(&crate::Library) -> Result<(i64, i64), Error>,
    ) -> Result<ReaderAtRevision, crate::DeviceLibraryError> {
        let mut retried = false;
        loop {
            let library = self.reader(registration, scope)?;
            match revision(&library) {
                Ok(revisions) => return Ok((library, revisions)),
                Err(error) => {
                    if !self.evict_if_disconnected(&registration.id, &library, &error) || retried {
                        return Err(crate::DeviceLibraryError::Library(error));
                    }
                    retried = true;
                }
            }
        }
    }

    /// [`Self::reader`] of each registration with its provider revisions, in order. Libraries
    /// this gate does not hold yet open side by side, each on its own thread.
    pub(super) fn readers(
        &self,
        registrations: &[crate::RegisteredLibrary],
        scope: crate::library::SafeModeScope,
    ) -> Vec<Result<ReaderAtRevision, crate::DeviceLibraryError>> {
        let open = &|registration: &crate::RegisteredLibrary| {
            self.reader_at_revision(registration, scope, crate::Library::provider_revision)
        };
        let missing = {
            let held = lock(&self.readers);
            registrations
                .iter()
                .filter(|r| !held.contains_key(&r.id))
                .take(2)
                .count()
        };
        let Some((first, rest)) = registrations.split_first().filter(|_| missing > 1) else {
            return registrations.iter().map(open).collect();
        };
        std::thread::scope(|threads| {
            let peers: Vec<_> = rest
                .iter()
                .map(|r| std::thread::Builder::new().spawn_scoped(threads, move || open(r)))
                .collect();
            let mut opened = vec![open(first)];
            for (peer, registration) in peers.into_iter().zip(rest) {
                opened.push(match peer {
                    Ok(thread) => thread
                        .join()
                        .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
                    Err(_) => open(registration),
                });
            }
            opened
        })
    }

    /// 已经握着、身份没变的句柄；不打开新的。
    pub(super) fn held(
        &self,
        registration: &crate::RegisteredLibrary,
    ) -> Option<Arc<crate::library::Library>> {
        let readers = lock(&self.readers);
        let held = readers.get(&registration.id)?;
        (held.root == registration.root
            && held.stamp.is_some()
            && held.stamp == stamp(&registration.root))
        .then(|| held.library.clone())
    }

    /// 按发布的快照放行一张图。`None`：发布的快照不能代表现在（没有发布、登记表或安全模式范围
    /// 变了、某个资料库的修订号变了或句柄不在手里），调用方走慢路。`Some(Err)`：这张图不存在
    /// 或被封印。`scope` 取设置里当前的安全模式范围；调用方另外按安全模式代次复核。
    pub fn authorize(
        &self,
        library_id: &str,
        image_id: &str,
        safe: bool,
        scope: crate::library::SafeModeScope,
    ) -> Option<Result<Arc<crate::library::Library>, Error>> {
        self.authorize_with_identity(library_id, image_id, safe, scope)
            .map(|result| result.map(|image| image.library))
    }

    pub(crate) fn authorize_with_identity(
        &self,
        library_id: &str,
        image_id: &str,
        safe: bool,
        scope: crate::library::SafeModeScope,
    ) -> Option<Result<AuthorizedImage, Error>> {
        let (snapshot, registry) = {
            let published = lock(&self.published);
            let published = published.as_ref()?;
            (published.snapshot.clone(), published.registry.clone())
        };
        if snapshot.scope != scope || !registry.is_current().ok()? {
            return None;
        }
        let mut shown = None;
        for provider in &snapshot.providers {
            let registration = &provider.registration.library;
            if provider.registration.unavailable.is_some() {
                // 快照里离线的库按记下的事实否决；它接回来了，事实可能已变，交给慢路重取。
                if registration.root.join(crate::library::DB_FILE).exists() {
                    return None;
                }
                continue;
            }
            let library = self.held(registration)?;
            if !provider.same_reader(&library) {
                return None;
            }
            // 快路只逐出，仍由慢路重新核对登记身份和快照。
            let revisions = library
                .provider_revision()
                .inspect_err(|error| {
                    self.evict_if_disconnected(&registration.id, &library, error);
                })
                .ok()?;
            if revisions != (provider.list, provider.revision) {
                return None;
            }
            if registration.id == library_id {
                shown = Some(library);
            }
        }
        let sha256 = snapshot
            .identity(library_id, image_id)
            .filter(|hash| snapshot.visible_hash(hash, safe));
        let Some((library, sha256)) = shown.zip(sha256) else {
            return Some(Err(Error::UnknownImage));
        };
        library.init_safe_mode_scope(scope);
        Some(Ok(AuthorizedImage {
            library,
            sha256: sha256.clone(),
        }))
    }
}

impl Provider {
    pub(super) fn confirm_reader(&self, library: &crate::Library) -> Result<(), Error> {
        if library.provider_revision()? != (self.list, self.revision) {
            return Err(Error::CursorExpired);
        }
        Ok(())
    }
}

impl Snapshot {
    pub(super) fn visible_hash(&self, hash: &str, safe: bool) -> bool {
        !safe || !self.adult.contains(hash)
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::ImportSource;
    use image::{Rgba, RgbaImage};

    fn io_failure() -> Error {
        Error::Db(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_IOERR_READ),
            None,
        ))
    }

    #[test]
    fn revision_io_failure_reopens_once_and_discards_a_failed_retry() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = DeviceLibraries::open(dir.path()).unwrap();
        let _library = device.create(&dir.path().join("lib"), "A").unwrap();
        let reg = &device.libraries()[0];
        let scope = device.safe_mode_scope();
        let gate = ImageGate::default();
        let stale = gate.reader(reg, scope).unwrap();
        let (fresh, _) = gate
            .reader_at_revision(reg, scope, |reader| {
                if std::ptr::eq(reader, stale.as_ref()) {
                    Err(io_failure())
                } else {
                    reader.provider_revision()
                }
            })
            .unwrap();
        assert!(Arc::ptr_eq(&fresh, &gate.held(reg).unwrap()));
        let mut calls = 0;
        let failed = gate.reader_at_revision(reg, scope, |_| {
            calls += 1;
            Err(io_failure())
        });
        assert!(failed.is_err());
        assert_eq!(calls, 2);
        assert!(gate.held(reg).is_none());
    }

    #[test]
    fn revision_failure_does_not_evict_a_concurrent_replacement_or_retry_busy() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = DeviceLibraries::open(dir.path()).unwrap();
        let _library = device.create(&dir.path().join("lib"), "A").unwrap();
        let reg = &device.libraries()[0];
        let scope = device.safe_mode_scope();
        let gate = ImageGate::default();
        let mut replacement = None;
        let (fresh, _) = gate
            .reader_at_revision(reg, scope, |reader| {
                if replacement.is_none() {
                    gate.clear();
                    replacement = Some(gate.reader(reg, scope).unwrap());
                    Err(io_failure())
                } else {
                    reader.provider_revision()
                }
            })
            .unwrap();
        assert!(Arc::ptr_eq(&fresh, &replacement.unwrap()));
        let mut calls = 0;
        assert!(
            gate.reader_at_revision(reg, scope, |_| {
                calls += 1;
                Err(Error::Db(rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_BUSY),
                    None,
                )))
            })
            .is_err()
        );
        assert_eq!(calls, 1);
        assert!(Arc::ptr_eq(&fresh, &gate.held(reg).unwrap()));
    }

    fn published(gate: &ImageGate) -> Arc<Snapshot> {
        lock(&gate.published).as_ref().unwrap().snapshot.clone()
    }

    #[test]
    fn a_slow_publisher_never_replaces_a_newer_generation() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = DeviceLibraries::open(dir.path()).unwrap();
        let library = device.create(&dir.path().join("lib"), "A").unwrap();
        let path = dir.path().join("tile.png");
        RgbaImage::from_pixel(2, 2, Rgba([1, 2, 3, 255]))
            .save(&path)
            .unwrap();
        let _ = library.import(ImportSource { paths: vec![path] }).wait();
        let gate: Arc<ImageGate> = Arc::default();
        let mut catalog = TagCatalog::open(dir.path()).unwrap();
        let mut slow = Workspace::open_with_gate(dir.path(), gate.clone()).unwrap();
        let mut fast = Workspace::open_with_gate(dir.path(), gate.clone()).unwrap();
        let older = slow.snapshot(&device, &mut catalog).unwrap();
        let newer = fast.snapshot(&device, &mut catalog).unwrap();
        assert!(newer.generation.supersedes(&older.generation));
        assert!(Arc::ptr_eq(&published(&gate), &newer));

        // The slow publisher finishes last.
        gate.publish(older.clone(), device.registration_version());
        assert!(Arc::ptr_eq(&published(&gate), &newer));
        gate.publish(newer.clone(), device.registration_version());
        assert!(Arc::ptr_eq(&published(&gate), &newer));

        // Clearing forgets the order: the next publication always lands.
        gate.clear();
        gate.publish(older.clone(), device.registration_version());
        assert!(Arc::ptr_eq(&published(&gate), &older));
    }
}
