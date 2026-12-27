//! 子进程崩溃与打不上标的图（#475）：崩溃后重启会话；无法解码、反复崩溃的图计入状态，
//! 崩溃导致的下次启动时重试一次，画师可以手动重试。

use super::*;
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{FactSource, FailedTagging};
use kinshoko_core::tagging::TaggingLibraries;

fn failed(unreadable: u32, crashed: u32) -> FailedTagging {
    FailedTagging {
        unreadable,
        crashed,
    }
}

/// 空闲时打不上标的图。
fn failures(status: &TaggingStatus) -> Option<FailedTagging> {
    match status {
        TaggingStatus::Idle { failed, .. } => Some(*failed),
        _ => None,
    }
}

#[test]
fn crash_at_the_limit_reports_a_rejected_failure_write() {
    rejected_failure_write(|f| f.fake.crash_on(&f.original(0), 1));
}

#[test]
fn bad_image_reports_a_rejected_failure_write() {
    rejected_failure_write(|f| f.fake.bad_image(&f.original(0), "decode"));
}

fn rejected_failure_write(inject: impl FnOnce(&Fixture)) {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    inject(&f);
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let source = FactSource::model(&spec.source);
    f.prepare(&spec);
    let mut config = f.config(vec![spec]);
    config.max_crashes_per_image = 1;
    config.retry_delay = Duration::from_secs(60);
    let db = rusqlite::Connection::open(f.dir.path().join("lib/library.sqlite")).unwrap();
    db.execute_batch(
        "CREATE TRIGGER reject_failure BEFORE INSERT ON tagging_state
         WHEN NEW.status = 'failed' BEGIN SELECT RAISE(ABORT, 'rollback'); END;",
    )
    .unwrap();
    let tagging = f.start(config);
    let status = wait_for(&tagging, "write error", |s| {
        matches!(s, TaggingStatus::Failed { .. })
    });
    assert!(
        matches!(&status, TaggingStatus::Failed { reason }
            if matches!(reason.kind, ErrorKind::TaggingWriteFailed { .. })),
        "{status:?}"
    );
    assert_eq!(f.library.count_images_to_tag(&source).unwrap(), 1);
    let counts = f.library.count_failed_tagging(&source).unwrap();
    assert_eq!(counts, failed(0, 0));
    assert_eq!(f.fake.live_sessions(), 0);
    f.fake.fix_image(&f.original(0));
    tagging.wake();
    assert!(matches!(
        idle(&tagging),
        TaggingStatus::Idle { tagged: 1, .. }
    ));
}

#[test]
fn a_crashed_session_is_restarted_and_the_image_is_tagged() {
    let f = Fixture::new(2);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.crash_on(&f.original(1), 1);
    f.fake
        .set_output(&f.original(1), vec![raw("blue_eyes", 0, 0.8)]);
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let tagging = f.start(f.config(vec![spec]));
    tagging.download();
    idle(&tagging);

    assert_eq!(f.fake.started().len(), 2, "崩溃后重启了一次会话");
    assert_eq!(f.fake.live_sessions(), 0);
    let names: Vec<_> = tags_of(&f.library, &f.ids[1])
        .into_iter()
        .map(|t| t.1)
        .collect();
    assert_eq!(names, vec!["blue eyes"]);
}

#[test]
fn images_that_cannot_be_tagged_are_counted_and_crashes_are_retried_on_the_next_start() {
    let f = Fixture::new(3);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.crash_on(&f.original(1), u32::MAX);
    f.fake.bad_image(&f.original(2), "无法解码");
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let tagging = f.start(f.config(vec![spec]));
    tagging.download();
    let status = idle(&tagging);

    let last = completion(&tagging);
    assert!(last.partial);
    let tagged: Vec<_> = f.fake.tagged().into_iter().map(|t| t.0).collect();
    assert_eq!(last.count, 1);
    assert_eq!(tagged, vec![f.original(0)], "其余的图照常打完");
    assert_eq!(
        failures(&status),
        Some(failed(1, 1)),
        "两张没打上标的图分两类计数，不算打完"
    );

    // 下次启动：崩溃导致的那张重试一次（这次不再崩溃就能打上），无法解码的不重试。
    drop(tagging);
    f.fake.crash_on(&f.original(1), 0);
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let tagging = f.start(f.config(vec![spec]));
    let status = idle(&tagging);
    let last = completion(&tagging);
    assert!(last.partial);
    let tagged: Vec<_> = f.fake.tagged().into_iter().map(|t| t.0).collect();
    assert_eq!(tagged, vec![f.original(0), f.original(1)]);
    assert_eq!(failures(&status), Some(failed(1, 0)));
}

