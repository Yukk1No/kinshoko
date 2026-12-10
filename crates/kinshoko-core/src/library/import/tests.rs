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
    };
    // 准备时同库已有这份内容：判定为合并，不暂存。
    let prepared = prepare_file(inner, &png, ImportOptions::default(), &context);
    assert!(matches!(prepared, Prepared::Merge { .. }));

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
    (index, Prepared::Done(ImportOutcome::EmptyFile, false))
}

#[test]
fn a_steady_stream_of_prepared_items_shares_one_batch() {
    let timing = BatchTiming {
        gap: Duration::from_millis(300),
        hold: Duration::from_secs(30),
    };
    let (sender, results) = std::sync::mpsc::sync_channel(COMMIT_WINDOW);
    let feeder = std::thread::spawn(move || {
        for index in 0..6 {
            sender.send(ready(index)).unwrap();
            std::thread::sleep(Duration::from_millis(100));
        }
    });
    let started = Instant::now();
    let batch = collect_batch(&results, &mut Default::default(), 0, 40, timing);
    feeder.join().unwrap();
    // The stream outlasts one gap; no pause between two items reaches it.
    assert!(started.elapsed() > timing.gap);
    assert_eq!(batch.len(), 6);
}

#[test]
fn a_pause_or_the_hold_ends_a_batch() {
    let paused = BatchTiming {
        gap: Duration::from_millis(50),
        hold: Duration::from_secs(30),
    };
    let (sender, results) = std::sync::mpsc::sync_channel(COMMIT_WINDOW);
    sender.send(ready(0)).unwrap();
    sender.send(ready(1)).unwrap();
    let batch = collect_batch(&results, &mut Default::default(), 0, 40, paused);
    assert_eq!(
        batch.len(),
        2,
        "the sender is still open, so only the pause ends it"
    );

    let held = BatchTiming {
        gap: Duration::from_secs(30),
        hold: Duration::from_millis(100),
    };
    let feeder = std::thread::spawn(move || {
        let mut index = 2;
        while sender.send(ready(index)).is_ok() {
            index += 1;
            std::thread::sleep(Duration::from_millis(20));
        }
    });
    let started = Instant::now();
    let batch = collect_batch(&results, &mut Default::default(), 2, 1000, held);
    assert!(started.elapsed() < Duration::from_secs(10));
    assert!(!batch.is_empty() && batch.len() < BATCH_ITEMS);
    drop(results);
    feeder.join().unwrap();
}
