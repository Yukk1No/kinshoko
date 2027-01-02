use super::*;

struct NoGroups;
impl crate::reference_groups::ReferenceGroupUsage for NoGroups {
    fn groups_using(
        &self,
        _: &str,
        _: &[String],
    ) -> Result<Vec<crate::reference_groups::GroupUsage>, crate::reference_groups::GroupError> {
        Ok(Vec::new())
    }
}

#[test]
fn a_merge_whose_original_is_deleted_before_its_turn_is_staged_again() {
    restage_merge(false);
}

#[test]
fn a_missing_merge_source_is_reported_when_restaging() {
    restage_merge(true);
}

fn restage_merge(remove_source: bool) {
    use super::super::{ImageEdit, Library};
    let dir = tempfile::tempdir().unwrap();
    let png = dir.path().join("a.png");
    image::RgbaImage::from_fn(16, 12, |x, y| image::Rgba([x as u8, y as u8, 90, 255]))
        .save(&png)
        .unwrap();
    let library = Library::create(&dir.path().join("lib"), "库").unwrap();
    let first = library
        .import(ImportSource {
            paths: vec![png.clone()],
        })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned();
    let inner = &library.inner;
    let context = ImportContext {
        destination: SaveDestination {
            library_id: inner.info.id.clone(),
            folder_id: None,
        },
        task_created_images: Arc::default(),
        decoding: Mutex::new(()),
        cancel: None,
        placement: None,
        subfolders: Arc::default(),
    };
    // 准备时同库已有这份内容：判定为合并，不暂存。
    let prepared = prepare_file(inner, &png, ImportOptions::default(), &context);
    assert!(matches!(prepared, Prepared::Merge(..)));

    // 轮到提交之前，那份原图被移进回收站并永久删除。
    library
        .edit(std::slice::from_ref(&first), &[ImageEdit::Delete])
        .unwrap();
    let preview = library
        .preview_permanent_delete(std::slice::from_ref(&first), &NoGroups)
        .unwrap();
    library
        .permanent_delete(&[first], &preview.token, &NoGroups)
        .unwrap();

    if remove_source {
        std::fs::remove_file(&png).unwrap();
        let (outcome, _) = complete(inner, prepared);
        let ImportOutcome::ReadFailed { reason } = outcome else {
            panic!("expected a read failure: {outcome:?}");
        };
        assert_eq!(
            serde_json::to_value(reason).unwrap(),
            serde_json::json!({ "code": "importSourceMissing" })
        );
        return;
    }

    // 提交时重新暂存并发布：作为新图进库，记录指向的原文件确实存在。
    let (outcome, _) = complete(inner, prepared);
    let ImportOutcome::Imported { image_id } = outcome else {
        panic!("应作为新图重新进库：{outcome:?}");
    };
    assert!(library.original_path(&image_id).unwrap().is_file());
}

#[test]
fn folder_imports_overlap_file_flushes_with_bounded_decoding() {
    assert_eq!(prepare_workers(1, 4), (1, 1));
    assert_eq!(prepare_workers(3, 2), (1, 1));
    assert_eq!(prepare_workers(32, 4), (3, 7));
    assert_eq!(prepare_workers(32, 64), (8, 8));
}

fn ready(index: usize) -> (usize, Prepared) {
    (index, Prepared::Done(ImportOutcome::EmptyFile))
}

/// Prepared items arriving on a written schedule. Waiting moves this clock instead of passing
/// time, so how busy the machine is cannot change where a batch ends.
struct Schedule {
    start: Instant,
    now: Instant,
    arrivals: std::collections::VecDeque<(Duration, usize)>,
}

impl Schedule {
    /// `arrivals` holds when each item arrives, counted from the start, and its position.
    fn new(arrivals: impl IntoIterator<Item = (Duration, usize)>) -> Self {
        let start = Instant::now();
        Self {
            start,
            now: start,
            arrivals: arrivals.into_iter().collect(),
        }
    }

    fn elapsed(&self) -> Duration {
        self.now.duration_since(self.start)
    }
}

impl PreparedFeed for &mut Schedule {
    fn now(&self) -> Instant {
        self.now
    }

