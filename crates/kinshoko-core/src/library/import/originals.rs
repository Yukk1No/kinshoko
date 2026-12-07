//! Durable original files and single-item package/subscription ingestion.
use super::*;

/// 把参考组包里的一份原图连同快照导入（[`crate::library::Library::import_from_package`]）。
/// 返回进库的结果与浏览列表是否变了；列表过期事件由调用方推送。
pub(in crate::library) fn import_package_original(
    inner: &Inner,
    origin: package::PackageOrigin,
    bytes: &[u8],
    snapshot: package::ImageSnapshot,
    destination: Option<SaveDestination>,
) -> (ImportOutcome, bool) {
    let (original_name, location) = (snapshot.original_name.clone(), origin.location.clone());
    ingest(
        inner,
        bytes,
        original_name,
        location,
        Origin {
            eagle: None,
            package: Some(package::PackageFacts { origin, snapshot }),
            subscription: None,
            source: MergeSource::Bytes(bytes.to_vec()),
        },
        ImportOptions::default(),
        ImportContext {
            destination: destination.unwrap_or_else(|| SaveDestination {
                library_id: inner.info.id.clone(),
                folder_id: None,
            }),
            task_created_images: Arc::new(Mutex::new(HashSet::new())),
            decoding: Mutex::new(()),
            cancel: None,
            placement: None,
        },
    )
}

/// 把订阅收进来的一页作品导入（[`crate::library::Library::import_from_subscription`]）。
pub(in crate::library) fn import_subscription_original(
    inner: &Inner,
    page: SubscriptionPage,
    bytes: &[u8],
    destination: Option<SaveDestination>,
) -> (ImportOutcome, bool) {
    let (original_name, location) = (page.original_name.clone(), page.location());
    ingest(
        inner,
        bytes,
        original_name,
        location,
        Origin {
            eagle: None,
            package: None,
            subscription: Some(page),
            source: MergeSource::Bytes(bytes.to_vec()),
        },
        ImportOptions::default(),
        ImportContext {
            destination: destination.unwrap_or_else(|| SaveDestination {
                library_id: inner.info.id.clone(),
                folder_id: None,
            }),
            task_created_images: Arc::new(Mutex::new(HashSet::new())),
            decoding: Mutex::new(()),
            cancel: None,
            placement: None,
        },
    )
}

/// The OS releases both publication and staging locks if the process exits.
/// The lock file has a stable identity across processes and is never renamed.
pub(in crate::library) fn lock_file(root: &Path, name: &str) -> std::io::Result<std::fs::File> {
    std::fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join(name))
}

pub(in crate::library) fn publication_lock(
    root: &Path,
    cancelled: impl Fn() -> bool,
) -> std::io::Result<Option<std::fs::File>> {
    use std::fs::TryLockError;
    let file = lock_file(root, ".import.lock")?;
    while !cancelled() {
        match file.try_lock() {
            Ok(()) => return Ok(Some(file)),
            Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(10)),
            Err(TryLockError::Error(error)) => return Err(error),
        }
    }
    Ok(None)
}

pub(super) fn stage(
    inner: &Inner,
    bytes: &[u8],
    record: &Record,
) -> Result<Pending, ImportItemError> {
    // Recovery must not see a newly created staging file before its owner locks it.
    let gate = lock_file(&inner.root, ".staging.lock")?;
    gate.lock_shared()?;

    use std::io::Seek;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let staging_path = format!("{STAGING_DIR}/{id}");
    let staging = inner.root.join(&staging_path);
    let mut file = std::fs::File::options()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&staging)?;
    let result = (|| -> Result<(), ImportItemError> {
        file.lock()?;
        drop(gate);
        file.write_all(bytes)?;
        file.sync_all()?;
        if file.metadata()?.len() != bytes.len() as u64 {
            return Err(ImportItemError::StagedFileMismatch);
        }
        if record.package.is_some() {
            file.rewind()?;
            let mut hash = Sha256::new();
            std::io::copy(&mut file, &mut hash)?;
            if format!("{:x}", hash.finalize()) != record.sha {
                return Err(ImportItemError::StagedFileMismatch);
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        drop(file);
        let _ = std::fs::remove_file(staging);
        return Err(error);
    }
    Ok(Pending {
        id,
        sha: record.sha.clone(),
        size: record.size,
        staging_path,
        staging_file: Some(Arc::new(file)),
        target_existed: false,
        rel_path: record.rel_path.clone(),
        location: record.location.clone(),
    })
}

/// 发布暂存文件到按哈希命名的位置，从不覆盖。目标已存在且内容相同则直接复用。
pub(super) fn publish(inner: &Inner, pending: &Pending) -> Result<(), ImportItemError> {
    let staging = inner.root.join(&pending.staging_path);
    let target = inner.root.join(&pending.rel_path);
    let result = (|| -> Result<(), ImportItemError> {
        std::fs::create_dir_all(target.parent().expect("原文件路径有父目录"))?;
        match publish_no_replace(&staging, &target) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                match crate::library::hash_file(&target) {
                    Ok(sha) if sha == pending.sha => Ok(()),
                    Ok(_) => Err(ImportItemError::OriginalContentMismatch),
                    Err(e) => Err(ImportItemError::Io(e)),
                }
            }
            Err(e) => Err(ImportItemError::Io(e)),
        }
    })();
    let _ = std::fs::remove_file(&staging);
    result
}

/// 把 `staging` 放到 `target`，目标已存在时返回 `AlreadyExists`。
/// 优先用硬链接（原子地拒绝覆盖）；文件系统不支持硬链接（如 exFAT）时退回先查后改名。
pub(super) fn publish_no_replace(staging: &Path, target: &Path) -> std::io::Result<()> {
    match std::fs::hard_link(staging, target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists || target.exists() => {
            Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, e))
        }
        Err(_) => std::fs::rename(staging, target),
    }
}

