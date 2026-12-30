//! 全设备一个打标调度覆盖所有资料库（ADR-0008 修订，#414）：不靠叫醒也会打到非优先库、合计状态、
//! 同一时间一个会话、优先库切换与暂停。

use super::*;
use kinshoko_core::DeviceLibraryError;
use kinshoko_core::library::{FactSource, FailedTagging};
use kinshoko_core::tagging::{
    DeviceInfo, PreparedModel, SessionStopper, TagFailure, Tagger, TaggerSession, TaggingLibraries,
};
use std::sync::mpsc;

/// 夹具的库 A 之外再建一个库 B（同一临时目录下）。
fn second_library(f: &Fixture) -> Arc<Library> {
    let library = Arc::new(Library::create(&f.dir.path().join("lib-b"), "库 B").unwrap());
    library.set_safe_mode(false);
    library
}

fn start_with(
    f: &Fixture,
    libraries: Arc<impl TaggingLibraries + 'static>,
    poll: Duration,
) -> Tagging {
    f.fake.set_gpu(Some(GPU_BUDGET));
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    f.prepare(&spec);
    let mut config = f.config(vec![spec]);
    config.poll_interval = poll;
    Tagging::start(libraries, Arc::new(f.fake.clone()), config)
}

/// 假 tagger 打过的图里，属于 `library` 的有几张。
fn tagged_in(f: &Fixture, library: &Library) -> usize {
    let root = &library.info().root;
    f.fake
        .tagged()
        .iter()
        .filter(|(path, _)| path.starts_with(root))
        .count()
}

#[test]
fn images_saved_to_a_library_that_is_not_preferred_are_tagged_without_waking() {
    let f = Fixture::new(1);
    let b = second_library(&f);
    let tagging = start_with(
        &f,
        Arc::new(vec![f.library.clone(), b.clone()]),
        Duration::from_millis(300),
    );
    tagging.prefer(&f.library.info().id);
    idle(&tagging);
    assert_eq!(tagged_in(&f, &f.library), 1);

    // 像订阅那样直接写进 B：不叫醒调度器，也不把 B 设为优先。导入还没返回时图已经能被拉到，
    // 所以假输出要在导入前设好。
    f.fake.set_default_output(vec![raw("long_hair", 0, 0.5)]);
    let saved = import_into(&f.dir, &b, 100..102);
    wait_for(&tagging, "B 的图打上标", |_| tagged_in(&f, &b) == 2);
    idle(&tagging);
    let names: Vec<_> = tags_of(&b, &saved[0]).into_iter().map(|t| t.1).collect();
    assert_eq!(names, vec!["long hair"]);
}

#[test]
fn status_is_not_all_done_until_every_library_is_tagged() {
    let f = Fixture::new(2);
    let b = second_library(&f);
    import_into(&f.dir, &b, 100..103);
    f.fake.hold_after(0);
    let tagging = start_with(
        &f,
        Arc::new(vec![f.library.clone(), b.clone()]),
        Duration::from_secs(60),
    );

    let status = wait_for(&tagging, "开始打标", |s| {
        matches!(s, TaggingStatus::Running { .. })
    });
    let TaggingStatus::Running { remaining, .. } = status else {
        unreachable!()
    };
    assert_eq!(remaining, 5, "两个库合计");
    f.fake.release();
    let status = idle(&tagging);
    assert_eq!(
        (tagged_in(&f, &f.library), tagged_in(&f, &b)),
        (2, 3),
        "两个库都打完才报全部完成"
    );
    assert!(matches!(status, TaggingStatus::Idle { unknown: 0, .. }));
}

/// 登记了一个暂时打不开的库（例如移动盘拔掉了）。
struct WithUnavailable {
    libraries: Vec<Arc<Library>>,
}

impl TaggingLibraries for WithUnavailable {
    type Error = DeviceLibraryError;

    fn library_ids(&self) -> Result<Vec<String>, Self::Error> {
        let mut ids = vec!["unplugged".to_owned()];
        ids.extend(self.libraries.library_ids()?);
        Ok(ids)
    }