    fn next(&mut self, within: Option<Duration>) -> Option<(usize, Prepared)> {
        let deadline = within.map(|within| self.now + within);
        let arrival = self.arrivals.front().map(|(at, _)| self.start + *at);
        if let Some(at) = arrival
            && deadline.is_none_or(|deadline| at <= deadline)
        {
            self.now = self.now.max(at);
            return self.arrivals.pop_front().map(|(_, index)| ready(index));
        }
        self.now = deadline.unwrap_or(self.now);
        None
    }
}

const fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

const TIMING: BatchTiming = BatchTiming {
    gap: ms(50),
    hold: ms(200),
};

#[test]
fn a_steady_stream_of_prepared_items_shares_one_batch() {
    // The stream outlasts one gap; no pause between two items reaches it.
    let mut feed = Schedule::new((0..6).map(|index| (ms(20) * index as u32, index)));
    let batch = collect_batch(&mut feed, &mut Default::default(), 0, 40, TIMING);
    assert_eq!(batch.len(), 6);
    assert_eq!(feed.elapsed(), ms(100) + TIMING.gap);
}

#[test]
fn a_pause_or_the_hold_ends_a_batch() {
    // The third item arrives just after the pause that ends the batch.
    let mut feed = Schedule::new([(ms(0), 0), (ms(30), 1), (ms(81), 2)]);
    let mut waiting = Default::default();
    let batch = collect_batch(&mut feed, &mut waiting, 0, 40, TIMING);
    assert_eq!(batch.len(), 2);
    assert_eq!(feed.elapsed(), ms(80));
    // It opens the next batch instead.
    let batch = collect_batch(&mut feed, &mut waiting, 2, 40, TIMING);
    assert_eq!(batch.len(), 1);

    // Items keep arriving well within the gap; the hold counts from the first one.
    let mut feed = Schedule::new((0..BATCH_ITEMS).map(|n| (ms(500) + ms(30) * n as u32, n)));
    let batch = collect_batch(&mut feed, &mut Default::default(), 0, 1000, TIMING);
    assert_eq!(batch.len(), 7, "arrivals 0, 30, … 180 ms after the first");
    assert_eq!(feed.elapsed(), ms(500) + TIMING.hold);
}

/// The feed the import really uses: items come in order of position, and the batch ends once
/// the workers are gone. The limits are far away, so only the channel can end it.
#[test]
fn a_batch_ends_when_the_workers_are_gone() {
    let timing = BatchTiming {
        gap: Duration::from_secs(3600),
        hold: Duration::from_secs(3600),
    };
    let (sender, results) = std::sync::mpsc::sync_channel(COMMIT_WINDOW);
    for index in [1, 0, 3] {
        sender.send(ready(index)).unwrap();
    }
    drop(sender);
    let mut waiting = Default::default();
    let batch = collect_batch(&results, &mut waiting, 0, 40, timing);
    assert_eq!(batch.len(), 2, "item 2 never came");
    assert_eq!(waiting.into_keys().collect::<Vec<_>>(), [3]);
}

#[test]
fn import_undo_counts_repeated_files_once_across_batches() {
    let dir = tempfile::tempdir().unwrap();
    let library = crate::library::Library::create(&dir.path().join("lib"), "test").unwrap();
    let png = dir.path().join("repeat.png");
    image::RgbaImage::new(2, 2).save(&png).unwrap();
    let destination = SaveDestination {
        library_id: library.inner.info.id.clone(),
        folder_id: Some(library.create_folder("target", None).unwrap()),
    };
    let task = start_validated(
        library.inner.clone(),
        ImportSource {
            paths: vec![png; 512],
        },
        ImportOptions::default(),
        destination.clone(),
        ImportExtras {
            track: true,
            ..Default::default()
        },
    )
    .unwrap();
    let id = task.id().to_owned();
    let report = task.wait();
    assert_eq!(report.items.len(), 512);
    let first = report.items[0].outcome.image_id().unwrap();
    assert!(
        report
            .items
            .iter()
            .all(|i| i.outcome.image_id() == Some(first))
    );
    let undo = || {
        library
            .undo_import(&destination, id.clone(), HashSet::new(), |_| true)
            .unwrap()
    };
    let result = undo();
    assert_eq!((result.undone_count, result.skipped_count), (1, 0));
    assert_eq!(undo().undone_count, 0);
    let runs = library.inner.writer.run(|conn| {
        conn.prepare_cached(commit::STORED_IMAGES)
            .unwrap()
            .get_status(rusqlite::StatementStatus::Run)
    });
    // Slow workers may deliver partial batches, but never two lookups per item.
    assert!((16..=512).contains(&runs), "{runs}");
}

