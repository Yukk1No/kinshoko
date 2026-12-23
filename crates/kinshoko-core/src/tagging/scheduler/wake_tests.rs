//! 叫醒后台线程：先后由用例排定，只在失败时才等到超时。
use std::sync::mpsc;

use super::*;

/// 远在用例之外：靠超时醒来就算叫醒丢了。
const FAR: Duration = Duration::from_secs(3600);
const PATIENCE: Duration = Duration::from_secs(30);

/// 一个入口：失败时报的名字与怎样调用。
type Entry = (&'static str, fn(&Tagging));

/// 没有后台线程的调度，由用例扮演它。
fn idle_tagging() -> Tagging {
    Tagging {
        shared: Arc::default(),
        thread: None,
    }
}

/// `wait` 不等到 [`FAR`] 就返回。
fn returns_at_once(tagging: &Tagging, what: &str, wait: impl FnOnce(&Shared) + Send + 'static) {
    let shared = tagging.shared.clone();
    let (done, finished) = mpsc::channel();
    std::thread::spawn(move || {
        wait(&shared);
        let _ = done.send(());
    });
    assert!(finished.recv_timeout(PATIENCE).is_ok(), "{what}：叫醒丢了");
}

/// 每个会叫醒后台线程的入口都算数：这一轮已经开始、还没睡下时调用，接下来那次睡眠立即返回。
#[test]
fn every_wake_before_the_sleep_ends_it() {
    let calls: [Entry; 9] = [
        ("wake", Tagging::wake),
        ("download", Tagging::download),
        ("cancel_download", Tagging::cancel_download),
        ("pause", Tagging::pause),
        ("resume", Tagging::resume),
        ("set_device", |t| t.set_device(Some(Device::Cpu))),
        ("retry_failed", Tagging::retry_failed),
        ("prefer", |t| t.prefer("a")),
        ("输入结束", |t| drop(t.begin_input())),
    ];
    for (what, call) in calls {
        let tagging = idle_tagging();
        tagging.shared.begin_pass();
        call(&tagging);
        returns_at_once(&tagging, what, |shared| shared.sleep(FAR));
    }
}

/// 暂停着等待时，恢复或停止赶在等待之前也算数。
#[test]
fn a_resume_or_stop_before_the_paused_wait_ends_it() {
    let calls: [Entry; 2] = [
        ("恢复", Tagging::resume),
        ("停止", |t| t.shared.interrupt(|c| c.stop = true)),
    ];
    for (what, call) in calls {
        let tagging = idle_tagging();
        tagging.pause();
        assert_eq!(tagging.shared.begin_pass(), (false, true));
        call(&tagging);
        returns_at_once(&tagging, what, Shared::wait_while_paused);
    }
}

/// 一次叫醒只抵一轮：新一轮开始后没有人再叫，就照常睡满。
#[test]
fn a_wake_is_spent_by_the_pass_that_follows_it() {
    let tagging = idle_tagging();
    tagging.wake();
    tagging.shared.begin_pass();
    let (started, nap) = (std::time::Instant::now(), Duration::from_millis(50));
    tagging.shared.sleep(nap);
    assert!(started.elapsed() >= nap);
}

/// 两个线程抢着跑：每轮读完就睡，对方读到回应立即再叫，叫醒会落在睡下前后的任意位置。
/// 丢一次就停在那一轮。
#[test]
fn no_wake_is_lost_while_the_worker_keeps_falling_asleep() {
    const ROUNDS: u32 = 20_000;
    let tagging = idle_tagging();
    let shared = tagging.shared.clone();
    let (seen, answers) = mpsc::channel();
    let worker = std::thread::spawn(move || {
        loop {
            let (stop, _) = shared.begin_pass();
            // 借“正在整理的资料库”传这一轮的编号。
            let round = shared.control().library.take();
            if let Some(round) = round {
                seen.send(round).unwrap();
            }
            if stop {
                return;
            }
            shared.sleep(FAR);
        }
    });
    for round in 0..ROUNDS {
        let round = round.to_string();
        tagging.prefer(&round);
        let answer = answers.recv_timeout(PATIENCE);
        assert_eq!(answer.as_ref(), Ok(&round), "第 {round} 次叫醒丢了");
    }
    drop(tagging);
    worker.join().unwrap();
}

#[test]
fn idle_backoff_steps_exponentially_to_60s_cap_and_resets() {
    let base = Duration::from_secs(1);
    let mut backoff = IdleBackoff::default();
    let mut delays = Vec::new();
    for _ in 0..8 {
        delays.push(backoff.delay(base));
        backoff.advance(base);
    }
    assert_eq!(
        delays,
        vec![
            Duration::from_secs(1),
            Duration::from_secs(2),
            Duration::from_secs(4),
            Duration::from_secs(8),
            Duration::from_secs(16),
            Duration::from_secs(32),
            Duration::from_secs(60),
            Duration::from_secs(60),
        ]
    );
    backoff.reset();
    assert_eq!(backoff.delay(base), Duration::from_secs(1));
}

#[test]
fn every_wake_entry_advances_wake_seq_to_reset_backoff() {
    let calls: [Entry; 6] = [
        ("wake", Tagging::wake),
        ("prefer", |t| t.prefer("a")),
        ("retry_failed", Tagging::retry_failed),
        ("resume", Tagging::resume),
        ("set_device", |t| t.set_device(Some(Device::Cpu))),
        ("input_drop", |t| drop(t.begin_input())),
    ];
    for (what, call) in calls {
        let tagging = idle_tagging();
        let before = tagging.shared.control().wake_seq;
        call(&tagging);
        let after = tagging.shared.control().wake_seq;
        assert!(
            after > before,
            "{what}: expected wake_seq to advance (before={before}, after={after})"
        );
    }
}

#[test]
fn wait_for_change_blocks_until_status_changes_and_returns_none_on_stop() {
    let tagging = Arc::new(idle_tagging());
    let mut seen = None;
    let initial = tagging
        .wait_for_change(&mut seen)
        .expect("initial snapshot");
    assert_eq!(initial.status, TaggingStatus::Starting { device: None });

    let (tx, rx) = mpsc::channel();
    let waiter = {
        let tagging = tagging.clone();
        std::thread::spawn(move || {
            let next = tagging.wait_for_change(&mut seen);
            let _ = tx.send(next);
            let stopped = tagging.wait_for_change(&mut seen);
            let _ = tx.send(stopped);
        })
    };

    // No spurious wakeup while idle.
    assert!(
        rx.recv_timeout(Duration::from_millis(60)).is_err(),
        "wait_for_change woke without any status change"
    );

    let started = std::time::Instant::now();
    tagging.shared.set(TaggingStatus::Paused);
    let next = rx
        .recv_timeout(Duration::from_secs(2))
        .expect("status change delivered")
        .expect("snapshot before stop");
    assert_eq!(next.status, TaggingStatus::Paused);
    assert!(
        started.elapsed() < Duration::from_millis(100),
        "status change took {:?}",
        started.elapsed()
    );

    tagging.stop();
    let stopped = rx
        .recv_timeout(Duration::from_secs(2))
        .expect("stop notification delivered");
    assert!(stopped.is_none(), "expected None after stop");
    waiter.join().unwrap();
}

#[test]
fn idle_worker_backs_off_and_wakes_within_100ms_on_import() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct CountingLibraries {
        library: Arc<Library>,
        writer_calls: AtomicUsize,
    }

    impl TaggingLibraries for CountingLibraries {
        type Error = crate::DeviceLibraryError;

        fn library_ids(&self) -> Result<Vec<String>, Self::Error> {
            Ok(vec![self.library.info().id.clone()])
        }

        fn writer(&self, library_id: &str) -> Result<Arc<Library>, Self::Error> {
            self.writer_calls.fetch_add(1, Ordering::Relaxed);
            if self.library.info().id == library_id {
                Ok(self.library.clone())
            } else {
                Err(crate::DeviceLibraryError::UnknownLibrary)
            }
        }
    }

    let dir = tempfile::tempdir().unwrap();
    let library = Arc::new(Library::create(&dir.path().join("lib"), "test").unwrap());
    let mut spec = catalog().remove(0);
    spec.device = Device::Cpu;
    spec.ram_need = 0;
    spec.chunking = None;
    spec.size = 0;
    spec.tags_sha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855".into();
    let model_dir = dir.path().join(&spec.key);
    std::fs::create_dir_all(&model_dir).unwrap();
    std::fs::write(model_dir.join("model.onnx"), []).unwrap();
    std::fs::write(model_dir.join("model.onnx.verified"), &spec.sha256).unwrap();
    std::fs::write(model_dir.join("selected_tags.csv"), []).unwrap();

    let mut config = TaggingConfig::new(dir.path().to_path_buf(), vec![spec]);
    config.poll_interval = Duration::from_millis(20);
    config.quiet_period = Duration::from_millis(40);

    let libraries = Arc::new(CountingLibraries {
        library: library.clone(),
        writer_calls: AtomicUsize::new(0),
    });
    let tagging = Tagging::start(
        libraries.clone(),
        Arc::new(crate::tagging::InMemoryTagger::new()),
        config,
    );

    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while !matches!(tagging.status(), TaggingStatus::Idle { .. }) {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }

    // Let backoff ramp up; over 400ms with 20ms base, fixed polling would call writer ~20 times,
    // whereas exponential backoff (20 -> 40 -> 80 -> 160 -> 320ms) calls it <= 6 times.
    let before = libraries.writer_calls.load(Ordering::Relaxed);
    std::thread::sleep(Duration::from_millis(400));
    let idle_calls = libraries.writer_calls.load(Ordering::Relaxed) - before;
    assert!(
        idle_calls <= 6,
        "expected backed-off idle writer calls <= 6 over 400ms, got {idle_calls}"
    );

    // Import an image during backoff and wake: worker must wake and tag within 100ms,
    // and wave completion must fire after quiet_period (40ms) without waiting for 60s cap.
    let img_path = dir.path().join("new.png");
    image::RgbaImage::new(4, 4).save(&img_path).unwrap();
    library
        .import(crate::library::ImportSource {
            paths: vec![img_path],
        })
        .wait();

    let wake_at = std::time::Instant::now();
    tagging.wake();
    let tag_deadline = wake_at + Duration::from_secs(2);
    while !matches!(tagging.status(), TaggingStatus::Idle { tagged: 1, .. }) {
        assert!(std::time::Instant::now() < tag_deadline);
        std::thread::sleep(Duration::from_millis(2));
    }
    let tagged_elapsed = wake_at.elapsed();
    assert!(
        tagged_elapsed < Duration::from_millis(100),
        "expected wake + tag within 100ms, took {tagged_elapsed:?}"
    );

    // Wait for wave completion after quiet_period (40ms) without calling wake().
    let completion_deadline = std::time::Instant::now() + Duration::from_secs(2);
    loop {
        if let Some(feedback) = tagging.snapshot().feedback
            && feedback.wave.is_none()
            && let Some(last) = feedback.last
        {
            assert_eq!(last.count, 1);
            break;
        }
        assert!(
            std::time::Instant::now() < completion_deadline,
            "wave completion did not fire after quiet_period"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
}