    fn writer(&self, library_id: &str) -> Result<Arc<Library>, DeviceLibraryError> {
        self.libraries.writer(library_id)
    }
}

#[test]
fn an_unavailable_library_is_skipped_and_keeps_the_status_from_reporting_all_done() {
    let f = Fixture::new(2);
    let tagging = start_with(
        &f,
        Arc::new(WithUnavailable {
            libraries: vec![f.library.clone()],
        }),
        Duration::from_millis(20),
    );
    let status = idle(&tagging);
    let last = completion(&tagging);
    assert_eq!((last.count, last.partial), (2, true));
    assert_eq!(tagged_in(&f, &f.library), 2, "打不开的库不挡住其他库");
    assert!(
        matches!(status, TaggingStatus::Idle { unknown: 1, .. }),
        "{status:?}"
    );
}

#[test]
fn an_unavailable_library_does_not_hide_the_progress_of_the_others() {
    let f = Fixture::new(4);
    f.fake.hold_after(1);
    let tagging = start_with(
        &f,
        Arc::new(WithUnavailable {
            libraries: vec![f.library.clone()],
        }),
        Duration::from_millis(20),
    );
    wait_for(&tagging, "打第二张", |s| {
        matches!(s, TaggingStatus::Running { tagged: 1, .. })
    });
    let wave = tagging.snapshot().feedback.unwrap().wave.unwrap();
    assert_eq!((wave.tagged, wave.progress), (1, Some(0.25)));
    f.fake.release();
    assert!(completion(&tagging).partial, "打不开的库仍算没有全部处理");
}

#[test]
fn progress_follows_the_known_total_while_input_is_still_open() {
    let f = Fixture::new(4);
    f.fake.hold_after(1);
    let tagging = start_with(
        &f,
        Arc::new(vec![f.library.clone()]),
        Duration::from_millis(20),
    );
    let input = tagging.begin_input();
    let at = |tagged: u32| {
        wait_for(
            &tagging,
            "停在下一张",
            |s| matches!(s, TaggingStatus::Running { tagged: n, .. } if *n == tagged),
        );
        tagging.snapshot().feedback.unwrap().wave.unwrap()
    };
    let wave = at(1);
    assert_eq!((wave.input_open, wave.progress), (true, Some(0.25)));

    // 收图途中又进来 12 张：下一批重新数，比例跟着变小（4 / 16），不停在旧总数上。
    f.import(4..16);
    f.fake.hold_after(4);
    assert_eq!(at(4).progress, Some(0.25));
    // 另一次收图开始时不丢掉已知的总数。
    let other = tagging.begin_input();
    assert_eq!(at(4).progress, Some(0.25));

    // 收图刚结束：还没重新数过，旧总数不能当作最终的。
    drop((input, other));
    let wave = at(4);
    assert_eq!((wave.input_open, wave.progress), (false, None));
    f.fake.release();
    assert_eq!(completion(&tagging).count, 16);
}

#[test]
fn one_session_at_a_time_and_the_next_batch_comes_from_the_preferred_library() {
    // 一批 16 张：A 有 20 张，打 A 的第一批时（停在第一张上）换成优先 B，B 的图接在这一批后面。
    let f = Fixture::new(20);
    let b = second_library(&f);
    import_into(&f.dir, &b, 100..102);
    f.fake.set_delay(Duration::from_millis(20));
    f.fake.hold_after(0);
    let tagging = start_with(
        &f,
        Arc::new(vec![f.library.clone(), b.clone()]),
        Duration::from_secs(60),
    );
    tagging.prefer(&f.library.info().id);
    wait_for(&tagging, "开始打 A", |s| {
        matches!(s, TaggingStatus::Running { .. })
    });
    assert_eq!(tagging.tagging_library(), Some(f.library.info().id.clone()));
    tagging.prefer(&b.info().id);
    f.fake.release();

    let mut most = 0;
    while !matches!(tagging.status(), TaggingStatus::Idle { .. }) {
        most = most.max(f.fake.live_sessions());
        std::thread::sleep(Duration::from_millis(2));
    }
    assert!(most <= 1, "同一时间只有一个打标会话");
    assert_eq!(f.fake.started().len(), 1, "换库不重开会话");

    let root = &b.info().root;
    let order: Vec<bool> = f
        .fake
        .tagged()
        .iter()
        .map(|(path, _)| path.starts_with(root))
        .collect();
    assert_eq!(completion(&tagging).count, 22);
    assert_eq!(order.len(), 22);
    assert!(order[..16].iter().all(|in_b| !in_b), "手上这一批不打断");
    assert!(order[16..18].iter().all(|in_b| *in_b), "下一批从优先库取");
    assert!(order[18..].iter().all(|in_b| !in_b));
}

