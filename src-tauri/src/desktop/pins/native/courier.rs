//! 跑腿线程：替界面线程等时间、等锁。
//!
//! - 平台层有新输入（在界面线程上、平台层的方法里通知）：在这里转投 `run_on_main_thread`。在主线程上
//!   调 `run_on_main_thread` 会就地执行，重入平台层；从别的线程调才排进事件循环；
//! - 渲染层的回报同样经这里排进事件循环；
//! - 手势到时：等到 [`super::Orchestra::next_deadline`] 再请界面线程收尾；
//! - 编排的结果：写桌面上的参考组、走应用的关闭流程、写运行日志。

use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use pin_shell::trace::{Step, Trace};
use pin_shell::{HookEvent, Key};
use tauri::AppHandle;

use super::diagnostics::{HookDiagnostics, shortcut_name};
use super::host;
use super::orchestra::Effect;
use super::port::RenderEvent;
use crate::desktop::{lock, state};

pub enum Job {
    /// 平台层有输入排着。
    Wake(Option<Key>, Trace),
    Hook(HookEvent),
    PumpFailed(Option<Key>, String),
    /// 最早的手势结束时刻（`None`：没有手势）。
    Deadline(Option<Instant>),
    Render(RenderEvent),
    Effect(Effect),
}

static COURIER: OnceLock<Sender<Job>> = OnceLock::new();
/// 已经请界面线程取输入、还没取：不重复请。
static PUMP_QUEUED: AtomicBool = AtomicBool::new(false);

/// 任意线程调用；第一次调用时起跑腿线程。
// 不上界面：输入泵异常只写入运行日志。
pub fn send(app: &AppHandle, job: Job) {
    let tx = COURIER.get_or_init(|| {
        let (tx, rx) = channel();
        let app = app.clone();
        std::thread::Builder::new()
            .name("pin-courier".into())
            .spawn(move || {
                let mut deadline: Option<Instant> = None;
                let mut diagnostics = HookDiagnostics::default();
                let mut last_wake_warning = [None; 3];
                let mut last_pump_warning = [None; 3];
                loop {
                    let job = match deadline {
                        Some(at) => rx.recv_timeout(at.saturating_duration_since(Instant::now())),
                        None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                    };
                    match job {
                        Ok(Job::Deadline(at)) => deadline = at,
                        Ok(Job::Hook(event)) => diagnostics.report(event),
                        Ok(Job::Wake(key, trace)) => {
                            wake_pump(&app, key, trace, &mut last_wake_warning)
                        }
                        Ok(Job::PumpFailed(key, reason)) => warn_pump(
                            &mut last_pump_warning,
                            "钉图界面线程未能取走输入",
                            key,
                            reason,
                        ),
                        Ok(Job::Render(event)) => {
                            host::post_existing(&app, move |o| {
                                o.render_event(event, Instant::now())
                            });
                        }
                        Ok(Job::Effect(effect)) => apply(&app, effect),
                        Err(RecvTimeoutError::Timeout) => {
                            deadline = None;
                            host::post_existing(&app, |o| o.tick(Instant::now()));
                        }
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
            })
            .expect("建钉图跑腿线程");
        tx
    });
    let _ = tx.send(job);
}

// 不上界面：输入泵异常只写入运行日志。
fn wake_pump(
    app: &AppHandle,
    key: Option<Key>,
    trace: Trace,
    last_warned: &mut [Option<Instant>; 3],
) {
    let handle = app.clone();
    if let Err(error) = queue_pump(&PUMP_QUEUED, trace, || {
        app.run_on_main_thread(move || {
            PUMP_QUEUED.store(false, Ordering::Release);
            trace.mark(Step::PumpEntered);
            let failure = match host::pump(&handle) {
                Ok(false) if key.is_some() => Some("输入到达时原生钉图宿主已关闭".into()),
                Err(reason) => Some(reason),
                _ => None,
            };
            if let Some(reason) = failure {
                trace.mark(Step::PumpFailed);
                send(&handle, Job::PumpFailed(key, reason));
            }
        })
    }) {
        trace.mark(Step::WakeFailed);
        warn_pump(
            last_warned,
            "钉图输入泵唤醒失败，后续输入可以重试",
            key,
            error,
        );
    }
}

fn queue_pump<E>(
    queued: &AtomicBool,
    trace: Trace,
    schedule: impl FnOnce() -> Result<(), E>,
) -> Result<(), E> {
    if queued.swap(true, Ordering::AcqRel) {
        trace.mark(Step::WakeMerged);
        return Ok(());
    }
    trace.mark(Step::WakeRequested);
    if let Err(error) = schedule() {
        queued.store(false, Ordering::Release);
        return Err(error);
    }
    Ok(())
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

fn apply(app: &AppHandle, effect: Effect) {
    match effect {
        Effect::Saved(update) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Saved(update),
        ),
        Effect::Shown(pin) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Shown(pin),
        ),
        Effect::CloseRequested(pin, trace) => super::super::close(app, &pin, trace),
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
        Effect::Failed(pin) => super::super::alignment::native_report(
            app,
            super::super::alignment::NativeReport::Failed(pin),
        ),
        Effect::Warn(site, detail) => crate::run_log::warn(site, detail),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merged_wake_is_not_reported_as_a_second_pump() {
        let generation = pin_shell::trace::control("start", true) as u32;
        let queued = AtomicBool::new(true);
        let token = Trace::menu_close();
        queue_pump::<()>(&queued, token, || panic!("already scheduled")).unwrap();
        pin_shell::trace::control("stop", true);
        let report = pin_shell::trace::attachment(Some(generation)).unwrap();
        pin_shell::trace::control("discard", true);
        assert!(report.contains("WakeMerged"));
        assert!(!report.contains("PumpEntered"));
    }

    #[test]
    fn failed_wake_leaves_the_next_input_free_to_schedule_a_pump() {
        let queued = AtomicBool::new(false);
        assert_eq!(
            queue_pump(&queued, Trace::default(), || Err(
                "event loop rejected wake"
            )),
            Err("event loop rejected wake")
        );
        assert!(!queued.load(Ordering::Acquire));
        let mut scheduled = 0;
        for _ in 0..2 {
            queue_pump(&queued, Trace::default(), || {
                scheduled += 1;
                Ok::<(), &str>(())
            })
            .unwrap();
        }
        assert_eq!(scheduled, 1);
        assert!(queued.load(Ordering::Acquire));
    }
}
