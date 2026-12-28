//! 跑腿线程：替界面线程等时间、等锁。
//!
//! - 只有投递失败或编排重入时才退避重试，普通唤醒由宿主自己投递；
//! - 手势到时：等到 [`super::Orchestra::next_deadline`] 再请界面线程收尾；
//! - 编排的结果：写桌面上的参考组、走应用的关闭流程、写运行日志。

use std::collections::VecDeque;
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{OnceLock, Weak};
use std::time::{Duration, Instant};

use pin_shell::{HookEvent, Key};
use tauri::AppHandle;

use super::diagnostics::{HookDiagnostics, shortcut_name};
use super::inbox::Inbox;
use super::orchestra::Effect;
use crate::desktop::{lock, state};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WatchStep {
    Retry(u32),
    Exhausted,
}

type Retry = Box<dyn Fn(WatchStep) -> bool + Send>;

pub enum Job {
    Barrier(Sender<()>),
    LayoutReady,
    Watch(Retry),
    Hook(HookEvent),
    PumpFailed(Option<Key>, String, Weak<Inbox>),
    /// 最早的手势结束时刻（`None`：没有手势）。
    Deadline(Option<Instant>, Weak<Inbox>),
    Effect(Effect, Option<Weak<std::sync::atomic::AtomicBool>>),
}

static COURIER: OnceLock<Sender<Job>> = OnceLock::new();
const RETRY: Duration = Duration::from_millis(16);

