//! 合成器时钟线程：替界面线程等合成器。
//!
//! 换窗要等合成器收下备用槽的 Present 与摆放，原型在界面线程上 `DwmFlush`，一次 4～30 ms。这里
//! 改到自己的线程：收到请求后记下 DWM 的帧计数，`DwmFlush` 到下一次合成，确认帧计数往前走了，
//! 再给宿主窗口投一条消息，界面线程收到后一次 `Commit` 换上。请求是开始等之前收到的，所以报出的
//! 每张票都单独确认。另有定时投递（换下的槽过两个刷新周期再收起）。

use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::Graphics::Dwm::{DWM_TIMING_INFO, DwmFlush, DwmGetCompositionTimingInfo};
use windows::Win32::UI::WindowsAndMessaging::PostMessageW;

enum Job {
    /// 等下一次合成，然后投 `composed` 消息，`wParam` 为序号。
    Composition(u64),
    /// 到时投这条消息。
    Retire(Instant),
}

pub(super) struct Clock {
    tx: Option<Sender<Job>>,
    thread: Option<JoinHandle<()>>,
}

impl Clock {
    /// `target` 是收消息的宿主窗口，`composed` 是“合成器已收下”的消息号。
    pub fn start(target: HWND, composed: u32) -> std::io::Result<Clock> {
        let (tx, rx) = channel();
        let target = target.0 as isize;
        let thread = std::thread::Builder::new()
            .name("pin-shell clock".into())
            .spawn(move || run(rx, target, composed))?;
        Ok(Clock {
            tx: Some(tx),
            thread: Some(thread),
        })
    }

    pub fn after_composition(&self, ticket: u64) -> bool {
        self.send(Job::Composition(ticket))
    }

    pub fn retire_at(&self, when: Instant) -> bool {
        self.send(Job::Retire(when))
    }

    fn send(&self, job: Job) -> bool {
        self.tx.as_ref().is_some_and(|tx| tx.send(job).is_ok())
    }
}

impl Clock {
    /// 停下线程并等它退出；之后不再投消息。可以调多次。
    pub fn stop(&mut self) {
        self.tx = None;
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for Clock {
    fn drop(&mut self) {
        self.stop();
    }
}

fn post(target: isize, msg: u32, wp: usize) {
    // A saturated UI queue can recover. The independent UI deadline bounds a lost post.
    for _ in 0..3 {
        // SAFETY: no pointer payload, no access to window data.
        if unsafe { PostMessageW(Some(HWND(target as *mut _)), msg, WPARAM(wp), LPARAM(0)) }.is_ok()
        {
            break;
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}

/// DWM 已合成的帧数；读不到为 None。
fn frame() -> Option<u64> {
    let mut info = DWM_TIMING_INFO {
        cbSize: std::mem::size_of::<DWM_TIMING_INFO>() as u32,
        ..Default::default()
    };
    // SAFETY：`info` 由本函数持有，`cbSize` 已填；空句柄表示整个桌面的合成。
    unsafe { DwmGetCompositionTimingInfo(HWND::default(), &mut info) }.ok()?;
    Some(info.cFrame)
}

fn wait_for_composition() -> bool {
    let start = frame();
    for _ in 0..3 {
        // SAFETY：无参数；只阻塞本线程到下一次合成。
        if unsafe { DwmFlush() }.is_err() {
            return false;
        }
        match (start, frame()) {
            (Some(a), Some(b)) if b > a => return true,
            (None, _) | (_, None) => return true,
            _ => {}
        }
    }
    false
}

// A retirement wake rechecks all pins and schedules the next remaining slot.
pub(super) fn schedule(deadline: &mut Option<Instant>, at: Instant) {
    *deadline = Some(deadline.map_or(at, |old| old.min(at)));
}

#[test]
fn retirements_coalesce_at_the_earliest_deadline() {
    let first = Instant::now();
    let later = first + Duration::from_millis(16);
    let mut deadline = None;
    for at in [later, first, first, later] {
        schedule(&mut deadline, at);
    }
    assert_eq!(deadline.take(), Some(first));
    schedule(&mut deadline, later);
    assert_eq!(deadline, Some(later));
}

fn run(rx: Receiver<Job>, target: isize, composed: u32) {
    let mut retire: Option<Instant> = None;
    let mut tickets = Vec::new();
    loop {
        let first = match retire {
            Some(next) => rx.recv_timeout(next.saturating_duration_since(Instant::now())),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        if matches!(first, Err(RecvTimeoutError::Disconnected)) {
            return;
        }
        // One wake scans every slot. Composition acknowledgements remain per ticket.
        for job in first.into_iter().chain(rx.try_iter()) {
            match job {
                Job::Composition(t) => tickets.push(t),
                Job::Retire(at) => schedule(&mut retire, at),
            }
        }
        if retire.is_some_and(|at| at <= Instant::now()) {
            post(target, super::proc::WM_RETIRE, 0);
            retire = None;
        }
        if !tickets.is_empty() {
            let msg = if wait_for_composition() {
                composed
            } else {
                super::proc::WM_COMPOSITION_FAILED
            };
            for t in tickets.drain(..) {
                post(target, msg, t as usize);
            }
        }
    }
}

/// 一个刷新周期（读不到时按 60 Hz）。
pub(super) fn refresh_period() -> Duration {
    let mut info = DWM_TIMING_INFO {
        cbSize: std::mem::size_of::<DWM_TIMING_INFO>() as u32,
        ..Default::default()
    };
    let mut freq = 0i64;
    // SAFETY：两个出参都由本函数持有。
    let ok = unsafe {
        DwmGetCompositionTimingInfo(HWND::default(), &mut info).is_ok()
            && windows::Win32::System::Performance::QueryPerformanceFrequency(&mut freq).is_ok()
    };
    if ok && info.qpcRefreshPeriod > 0 && freq > 0 {
        Duration::from_secs_f64(info.qpcRefreshPeriod as f64 / freq as f64)
    } else {
        Duration::from_micros(16_667)
    }
}