#[test]
fn pausing_survives_a_change_of_preferred_library() {
    let f = Fixture::new(3);
    let b = second_library(&f);
    import_into(&f.dir, &b, 100..102);
    f.fake.hold_after(1);
    let tagging = start_with(
        &f,
        Arc::new(vec![f.library.clone(), b.clone()]),
        Duration::from_millis(20),
    );
    wait_for(&tagging, "打第二张", |s| {
        matches!(s, TaggingStatus::Running { done: 1, .. })
    });
    tagging.pause();
    wait_for(&tagging, "暂停", |s| matches!(s, TaggingStatus::Paused));
    f.fake.release();

    tagging.prefer(&b.info().id);
    std::thread::sleep(Duration::from_millis(200));
    assert!(matches!(tagging.status(), TaggingStatus::Paused));
    assert_eq!(f.fake.tagged().len(), 1, "换了优先库仍暂停");

    tagging.resume();
    idle(&tagging);
    assert_eq!((tagged_in(&f, &f.library), tagged_in(&f, &b)), (3, 2));
}

/// 可以取消登记的库（像本设备的登记表那样）。
struct Registry(std::sync::Mutex<Vec<Arc<Library>>>);

impl TaggingLibraries for Registry {
    type Error = DeviceLibraryError;

    fn library_ids(&self) -> Result<Vec<String>, Self::Error> {
        self.0.lock().unwrap().library_ids()
    }

    fn writer(&self, library_id: &str) -> Result<Arc<Library>, DeviceLibraryError> {
        self.0.lock().unwrap().writer(library_id)
    }
}

// The child has already sent its reply. Stopping it cannot retract that reply.
#[derive(Clone)]
struct LateReply(InMemoryTagger, mpsc::Sender<mpsc::Sender<TagFailure>>);

impl Tagger for LateReply {
    fn probe(&self) -> DeviceInfo {
        self.0.probe()
    }

    fn start(
        &self,
        _: &PreparedModel,
        _: Device,
        on_stopper: &dyn Fn(SessionStopper),
    ) -> Result<Box<dyn TaggerSession>, TagFailure> {
        on_stopper(Arc::new(|| {}));
        Ok(Box::new(self.clone()))
    }
}

impl TaggerSession for LateReply {
    fn tag(&mut self, _: &std::path::Path) -> Result<Vec<RawTag>, TagFailure> {
        let (send, reply) = mpsc::channel();
        self.1.send(send).unwrap();
        Err(reply.recv_timeout(Duration::from_secs(10)).unwrap())
    }
}