#[test]
fn an_image_that_still_crashes_after_the_restart_is_recorded_again_and_not_retried_in_a_loop() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.crash_on(&f.original(0), u32::MAX);
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let tagging = f.start(f.config(vec![spec]));
    tagging.download();
    idle(&tagging);
    drop(tagging);

    let before = f.fake.started().len();
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let tagging = f.start(f.config(vec![spec]));
    let status = idle(&tagging);
    assert_eq!(failures(&status), Some(failed(0, 1)));
    let restarted = f.fake.started().len() - before;
    assert_eq!(restarted, 2, "重试的这一轮仍按崩溃次数上限放弃");
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(
        f.fake.started().len() - before,
        restarted,
        "同一次运行里不再重试"
    );
}

#[test]
fn retrying_failed_images_tags_them_again_once() {
    let f = Fixture::new(2);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.crash_on(&f.original(0), 2);
    f.fake.bad_image(&f.original(1), "无法解码");
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let tagging = f.start(f.config(vec![spec]));
    tagging.download();
    assert_eq!(failures(&idle(&tagging)), Some(failed(1, 1)));

    f.fake.fix_image(&f.original(1));
    tagging.retry_failed();
    let status = wait_for(&tagging, "重试完成", |s| {
        failures(s) == Some(failed(0, 0))
    });
    let mut tagged: Vec<_> = f.fake.tagged().into_iter().map(|t| t.0).collect();
    tagged.sort();
    let mut expected = vec![f.original(0), f.original(1)];
    expected.sort();
    assert_eq!(tagged, expected, "{status:?}");
}

#[test]
fn retrying_an_image_that_still_cannot_be_decoded_records_it_again() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.bad_image(&f.original(0), "无法解码");
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let source = FactSource::model(&spec.source);
    let tagging = f.start(f.config(vec![spec]));
    tagging.download();
    assert_eq!(failures(&idle(&tagging)), Some(failed(1, 0)));
    assert_eq!(
        f.library.count_failed_tagging(&source).unwrap(),
        failed(1, 0)
    );
    assert_eq!(f.library.count_images_to_tag(&source).unwrap(), 0);

    tagging.retry_failed();
    // 重试会再开一个会话；等到它才算真的重试过，不把重试前的 Idle 当成结果。
    wait_for(&tagging, "重试", |_| f.fake.started().len() == 2);
    let status = idle(&tagging);
    assert_eq!(failures(&status), Some(failed(1, 0)));
    assert!(f.fake.tagged().is_empty());
}

/// 一个可以拔掉再插回的库。
struct Pluggable {
    library: Arc<Library>,
    plugged: AtomicBool,
    registry_down: AtomicBool,
}

impl TaggingLibraries for Pluggable {
    type Error = kinshoko_core::DeviceLibraryError;

    fn library_ids(&self) -> Result<Vec<String>, Self::Error> {
        if self.registry_down.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(kinshoko_core::DeviceLibraryError::UnknownLibrary);
        }
        Ok(vec![self.library.info().id.clone()])
    }

    fn writer(&self, library_id: &str) -> Result<Arc<Library>, Self::Error> {
        if self.plugged.load(std::sync::atomic::Ordering::SeqCst) {
            vec![self.library.clone()].writer(library_id)
        } else {
            Err(kinshoko_core::DeviceLibraryError::UnknownLibrary)
        }
    }
}

