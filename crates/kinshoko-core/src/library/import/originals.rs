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
    let origin = Origin {
        eagle: None,
        package: Some(package::PackageFacts { origin, snapshot }),
        subscription: None,
        source: MergeSource::Bytes(bytes.to_vec()),
    };
    ingest_one(inner, bytes, original_name, location, origin, destination)
}

/// 把订阅收进来的一页作品导入（[`crate::library::Library::import_from_subscription`]）。
pub(in crate::library) fn import_subscription_original(
    inner: &Inner,
    page: SubscriptionPage,
    bytes: &[u8],
    destination: Option<SaveDestination>,
) -> (ImportOutcome, bool) {
    let (original_name, location) = (page.original_name.clone(), page.location());
    let origin = Origin {
        eagle: None,
        package: None,
        subscription: Some(page),
        source: MergeSource::Bytes(bytes.to_vec()),
    };
    ingest_one(inner, bytes, original_name, location, origin, destination)
}

/// 不经导入任务，单独收一张已在内存里的图；没有指定位置时收进未归类。
fn ingest_one(
    inner: &Inner,
    bytes: &[u8],
    original_name: String,
    location: String,
    origin: Origin,
    destination: Option<SaveDestination>,
) -> (ImportOutcome, bool) {
    let context = ImportContext {
        destination: destination.unwrap_or_else(|| SaveDestination {
            library_id: inner.info.id.clone(),
            folder_id: None,
        }),
        task_created_images: Arc::default(),
        decoding: Mutex::new(()),
        cancel: None,
        placement: None,
    };
    let options = ImportOptions::default();
    ingest(
        inner,
        bytes,
        original_name,
        location,
        origin,
        options,
        context,
    )
}

/// The private destination has no import task, placement or palette queue.
/// Keep the owned bytes only when the commit may need to restage a merge.
fn prepare_share(
    inner: &Inner,
    origin: package::PackageOrigin,
    bytes: Vec<u8>,
    snapshot: package::ImageSnapshot,
) -> Prepared {
    let failed =
        |reason: ImportItemError| Prepared::Done(ImportOutcome::read_failed(reason), false);
    let destination = SaveDestination {
        library_id: inner.info.id.clone(),
        folder_id: None,
    };
    if let Err(error) = save::validate_prepared(inner, &destination) {
        return failed(ImportItemError::TargetUnavailable(error));
    }
    if bytes.is_empty() {
        return Prepared::Done(ImportOutcome::EmptyFile, false);
    }
    let input = match inspect(&bytes) {
        Ok(Some(input)) => input,
        Ok(None) => return Prepared::Done(ImportOutcome::Unsupported, false),
        Err(error) => return failed(ImportItemError::Undecodable(error)),
    };
    let grid = thumbnail::grid_tier();
    let widths = [
        thumbnail::placeholder_width(input.width, input.height),
        grid,
    ];
    let Some(permit) = budget::reserve_decode(&input, None) else {
        return failed(ImportItemError::Cancelled);
    };
    let mut rendered = match crate::fidelity::render::render_sdr_widths(
        &permit,
        &bytes,
        &input,
        &widths,
        DEFAULT_DOWNSCALE,
    ) {
        Ok(images) => images.into_iter().map(Result::ok),
        Err(error) => return failed(ImportItemError::Undecodable(error.to_string())),
    };
    drop(permit);
    let derivatives = Derivatives {
        placeholder: rendered.next().flatten(),
        grid: rendered.next().flatten().map(|image| (grid, image)),
        palette: None,
    };
    let sha = format!("{:x}", Sha256::digest(&bytes));
    if sha != snapshot.sha256 {
        return failed(ImportItemError::PackageShaMismatch);
    }
    let format = ext(input.format);
    let record = Record {
        id: uuid::Uuid::now_v7().simple().to_string(),
        rel_path: format!("{ORIGINALS_DIR}/{}/{sha}.{format}", &sha[..2]),
        sha,
        size: bytes.len() as i64,
        format,
        width: input.width,
        height: input.height,
        orientation: input.orientation.to_exif(),
        colour: input.description,
        original_name: snapshot.original_name.clone(),
        location: origin.location.clone(),
        package: Some(package::PackageFacts { origin, snapshot }),
        eagle: None,
        subscription: None,
        options: ImportOptions::default(),
        destination,
        task_created_images: Arc::default(),
        cancel: None,
        placement: None,
    };
    if already_stored(inner, &record.sha) {
        return Prepared::Merge {
            record,
            source: MergeSource::Bytes(bytes),
            derivatives,
        };
    }
    match stage(inner, &bytes, &record) {
        Ok(pending) => Prepared::Staged {
            record,
            pending,
            derivatives,
        },
        Err(error) => failed(error),
    }
}