fn discard_late_failure(failure: TagFailure, pause: bool) {
    let f = Fixture::new(1);
    f.fake.set_gpu(Some(GPU_BUDGET));
    let spec = f.server.publish("gpu", Device::DirectMl, b"model");
    let source = FactSource::model(&spec.source);
    let mut config = f.config(vec![spec]);
    config.max_crashes_per_image = 1;
    let gate = kinshoko_core::PublicationGate::default();
    config.publication_gate = Some(gate.clone());
    let registry = Arc::new(Registry(std::sync::Mutex::new(vec![f.library.clone()])));
    let (started, requests) = mpsc::channel();
    let tagging = Tagging::start(
        registry.clone(),
        Arc::new(LateReply(f.fake.clone(), started)),
        config,
    );
    tagging.download();
    let reply = requests.recv_timeout(Duration::from_secs(10)).unwrap();
    if pause {
        tagging.pause();
        reply.send(failure).unwrap();
        wait_for(&tagging, "paused", |s| matches!(s, TaggingStatus::Paused));
    } else {
        // Registry removal precedes release(): no interruption flag yet.
        let held = gate.lock();
        registry.0.lock().unwrap().clear();
        reply.send(failure).unwrap();
        drop(held);
        idle(&tagging);
    }
    assert_eq!(
        f.library.count_failed_tagging(&source).unwrap(),
        FailedTagging::default()
    );
    assert_eq!(f.library.count_images_to_tag(&source).unwrap(), 1);
}

#[test]
fn late_bad_image_after_pause_is_discarded() {
    discard_late_failure(TagFailure::BadImage("decode".into()), true);
}

#[test]
fn late_bad_image_after_unregister_is_discarded() {
    discard_late_failure(TagFailure::BadImage("decode".into()), false);
}

#[test]
fn late_crash_after_pause_is_discarded() {
    discard_late_failure(TagFailure::Crashed("crash".into()), true);
}

#[test]
fn late_crash_after_unregister_is_discarded() {
    discard_late_failure(TagFailure::Crashed("crash".into()), false);
}

#[test]
fn unregistering_the_library_being_tagged_stops_its_batch_and_lets_go_of_it() {
    let f = Fixture::new(1);
    let b = second_library(&f);
    import_into(&f.dir, &b, 100..101);
    f.fake
        .set_output(&f.original(0), vec![raw("blue_eyes", 0, 0.9)]);
    // CPU 档一张约 29 秒：取消登记不能等这张打完。
    f.fake.set_delay(Duration::from_secs(30));
    let registry = Arc::new(Registry(std::sync::Mutex::new(vec![
        f.library.clone(),
        b.clone(),
    ])));
    let tagging = start_with(&f, registry.clone(), Duration::from_millis(20));
    tagging.prefer(&f.library.info().id);
    wait_for(&tagging, "开始打 A", |s| {
        matches!(s, TaggingStatus::Running { .. })
    });

    let a_id = f.library.info().id.clone();
    registry.0.lock().unwrap().retain(|l| l.info().id != a_id);
    let started = Instant::now();
    tagging.release(&a_id);
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "不等手上这张打完"
    );
    assert_ne!(tagging.tagging_library(), Some(a_id.clone()), "已放下 A");
    assert!(
        tags_of(&f.library, &f.ids[0]).is_empty(),
        "取消登记后不再写进 A"
    );

    // 其余的库照常打（放下 A 后可能已经按 30 秒开始打 B 的那张，缩短耗时后它随之打完）。
    f.fake.set_delay(Duration::ZERO);
    wait_for(&tagging, "打 B", |_| tagged_in(&f, &b) == 1);
}

// The second writer is visited after the first library has already been counted.
#[test]
fn last_page_arriving_inside_a_verification_scan_invalidates_that_scan() {
    struct DuringScan {
        libraries: Vec<Arc<Library>>,
        hook: std::sync::Mutex<Option<Box<dyn FnOnce() + Send>>>,
    }
    impl TaggingLibraries for DuringScan {
        type Error = DeviceLibraryError;
        fn library_ids(&self) -> Result<Vec<String>, Self::Error> {
            self.libraries.library_ids()
        }
        fn writer(&self, id: &str) -> Result<Arc<Library>, Self::Error> {
            if id == self.libraries[1].info().id {
                let hook = self.hook.lock().unwrap().take();
                if let Some(run) = hook {
                    run();
                }
            }
            self.libraries.writer(id)
        }
    }
    let f = Arc::new(Fixture::new(1));
    let libraries = Arc::new(DuringScan {
        libraries: vec![f.library.clone(), second_library(&f)],
        hook: Default::default(),
    });
    let t = Arc::new(start_with(&f, libraries.clone(), Duration::from_secs(60)));
    idle(&t);
    let id = t.snapshot().feedback.unwrap().wave.unwrap().id;
    std::thread::sleep(Duration::from_millis(60));
    let weak = Arc::downgrade(&t);
    // Keep the model and library directories alive through the verification pass.
    let input = Arc::clone(&f);
    *libraries.hook.lock().unwrap() = Some(Box::new(move || {
        let _page = weak.upgrade().unwrap().begin_input();
        input.import(8..9);
    }));
    let last = completion(&t);
    assert_eq!((last.id, last.count), (id, 2));
}