// 画师要求重试时库暂时打不开：要求记着，库回来后照常重试（#475 评审）。
#[test]
fn a_retry_asked_while_the_library_is_unavailable_runs_once_it_is_back() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.bad_image(&f.original(0), "无法解码");
    let libraries = Arc::new(Pluggable {
        library: f.library.clone(),
        plugged: AtomicBool::new(true),
        registry_down: AtomicBool::new(false),
    });
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let tagging = Tagging::start(
        libraries.clone(),
        Arc::new(f.fake.clone()),
        f.config(vec![spec]),
    );
    tagging.download();
    assert_eq!(failures(&idle(&tagging)), Some(failed(1, 0)));

    libraries
        .plugged
        .store(false, std::sync::atomic::Ordering::SeqCst);
    f.fake.fix_image(&f.original(0));
    tagging.retry_failed();
    std::thread::sleep(Duration::from_millis(100));
    libraries
        .plugged
        .store(true, std::sync::atomic::Ordering::SeqCst);
    // 拔掉时这个库算“数不出来”（unknown），失败张数看不到；插回后要是 0 张才是真重试了。
    wait_for(&tagging, "库回来后重试", |s| {
        matches!(s, TaggingStatus::Idle { unknown: 0, .. }) && failures(s) == Some(failed(0, 0))
    });
    assert_eq!(f.fake.tagged().len(), 1);
}

#[test]
fn a_reserved_image_counts_only_after_the_move_releases_it() {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    let db = rusqlite::Connection::open(f.dir.path().join("lib/library.sqlite")).unwrap();
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let gate = kinshoko_core::PublicationGate::default();
    let mut config = f.config(vec![spec]);
    config.publication_gate = Some(gate.clone());
    let t = f.start(config);
    let input = t.begin_input();
    let held = gate.lock();
    t.download();
    wait_for(&t, "inference", |_| !f.fake.tagged().is_empty());
    db.execute(
        "INSERT INTO capture_move VALUES ('op','source','prepared','p',?1,'sha','{}',0)",
        [&f.ids[0]],
    )
    .unwrap();
    drop(held);
    assert!(matches!(idle(&t), TaggingStatus::Idle { tagged: 0, .. }));
    assert_eq!(t.snapshot().feedback.unwrap().wave.unwrap().tagged, 0);
    db.execute("DELETE FROM capture_move", []).unwrap();
    drop(input);
    assert_eq!(completion(&t).count, 1);
}

#[test]
fn an_image_deleted_while_inference_waits_to_publish_is_not_counted() {
    use kinshoko_core::{PublicationGate, library::ImageEdit, reference_groups::ReferenceGroups};
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let mut config = f.config(vec![spec]);
    let gate = PublicationGate::default();
    config.publication_gate = Some(gate.clone());
    let t = f.start(config);
    let held = gate.lock();
    t.download();
    wait_for(&t, "inference", |_| !f.fake.tagged().is_empty());
    let groups = ReferenceGroups::open(&f.dir.path().join("groups")).unwrap();
    f.library.edit(&f.ids, &[ImageEdit::Delete]).unwrap();
    let preview = f.library.preview_permanent_delete(&f.ids, &groups).unwrap();
    f.library
        .permanent_delete(&f.ids, &preview.token, &groups)
        .unwrap();
    drop(held);
    assert!(matches!(idle(&t), TaggingStatus::Idle { tagged: 0, .. }));
    wait_for(&t, "no completion", |_| {
        t.wake();
        t.snapshot().feedback.unwrap().wave.is_none()
    });
    assert!(t.snapshot().feedback.unwrap().last.is_none());
}

#[test]
fn failed_registry_reads_cannot_close_a_wave_or_consume_a_retry() {
    use std::sync::atomic::Ordering::SeqCst;
    let f = Fixture::new(2);
    f.fake.set_gpu(Some(GPU_BUDGET));
    f.fake.bad_image(&f.original(0), "bad");
    let libraries = Arc::new(Pluggable {
        library: f.library.clone(),
        plugged: AtomicBool::new(true),
        registry_down: AtomicBool::new(false),
    });
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let mut config = f.config(vec![spec]);
    config.poll_interval = Duration::from_millis(10);
    let (t, input) = Tagging::start_with_input(libraries.clone(), Arc::new(f.fake.clone()), config);
    t.download();
    assert_eq!(failures(&idle(&t)), Some(failed(1, 0)));
    libraries.registry_down.store(true, SeqCst);
    drop(input);
    f.fake.fix_image(&f.original(0));
    t.retry_failed();
    std::thread::sleep(Duration::from_millis(100));
    assert!(t.snapshot().feedback.unwrap().last.is_none());
    libraries.registry_down.store(false, SeqCst);
    let last = completion(&t);
    assert_eq!((last.count, last.partial), (2, false));
}
