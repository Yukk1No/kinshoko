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
fn switching_device_interrupts_only_the_previous_download() {
    let tagging = idle_tagging();
    tagging.shared.control().preferred = Some(Device::DirectMl);
    tagging.download();
    tagging.set_device(Some(Device::DirectMl));
    assert!(!tagging.shared.cancel.load(Ordering::Relaxed));
    assert!(tagging.shared.control().download);
    tagging.set_device(Some(Device::Cpu));
    assert!(tagging.shared.cancel.load(Ordering::Relaxed));
    assert!(!tagging.shared.control().download);
}