impl crate::library::Library {
    pub(in crate::library) const SHARE_BATCH_ITEMS: usize = BATCH_ITEMS;

    pub(in crate::library) fn commit_share_batch(
        &self,
        batch: Vec<(package::PackageOrigin, Vec<u8>, package::ImageSnapshot)>,
    ) -> Vec<Result<String, Error>> {
        use crate::library::ImageNotImported;
        let mut prepared = Vec::with_capacity(batch.len());
        for (origin, bytes, snapshot) in batch {
            let item = prepare_share(&self.inner, origin, bytes, snapshot);
            let failed = matches!(item, Prepared::Done(..));
            prepared.push(item);
            if failed {
                break;
            }
        }
        complete_batch(&self.inner, prepared)
            .into_iter()
            .map(|(outcome, _)| {
                let cause = match outcome {
                    ImportOutcome::ReadFailed { reason } => ImageNotImported::ReadFailed(reason),
                    ImportOutcome::EmptyFile => ImageNotImported::EmptyFile,
                    ImportOutcome::Unsupported => ImageNotImported::Unsupported,
                    other => {
                        return Ok(other.image_id().expect("imported package image").to_owned());
                    }
                };
                Err(Error::PackageImage(Box::new(cause)))
            })
            .collect()
    }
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
/// 不支持硬链接的卷也必须在改名时拒绝覆盖。
pub(super) fn publish_no_replace(staging: &Path, target: &Path) -> std::io::Result<()> {
    match std::fs::hard_link(staging, target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists || target.exists() => {
            Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, e))
        }
        Err(_) => crate::library::recovery::ownership::move_without_overwrite(staging, target),
    }
}