#[test]
fn empty_checks_are_silent_and_the_same_content_counts_once_per_library() {
    let f = Fixture::new(0);
    let b = second_library(&f);
    let t = start_with(
        &f,
        Arc::new(vec![f.library.clone(), b.clone()]),
        Duration::from_millis(10),
    );
    idle(&t);
    drop(t.begin_input());
    let empty = t.snapshot();
    std::thread::sleep(Duration::from_millis(80));
    assert_eq!(empty, t.snapshot());
    let feedback = empty.feedback.unwrap();
    assert!(feedback.wave.is_none() && feedback.last.is_none());
    let input = t.begin_input();
    f.import(1..2);
    import_into(&f.dir, &b, 1..2);
    wait_for(&t, "two libraries", |s| {
        matches!(s, TaggingStatus::Idle { tagged: 2, .. })
    });
    let duplicate = f
        .library
        .import(ImportSource {
            paths: vec![f.dir.path().join("in/1.png")],
        })
        .wait();
    assert!(matches!(
        duplicate.items[0].outcome,
        ImportOutcome::Merged { .. }
    ));
    drop(input);
    assert_eq!(completion(&t).count, 2);
    assert_eq!(f.fake.tagged().len(), 2);
}

#[test]
fn batches_and_idle_checks_reuse_counts_until_another_connection_commits() {
    let f = Fixture::new(35);
    let b = second_library(&f);
    let t = start_with(
        &f,
        Arc::new(vec![f.library.clone(), b.clone()]),
        Duration::from_millis(20),
    );
    // Completion requires another verification pass after the quiet period.
    assert_eq!(completion(&t).count, 35);
    assert_eq!(f.library.tagging_count_runs(), (1, 1));
    assert_eq!(b.tagging_count_runs(), (1, 1));

    let db = rusqlite::Connection::open(f.dir.path().join("lib/library.sqlite")).unwrap();
    assert_eq!(
        db.execute("DELETE FROM tagging_state WHERE image_id = ?1", [&f.ids[0]])
            .unwrap(),
        1
    );
    // No wake or input notification from this writer.
    wait_for(&t, "external commit", |s| {
        matches!(s, TaggingStatus::Idle { tagged: 36, .. })
    });
    assert_eq!(f.library.tagging_count_runs(), (2, 2));
    assert_eq!(b.tagging_count_runs(), (1, 1));
}

#[test]
fn a_moved_library_with_the_same_id_does_not_inherit_idle_counts() {
    let f = Fixture::new(0);
    let b = second_library(&f);
    let old = b.info();
    let weak = Arc::downgrade(&b);
    let registry = Arc::new(Registry(std::sync::Mutex::new(vec![b])));
    let t = start_with(&f, registry.clone(), Duration::from_secs(60));
    idle(&t);
    registry.0.lock().unwrap().clear();
    t.release(&old.id);
    assert!(weak.upgrade().is_none());

    let root = f.dir.path().join("moved");
    std::fs::rename(old.root, &root).unwrap();
    let moved = Arc::new(Library::open(&root).unwrap());
    assert_eq!(moved.info().id, old.id);
    import_into(&f.dir, &moved, 1..2);
    registry.0.lock().unwrap().push(moved.clone());
    t.wake();
    wait_for(&t, "moved", |s| {
        matches!(s, TaggingStatus::Idle { tagged: 1, .. })
    });
    assert_eq!(tagged_in(&f, &moved), 1);
    assert_eq!(moved.tagging_count_runs(), (1, 1));
}