/// 任意线程调用；第一次调用时起跑腿线程。
// 不上界面：输入泵异常只写入运行日志。
pub fn send(app: &AppHandle, job: Job) {
    let tx = COURIER.get_or_init(|| {
        let (tx, rx) = channel();
        let app = app.clone();
        std::thread::Builder::new()
            .name("pin-courier".into())
            .spawn(move || {
                let mut timers = Timers::default();
                let mut diagnostics = HookDiagnostics::default();
                let mut last_pump_warning = [None; 3];
                loop {
                    let now = Instant::now();
                    timers.fire(now);
                    let job = match timers.next() {
                        Some(at) => rx.recv_timeout(at.saturating_duration_since(now)),
                        None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                    };
                    match job {
                        Ok(Job::Barrier(done)) => {
                            let _ = done.send(());
                        }
                        Ok(Job::LayoutReady) => crate::desktop::groups::changed(&app),
                        Ok(Job::Watch(retry)) => timers.watch(retry, Instant::now()),
                        Ok(Job::Deadline(at, inbox)) => {
                            timers.deadline = at.map(|at| (at, inbox));
                        }
                        Ok(Job::Hook(event)) => diagnostics.report(event),
                        Ok(Job::PumpFailed(key, reason, inbox)) => {
                            timers.retries.push_back((Instant::now() + RETRY, inbox));
                            warn_pump(
                                &mut last_pump_warning,
                                "钉图界面线程未能取走输入",
                                key,
                                reason,
                            );
                        }
                        Ok(Job::Effect(effect, owner)) => {
                            let current = match (effect.key(), owner.as_ref()) {
                                (None, _) => true,
                                (Some(key), Some(ticket)) => {
                                    super::current_owner(&app, key, ticket)
                                }
                                _ => false,
                            };
                            if current {
                                apply(&app, effect, owner);
                            }
                        }
                        Err(RecvTimeoutError::Timeout) => {}
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
            })
            .expect("建钉图跑腿线程");
        tx
    });
    let _ = tx.send(job);
}

// Saved effects apply synchronously on this FIFO. Never wait indefinitely on the UI
// thread: an earlier job may itself be waiting for the message loop.
pub(super) fn drain_for_exit() {
    if let Some(tx) = COURIER.get()
        && !drained(tx, Duration::from_secs(1))
    {
        crate::run_log::warn("pin shutdown", "writeback queue did not drain");
    }
}

fn drained(tx: &Sender<Job>, timeout: Duration) -> bool {
    let (done, receipt) = channel();
    tx.send(Job::Barrier(done)).is_ok() && receipt.recv_timeout(timeout).is_ok()
}

#[derive(Default)]
struct Timers {
    closing: Vec<(Instant, u32, Retry)>,
    deadline: Option<(Instant, Weak<Inbox>)>,
    retries: VecDeque<(Instant, Weak<Inbox>)>,
}

impl Timers {
    fn watch(&mut self, retry: Retry, now: Instant) {
        self.closing
            .push((now + Duration::from_millis(125), 0, retry));
    }

    fn next(&self) -> Option<Instant> {
        self.deadline
            .iter()
            .chain(self.retries.front())
            .map(|(at, _)| *at)
            .chain(self.closing.iter().map(|(at, _, _)| *at))
            .min()
    }

    fn fire(&mut self, now: Instant) {
        // Independent of the host FIFO, including rejected or reentrant UI posts.
        self.closing.retain_mut(|(at, attempt, retry)| {
            if *at > now {
                return true;
            }
            if *attempt == 6 {
                retry(WatchStep::Exhausted);
                return false;
            }
            *attempt += 1;
            if !retry(WatchStep::Retry(*attempt)) {
                return false;
            }
            *at = now + Duration::from_millis(125 << *attempt);
            true
        });
        if let Some((at, inbox)) = self.deadline.take_if(|(at, _)| *at <= now)
            && let Some(inbox) = inbox.upgrade()
        {
            inbox.expire(at);
        }
        while self.retries.front().is_some_and(|(at, _)| *at <= now) {
            if let Some((_, inbox)) = self.retries.pop_front()
                && let Some(inbox) = inbox.upgrade()
            {
                inbox.retry();
            }
        }
    }
}

fn warn_pump(
    last: &mut [Option<Instant>; 3],
    site: &'static str,
    key: Option<Key>,
    error: impl std::fmt::Display,
) {
    let last = &mut last[match key {
        Some(Key::Escape) => 0,
        Some(Key::Letter('R')) => 1,
        _ => 2,
    }];
    if last.is_some_and(|at| at.elapsed() < Duration::from_secs(2)) {
        return;
    }
    *last = Some(Instant::now());
    match key {
        Some(key) => {
            crate::run_log::warn(site, format_args!("已接收 {}：{error}", shortcut_name(key)))
        }
        None => crate::run_log::warn(site, error),
    }
}

fn apply(app: &AppHandle, effect: Effect, owner: Option<Weak<std::sync::atomic::AtomicBool>>) {
    match effect {
        Effect::Saved(update) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Saved(update),
        ),
        Effect::Raised(pin) => {
            if lock(&state(app).store).desk().raise_pin(&pin) {
                state(app)
                    .dirty
                    .store(true, std::sync::atomic::Ordering::Relaxed);
            }
        }
        Effect::Shown(pin) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Shown(pin),
        ),
        Effect::CloseRequested(pin, trace, stamp) => {
            if let Some(owner) = owner {
                super::super::request_key_close(app, &pin, trace, stamp, owner);
            }
        }
        Effect::Menu { pin, reveal, keys } => super::super::native_menu(app, pin, reveal, keys),
        Effect::Released(pin) => {
            lock(&state(app).edge).release(&pin);
            if let Some(r) = lock(&state(app).pins).get_mut(&pin) {
                r.click_through = false;
            }
        }
        Effect::Closed(pin) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Closed(pin),
        ),
        Effect::Cancelled(pin) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Failed(pin),
        ),
        Effect::Failed(pin) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Failing(pin),
        ),
        Effect::Warn(site, detail) => crate::run_log::warn(site, detail),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, mpsc};

    use super::*;
    use crate::desktop::pins::native::host::release_check;
    use crate::desktop::pins::native::inbox::Event;

    #[test]
    fn exit_waits_for_a_fifo_receipt_but_not_a_stalled_courier() {
        let (tx, rx) = channel();
        assert!(!drained(&tx, Duration::ZERO));
        let worker = std::thread::spawn(move || {
            for _ in 0..2 {
                let Job::Barrier(done) = rx.recv().unwrap() else {
                    panic!()
                };
                let _ = done.send(());
            }
        });
        assert!(drained(&tx, Duration::from_secs(2)));
        worker.join().unwrap();
    }

    #[test]
    fn teardown_retries_are_independent_and_stop_when_the_owner_retires() {
        let (tx, rx) = mpsc::channel();
        let mut timers = Timers::default();
        let now = Instant::now();
        timers.watch(Box::new(move |_| tx.send(()).is_ok()), now);
        timers.fire(now);
        assert!(rx.try_recv().is_err());
        let first = timers.next().unwrap();
        timers.fire(first);
        rx.try_recv().unwrap();
        let second = timers.next().unwrap();
        assert!(second - first > first - now);
        drop(rx);
        timers.fire(second);
        assert!(timers.next().is_none());
    }

    #[test]
    fn exhaustion_waits_for_the_last_receipt_and_cannot_spin() {
        let (tx, rx) = mpsc::channel();
        let mut timers = Timers::default();
        let mut now = Instant::now();
        timers.watch(Box::new(move |step| tx.send(step).is_ok()), now);
        for n in 1..=6 {
            let next = timers.next().unwrap();
            assert!(next > now);
            now = next;
            timers.fire(now);
            assert_eq!(rx.try_recv().unwrap(), WatchStep::Retry(n));
        }
        assert!(rx.try_recv().is_err());
        let last = timers.next().unwrap();
        assert!(last > now);
        timers.fire(last);
        assert_eq!(rx.try_recv().unwrap(), WatchStep::Exhausted);
        assert!(timers.next().is_none());
        timers.fire(last + Duration::from_secs(60));
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn last_pin_waits_for_release_even_if_the_timer_reenters() {
        let (tx, rx) = mpsc::channel();
        let (post, attempts) = mpsc::channel();
        let inbox = Inbox::new(
            move || post.send(()).map_err(|e| e.to_string()),
            move |job| tx.send(job).unwrap(),
        );
        let now = Instant::now();
        inbox.deadline(release_check(true, now));
        let Job::Deadline(Some(at), owner) = rx.try_recv().unwrap() else {
            panic!()
        };
        let mut timers = Timers {
            deadline: Some((at, owner)),
            ..Timers::default()
        };
        timers.fire(now);
        assert!(attempts.try_recv().is_err());
        assert_eq!(timers.next(), Some(now + Duration::from_millis(100)));
        timers.fire(at);
        attempts.try_recv().unwrap();
        inbox.busy();
        let Job::PumpFailed(_, _, retry) = rx.try_recv().unwrap() else {
            panic!()
        };
        assert!(Arc::ptr_eq(&inbox, &retry.upgrade().unwrap()));
        timers.retries.push_back((at + RETRY, retry));
        timers.fire(at);
        assert!(attempts.try_recv().is_err());
        timers.fire(at + RETRY);
        attempts.try_recv().unwrap();
        assert!(matches!(inbox.take()[..], [Event::Tick(_)]));
        assert_eq!(release_check(false, at + RETRY), None);
        assert_eq!(timers.next(), None);
    }
}