/// 放弃一个未提交的导入项：撤回它发布的原文件与暂存，结束 pending。
pub(super) fn abandon(inner: &Inner, pending: Pending) {
    let root = inner.root.clone();
    let _ = inner
        .writer
        .run(move |conn| crate::library::recovery::undo(conn, &root, &[pending]));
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

    fn write_inputs(root: &Path) -> [PathBuf; 3] {
        [0, 1, 2].map(|i| {
            let path = root.with_file_name(format!("batch-{i}.png"));
            image::RgbaImage::from_pixel(5, 5, image::Rgba([i, 0, 2, 255]))
                .save(&path)
                .unwrap();
            path
        })
    }

    fn reject_middle_image(library: &Library) {
        library.inner.writer.run(|conn| conn.execute_batch(
            "CREATE TRIGGER reject_middle BEFORE INSERT ON image WHEN NEW.original_name='batch-1.png'
             BEGIN SELECT RAISE(ABORT,'middle item rejected'); END;"
        )).unwrap();
    }

    #[test]
    fn a_failed_middle_record_rolls_back_only_its_savepoint_and_original() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("library");
        let library = Library::create(&root, "batch").unwrap();
        write_inputs(&root);
        reject_middle_image(&library);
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

    fn crash_batch(root: &Path, point: &str, hit: usize) {
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--ignored",
                "--exact",
                "library::import::originals::batch_recovery_tests::publish_until_crash",
            ])
            .env("KINSHOKO_BATCH_ROOT", root)
            .env("KINSHOKO_FAULT", format!("{point}@{hit}"))
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(99), "{point}@{hit}");
    }

    #[test]
    fn abandoning_one_item_preserves_another_batch_even_for_the_same_source() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("library");
        let paths = write_inputs(&root);
        let library = Library::create(&root, "batch").unwrap();
        crash_batch(&root, fault::IMPORT_AFTER_PENDING, 1);

        // This writer was already open when the other process crashed.
        reject_middle_image(&library);
        let report = library
            .import(ImportSource {
                paths: vec![paths[1].clone()],
            })
            .wait();
        assert!(matches!(
            &report.items[0].outcome,
            ImportOutcome::ReadFailed { reason } if reason.to_string().contains("middle item rejected")
        ));
        drop(library);

        let again = Library::open(&root).unwrap();
        assert_eq!(again.recovery().interrupted, paths);
        assert!(again.recovery().orphans.is_empty());
        assert_eq!(again.sidebar().unwrap().all, 0);
    }

    mod safety;

    #[test]
    fn a_failed_reconciliation_keeps_both_interrupted_paths_for_retry() {
        check_reconciliation_retry(|root, staging, bytes| {
            let mut entries = std::fs::read_dir(staging).unwrap();
            let staged = entries.next().unwrap().unwrap().path();
            assert!(entries.next().is_none());
            drop(entries);
            assert_eq!(std::fs::read(&staged).unwrap(), bytes[2]);

            // Block removal of the second staging file without relying on permission settings.
            let held = root.with_file_name("held");
            std::fs::rename(&staged, &held).unwrap();
            std::fs::create_dir(&staged).unwrap();
            assert!(matches!(Library::open(root), Err(Error::Io(_))));
            std::fs::remove_dir(&staged).unwrap();
            std::fs::rename(&held, &staged).unwrap();
        });
    }

    #[test]
    fn a_failed_second_delete_keeps_both_interrupted_paths_for_retry() {
        check_reconciliation_retry(|root, _, _| {
            let db = rusqlite::Connection::open(root.join(crate::library::DB_FILE)).unwrap();
            db.execute_batch(
                "CREATE TRIGGER reject_second BEFORE DELETE ON import_pending
                 WHEN (SELECT count(*) FROM import_pending) = 1
                 BEGIN SELECT RAISE(ABORT, 'second delete rejected'); END;",
            )
            .unwrap();
            assert!(matches!(
                Library::open(root),
                Err(Error::Db(error)) if error.to_string() == "second delete rejected"
            ));
            db.execute_batch("DROP TRIGGER reject_second").unwrap();
        });
    }

    fn check_reconciliation_retry(fail_open: impl FnOnce(&Path, &Path, &[Vec<u8>; 3])) {
        let temp = tempfile::tempdir().unwrap();
        let root = std::path::absolute(temp.path().join("library")).unwrap();
        let paths = write_inputs(&root);
        let read_inputs = || paths.each_ref().map(|path| std::fs::read(path).unwrap());
        let bytes = read_inputs();
        let library = Library::create(&root, "batch").unwrap();
        let committed = library
            .import(ImportSource {
                paths: vec![paths[0].clone()],
            })
            .wait();
        let kept_id = committed.items[0].outcome.image_id().unwrap();
        drop(library);

        // The first image is already in the library. Of the two pending originals,
        // one has been published and the other is still in staging.
        crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 1);
        let staging = root.join(STAGING_DIR);
        fail_open(&root, &staging, &bytes);

        let library = Library::open(&root).unwrap();
        let interrupted = library.recovery().interrupted.clone();
        assert_eq!(library.sidebar().unwrap().all, 1);
        assert!(library.recovery().orphans.is_empty());
        assert_eq!(std::fs::read_dir(&staging).unwrap().count(), 0);
        assert_eq!(read_inputs(), bytes);

        // Retry only the paths offered on reopen, without selecting the source again.
        let retry = library
            .import(ImportSource {
                paths: interrupted.clone(),
            })
            .wait();
        drop(library);
        let again = Library::open(&root).unwrap();
        assert!(again.recovery().interrupted.is_empty());
        assert!(again.recovery().orphans.is_empty());
        let original = |id: &str| std::fs::read(again.original_path(id).unwrap()).unwrap();
        assert_eq!(original(kept_id), bytes[0]);
        assert_eq!(read_inputs(), bytes);
        assert_eq!(std::fs::read_dir(&staging).unwrap().count(), 0);
        assert_eq!(retry.items.len(), interrupted.len());
        for (item, path) in retry.items.iter().zip(&interrupted) {
            assert_eq!(&item.path, path);
            let ImportOutcome::Imported { image_id } = &item.outcome else {
                panic!("expected a newly imported image: {item:?}");
            };
            assert_eq!(original(image_id), std::fs::read(&item.path).unwrap());
        }
        assert_eq!(
            (interrupted.as_slice(), again.sidebar().unwrap().all),
            (&paths[1..], 3),
            "retry from the recovery report: {retry:?}"
        );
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
            crash_batch(&root, point, 2);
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