#[test]
fn ordinary_images_with_eagle_suffixes_are_imported_by_content() {
    let dir = tempfile::tempdir().unwrap();
    let images = dir.path().join("images");
    std::fs::create_dir(&images).unwrap();
    let source = ImportSource {
        paths: ["a.LiBrArY", "b.InFo", "no-extension", "c.PNG"]
            .map(|name| images.join(name))
            .into(),
    };
    for path in &source.paths {
        image::RgbaImage::new(2, 2)
            .save_with_format(path, ImageFormat::Png)
            .unwrap();
    }
    assert!(!source.contains_eagle());
    let library = super::super::Library::create(&dir.path().join("lib"), "Library").unwrap();
    let report = library.import(source).wait();
    assert!(!report.from_eagle);
    assert_eq!(report.items.len(), 4);
    let id = report.items[0].outcome.image_id().unwrap();
    for item in &report.items {
        assert_eq!(item.outcome.image_id(), Some(id));
    }
}

#[test]
fn cancelling_the_last_item_at_publication_leaves_no_completed_item_or_staging() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("lib");
    let library = crate::library::Library::create(&root, "Library").unwrap();
    let path = dir.path().join("last.png");
    image::RgbaImage::new(2, 2).save(&path).unwrap();
    let cancel = Arc::new(AtomicBool::new(false));
    let mut context = originals::untracked(&library.inner, None);
    context.cancel = Some(cancel.clone());
    let item = prepare_file(&library.inner, &path, ImportOptions::default(), &context);
    let staged = || std::fs::read_dir(root.join(STAGING_DIR)).unwrap().count();
    assert_eq!(staged(), 1);
    cancel.store(true, Ordering::SeqCst);
    let committed = complete_tracked_batch(&library.inner, vec![item], None, None);
    assert!(committed.is_empty(), "{committed:?}");
    assert_eq!(staged(), 0);
    assert_eq!(library.sidebar().unwrap().all, 0);
}

#[test]
fn cancellation_between_writes_withdraws_the_suffix_and_keeps_the_prefix_undoable() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("lib");
    let library = crate::library::Library::create(&root, "Library").unwrap();
    let inner = &library.inner;
    inner
        .writer
        .run(super::super::import_undo::install)
        .unwrap();
    let destination = SaveDestination {
        library_id: inner.info.id.clone(),
        folder_id: Some(library.create_folder("target", None).unwrap()),
    };
    let mut context = originals::untracked(inner, Some(destination.clone()));
    // Give each row the flag value it would observe if cancellation arrived
    // between the two writes. Both originals are published before the writer runs.
    let mut batch = Vec::new();
    for width in [1, 2] {
        let path = dir.path().join(format!("{width}.png"));
        image::RgbaImage::new(width, 1).save(&path).unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        context.cancel = Some(cancel.clone());
        batch.push(prepare_file(
            inner,
            &path,
            ImportOptions::default(),
            &context,
        ));
        if width == 2 {
            cancel.store(true, Ordering::SeqCst);
        }
    }
    let Prepared::Staged(_, pending, _) = &batch[1] else {
        panic!("expected a staged original");
    };
    let withdrawn = pending.rel_path.clone();
    let committed = complete_tracked_batch(inner, batch, Some("partial"), None);
    assert_eq!(committed.len(), 1);
    assert!(committed[0].0.image_id().is_some());
    assert_eq!(library.sidebar().unwrap().all, 1);
    assert_eq!(
        std::fs::read_dir(root.join(STAGING_DIR)).unwrap().count(),
        0
    );
    assert!(!root.join(withdrawn).exists());
    let pending: i64 = inner.writer.run(|conn| {
        conn.query_row("SELECT COUNT(*) FROM import_pending", [], |row| row.get(0))
            .unwrap()
    });
    assert_eq!(pending, 0);
    let undo = library
        .undo_import(&destination, "partial".into(), HashSet::new(), |_| true)
        .unwrap();
    assert_eq!((undo.undone_count, undo.skipped_count), (1, 0));
    assert_eq!(library.sidebar().unwrap().all, 0);
}