/// 放弃一个未提交的导入项：撤回它发布的原文件与暂存，结束 pending。
pub(super) fn abandon(inner: &Inner, pending: Pending) {
    let root = inner.root.clone();
    let _ = inner
        .writer
        .run(move |conn| crate::library::recovery::undo(conn, &root, &pending));
}

/// 一个导入项的 pending 记录：发布原文件前写入，与参考图同一个事务结束。
#[derive(Clone)]
pub(in crate::library) struct Pending {
    pub(in crate::library) id: String,
    pub(in crate::library) sha: String,
    pub(in crate::library) size: i64,
    pub(in crate::library) staging_path: String,
    pub(in crate::library) staging_file: Option<Arc<std::fs::File>>,
    pub(in crate::library) rel_path: String,
    pub(in crate::library) target_existed: bool,
    pub(in crate::library) location: String,
}

impl Pending {
    pub(super) fn insert(&self, conn: &rusqlite::Connection) -> rusqlite::Result<()> {
        conn.prepare_cached(
            "INSERT INTO import_pending (id, sha256, size, staging_path, rel_path,
                                         target_existed, location, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )?
        .execute(params![
            self.id,
            self.sha,
            self.size,
            self.staging_path,
            self.rel_path,
            self.target_existed,
            self.location,
            now_ms()
        ])?;
        Ok(())
    }
}

#[cfg(test)]
mod batch_recovery_tests {
    use super::*;
    use crate::library::Library;

    fn prepared(library: &Library) -> Vec<Prepared> {
        let context = ImportContext {
            destination: SaveDestination {
                library_id: library.info().id.clone(),
                folder_id: None,
            },
            task_created_images: Arc::default(),
            decoding: Mutex::new(()),
            cancel: None,
            placement: None,
        };
        (0..3)
            .map(|i| {
                let path = library.info().root.with_file_name(format!("batch-{i}.png"));
                prepare_file(&library.inner, &path, ImportOptions::default(), &context)
            })
            .collect()
    }

    fn write_inputs(root: &Path) {
        for i in 0..3 {
            let path = root.with_file_name(format!("batch-{i}.png"));
            image::RgbaImage::from_pixel(5, 5, image::Rgba([i, 0, 2, 255]))
                .save(path)
                .unwrap();
        }
    }

    #[test]
    fn a_failed_middle_record_rolls_back_only_its_savepoint_and_original() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("library");
        let library = Library::create(&root, "batch").unwrap();
        write_inputs(&root);
        library.inner.writer.run(|conn| conn.execute_batch(
            "CREATE TRIGGER reject_middle BEFORE INSERT ON image WHEN NEW.original_name='batch-1.png'
             BEGIN SELECT RAISE(ABORT,'middle item rejected'); END;"
        )).unwrap();
        let first = prepared(&library);
        // A separately opened writer must leave another import's live staging files alone.
        let second = Library::open(&root).unwrap();
        assert_eq!(second.recovery().discarded_staging, 0);
        assert!(matches!(
            second.orphan_scan_status(),
            crate::library::OrphanScanStatus::Complete(_)
        ));
        let outcomes = complete_batch(&library.inner, first);
        assert!(matches!(outcomes[0].0, ImportOutcome::Imported { .. }));
        assert!(matches!(outcomes[1].0, ImportOutcome::ReadFailed { .. }));
        assert!(matches!(outcomes[2].0, ImportOutcome::Imported { .. }));
        assert_eq!(second.sidebar().unwrap().all, 2);
        assert!(second.inspect_orphans().unwrap().is_empty());
        assert_eq!(
            std::fs::read_dir(root.join(STAGING_DIR)).unwrap().count(),
            0
        );
    }

    #[test]
    #[ignore = "fault injection subprocess"]
    fn publish_until_crash() {
        let root = PathBuf::from(std::env::var_os("KINSHOKO_BATCH_ROOT").unwrap());
        let library = Library::open(&root).unwrap();
        complete_batch(&library.inner, prepared(&library));
        panic!("batch fault point was not reached");
    }

    #[test]
    fn interruption_rolls_back_every_uncommitted_intent_and_retry_preserves_order() {
        for point in [
            fault::IMPORT_AFTER_PENDING,
            fault::IMPORT_AFTER_PUBLISH,
            fault::IMPORT_BEFORE_COMMIT,
        ] {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path().join("library");
            drop(Library::create(&root, "batch").unwrap());
            write_inputs(&root);
            let status = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--ignored",
                    "--exact",
                    "library::import::originals::batch_recovery_tests::publish_until_crash",
                ])
                .env("KINSHOKO_BATCH_ROOT", &root)
                .env("KINSHOKO_FAULT", format!("{point}@2"))
                .status()
                .unwrap();
            assert_eq!(status.code(), Some(99));
            let library = Library::open(&root).unwrap();
            assert_eq!(library.recovery().interrupted.len(), 3);
            assert!(library.recovery().orphans.is_empty());
            assert_eq!(library.sidebar().unwrap().all, 0);
            assert_eq!(
                std::fs::read_dir(root.join(STAGING_DIR)).unwrap().count(),
                0
            );
            let outcomes = complete_batch(&library.inner, prepared(&library));
            assert!(
                outcomes
                    .iter()
                    .all(|(outcome, _)| matches!(outcome, ImportOutcome::Imported { .. }))
            );
            drop(library);
            let again = Library::open(&root).unwrap();
            assert_eq!(again.sidebar().unwrap().all, 3);
            assert!(again.recovery().interrupted.is_empty());
        }
    }
}
