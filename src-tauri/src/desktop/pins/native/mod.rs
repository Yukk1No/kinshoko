//! 原生钉图（#277、ADR 0013）：每张钉图一个原生窗口，wgpu 绘制。#286 起是钉图唯一的实现（以前的
//! WebView 钉图层已删，见 ADR 0011、0013）。只在 Windows 上有；别的平台上钉图打不开。
//!
//! 线程：
//! - 界面线程（Tauri 主线程）：[`Orchestra`]、Windows 平台层（窗口消息、`translate`／`stage`／`swap`）。
//!   编排放在线程局部变量里，别的线程经 `run_on_main_thread` 投递；
//! - 渲染线程（[`RenderThread`]）：GPU 设备、上传、绘制；读图与颜色转换在读图线程上；
//! - 跑腿线程（[`courier`]）：拒投后重试、到时收尾手势，把编排的结果（保存、关闭、日志）
//!   交给应用。这些都可能要等锁，不放在界面线程上。
//!
//! 没有钉图时不建平台层和 GPU 设备；最后一张关掉后整个丢掉。

mod caption;
#[cfg(windows)]
mod courier;
#[cfg(windows)]
mod diagnostics;
mod draw;
#[cfg(windows)]
mod host;
#[cfg(windows)]
mod inbox;
#[cfg(all(test, windows))]
mod offscreen_tests;
mod orchestra;
mod port;
mod render;
mod surface;

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, Weak};

use kinshoko_core::desktop::ScreenRect;

use tauri::AppHandle;

use orchestra::Orchestra;
pub(super) use orchestra::{Frame, Look};
use render::RenderThread;

#[cfg(windows)]
pub(in crate::desktop) use host::shutdown;

/// 一张原生钉图此刻的样子：F1 截图冻结时据此把选区映射回原图（界面线程每次用完编排后更新）。
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Seen {
    pub id: pin_shell::PinId,
    #[cfg(test)]
    pub key: String,
    /// 内容此刻在屏幕上的位置。
    pub content: ScreenRect,
    /// 看得见的窗口（内容盖满显示器时让出了一行）。
    pub window: ScreenRect,
    /// 显示出来了，不在动画、手势中。
    pub presented: Option<(u64, kinshoko_core::desktop::SavedPin)>,
    pub layout_ready: bool,
    pub click_through: bool,
    /// 看得见的槽的窗口：查哪些窗口盖在它上面。
    pub hwnd: isize,
}

// A settled read watches the next edit even when the pins span displays.
// During motion wait for one settled frame instead of reporting every move.
enum PreviewWake {
    Edit,
    Settled(String, pin_shell::PinId),
}

enum Publication {
    Full(BTreeMap<String, Seen>),
    Delta(Vec<(String, Option<Seen>)>),
}

#[derive(Default)]
struct PublishedFrames {
    views: BTreeMap<String, Seen>,
    waiting: Option<PreviewWake>,
}

impl PublishedFrames {
    fn preview(&mut self, pin: &str) -> Option<&Seen> {
        let view = self.views.get(pin)?;
        if view.layout_ready {
            self.waiting = Some(PreviewWake::Edit);
            return Some(view);
        }
        self.waiting = Some(PreviewWake::Settled(pin.to_owned(), view.id));
        None
    }

    fn edited(&mut self) -> bool {
        self.waiting
            .take_if(|wait| matches!(wait, PreviewWake::Edit))
            .is_some()
    }

    fn publish(&mut self, batch: Publication) -> bool {
        match batch {
            Publication::Full(views) => self.views = views,
            Publication::Delta(changes) => {
                for (key, view) in changes {
                    if let Some(view) = view {
                        self.views.insert(key, view);
                    } else {
                        self.views.remove(&key);
                    }
                }
            }
        }
        let Some(PreviewWake::Settled(pin, id)) = &self.waiting else {
            return false;
        };
        let frame = self.views.get(pin).filter(|v| v.id == *id);
        if frame.is_some_and(|v| !v.layout_ready) {
            return false;
        }
        self.waiting = None;
        frame.is_some()
    }
}

static SEEN: Mutex<PublishedFrames> = Mutex::new(PublishedFrames {
    views: BTreeMap::new(),
    waiting: None,
});

/// 原生钉图此刻的样子；还没显示、已关时为 `None`。
pub(super) fn seen(pin: &str) -> Option<Seen> {
    crate::desktop::lock(&SEEN).views.get(pin).cloned()
}

/// Observe the whole desk under one lock. Stop at the first unsettled pin
/// so its subscription cannot be replaced by another pin in this read.
pub(super) fn preview_ready<'a>(mut pins: impl Iterator<Item = &'a str>) -> bool {
    let mut frames = crate::desktop::lock(&SEEN);
    pins.all(|pin| frames.preview(pin).is_some())
}

pub(super) fn preview_edited() -> bool {
    crate::desktop::lock(&SEEN).edited()
}

#[cfg(windows)]
pub(super) fn confirmed_window(seen: Seen) -> bool {
    crate::desktop::win32::pin_window_at(seen.hwnd, seen.window)
}

#[cfg(not(windows))]
pub(super) fn confirmed_window(_: Seen) -> bool {
    false
}

pub(super) enum LayoutStep {
    Place(kinshoko_core::session::Grant),
    Recover,
}

/// The UI thread only rechecks an existing owner, visibility generation and
/// live frame. It never opens a window or waits for application locks.
pub(super) fn queue_layout(
    app: &AppHandle,
    token: uuid::Uuid,
    before: Vec<kinshoko_core::desktop::SavedPin>,
    next: Vec<kinshoko_core::desktop::SavedPin>,
    owners: Vec<Weak<AtomicBool>>,
    step: LayoutStep,
) -> std::sync::mpsc::Receiver<bool> {
    let (sent, receipt) = std::sync::mpsc::channel();
    #[cfg(windows)]
    {
        use std::time::{Duration, Instant};
        let handle = app.clone();
        let deadline = Instant::now() + Duration::from_secs(1);
        host::post_existing(app, move |o| {
            let now = Instant::now();
            let ok = match step {
                _ if now > deadline => false,
                LayoutStep::Place(grant) => {
                    crate::library::workspace_session(&handle).is_grant_current(&grant)
                        && before.len() == owners.len()
                        && before
                            .iter()
                            .zip(&owners)
                            .all(|(pin, owner)| o.layout_owner(&pin.id, owner))
                        && o.place_layout(token, &before, &next, now)
                }
                LayoutStep::Recover => {
                    o.recover_layout(token, &before, &next, &owners, now);
                    true
                }
            };
            let _ = sent.send(ok);
        });
    }
    #[cfg(not(windows))]
    {
        let _ = (app, token, before, next, owners, step);
        let _ = sent.send(false);
    }
    receipt
}

#[cfg(windows)]
fn current_owner(app: &AppHandle, key: &str, owner: &Weak<AtomicBool>) -> bool {
    let pins = super::lock(&super::state(app).pins);
    pins.get(key)
        .is_some_and(|r| owner.ptr_eq(&Arc::downgrade(&r.cancel_open)))
}

// A refresh may finish before the first host even exists. Keep the newest
// snapshot until the UI thread takes the opening frame, then post normally.
#[cfg(any(windows, test))]
struct Opening {
    version: u64,
    latest: Option<Frame>,
}

#[cfg(any(windows, test))]
static OPENING: Mutex<BTreeMap<String, Opening>> = Mutex::new(BTreeMap::new());

pub(super) fn begin_open(_id: &str) -> u64 {
    #[cfg(any(windows, test))]
    let mut openings = super::lock(&OPENING);
    let version = Look::next_version();
    #[cfg(any(windows, test))]
    openings.insert(
        _id.to_owned(),
        Opening {
            version,
            latest: None,
        },
    );
    version
}

#[cfg(any(windows, test))]
fn take_opening(id: &str, version: u64) -> Option<Opening> {
    let mut openings = super::lock(&OPENING);
    if openings.get(id)?.version != version {
        return None;
    }
    openings.remove(id)
}

#[cfg(any(windows, test))]
fn queue_if_opening(frame: Frame) -> Option<Frame> {
    let mut openings = super::lock(&OPENING);
    let Some(opening) = openings.get_mut(&frame.pin.id) else {
        return Some(frame);
    };
    let latest = opening
        .latest
        .as_ref()
        .map_or(opening.version, |f| f.look.version);
    if frame.look.version > latest {
        opening.latest = Some(frame);
    }
    None
}

/// 打开一张钉图（任意线程）。打不开时写运行日志、收掉本次运行的钉图记录，状态留到下次启动。
#[cfg(windows)]
pub(super) fn open(
    app: &AppHandle,
    frame: Frame,
    cancelled: Arc<AtomicBool>,
    above: BTreeSet<String>,
) {
    let (handle, key) = (app.clone(), frame.pin.id.clone());
    let owner = Arc::downgrade(&cancelled);
    let pending = owner.clone();
    let version = frame.look.version;
    host::post(
        app,
        move |o| {
            let Some(opening) = take_opening(&frame.pin.id, version) else {
                return Ok(());
            };
            o.open_owned(
                opening.latest.unwrap_or(frame),
                std::time::Instant::now(),
                pending,
                &above,
            )
        },
        move |e| {
            let _ = take_opening(&key, version);
            crate::run_log::error("无法打开原生钉图", e);
            courier::send(
                &handle,
                courier::Job::Effect(orchestra::Effect::Cancelled(key), Some(owner)),
            );
        },
    );
}

/// 关掉一张钉图的窗口（任意线程）。应用的关闭流程（参考组成员状态、截图历史）由调用方做。
#[cfg(windows)]
pub(super) fn close(
    app: &AppHandle,
    pin: &str,
    trace: pin_shell::trace::Trace,
    owner: Weak<AtomicBool>,
) {
    let pin = pin.to_owned();
    let handle = app.clone();
    let attempt = move |retry: Option<courier::WatchStep>| {
        use courier::WatchStep;
        use pin_shell::trace::Step;

        if owner.strong_count() == 0 {
            return false;
        }
        match retry {
            Some(WatchStep::Exhausted) => {
                trace.mark(Step::CloseExhausted);
                let reason = "retry limit reached without confirmation";
                crate::run_log::warn("pin teardown", reason);
                return false;
            }
            Some(WatchStep::Retry(n)) => trace.mark(Step::CloseRetry(n)),
            None => {}
        }
        let (key, ticket) = (pin.clone(), owner.clone());
        host::post_close(&handle, trace, move |o| {
            o.close_owned(&key, &ticket, trace, retry.is_some());
        });
        true
    };
    if attempt(None) {
        let watch = courier::Job::Watch(Box::new(move |step| attempt(Some(step))));
        courier::send(app, watch);
    }
}

/// 应用壳改了钉图或它的外观（菜单动作、贴边隐藏、遮蔽、设置）：照着帧显示（任意线程）。
#[cfg(windows)]
pub(super) fn frame(app: &AppHandle, frame: Frame) {
    if let Some(frame) = queue_if_opening(frame) {
        host::post_existing(app, move |o| o.frame(frame, std::time::Instant::now()));
    }
}

#[cfg(windows)]
pub(super) fn frames(app: &AppHandle, frames: Vec<Frame>) {
    let ready: Vec<_> = frames.into_iter().filter_map(queue_if_opening).collect();
    if !ready.is_empty() {
        host::post_existing(app, move |o| {
            let now = std::time::Instant::now();
            for frame in ready {
                o.frame(frame, now);
            }
        });
    }
}

/// 菜单“整组移动”（#198）：下一次按下拖动时整组移动（任意线程）。
#[cfg(windows)]
pub(super) fn arm_group_move(app: &AppHandle) {
    host::post_existing(app, |o| o.arm_group_move(std::time::Instant::now()));
}

#[cfg(not(windows))]
pub(super) fn arm_group_move(_: &AppHandle) {}

/// 放到最上面（任意线程）。
#[cfg(windows)]
pub(super) fn raise(app: &AppHandle, pin: &str) {
    let pin = pin.to_owned();
    host::post_existing(app, move |o| o.raise(&pin));
}

#[cfg(not(windows))]
pub(super) fn raise(_: &AppHandle, _: &str) {}

/// 在钉图底部显示一条提示（菜单动作的结果，任意线程）。
#[cfg(windows)]
pub(super) fn notice(app: &AppHandle, pin: &str, text: &str) {
    let (pin, text) = (pin.to_owned(), text.to_owned());
    host::post_existing(app, move |o| {
        o.notice(&pin, text, std::time::Instant::now())
    });
}

#[cfg(not(windows))]
pub(super) fn notice(_: &AppHandle, _: &str, _: &str) {}

#[cfg(windows)]
pub(super) fn notice_at(app: &AppHandle, cursor: (i32, i32), text: &str) {
    let text = text.to_owned();
    host::post(
        app,
        move |o| o.notice_at(cursor, text, std::time::Instant::now()),
        |e| crate::run_log::warn("无法显示钉图提示", e),
    );
}

#[cfg(not(windows))]
pub(super) fn notice_at(_: &AppHandle, _: (i32, i32), _: &str) {}

/// 别的平台上没有原生钉图：本次运行的记录收掉，状态留到下次启动。
#[cfg(not(windows))]
pub(super) fn open(app: &AppHandle, frame: Frame, _: Arc<AtomicBool>, _: BTreeSet<String>) {
    let (app, key) = (app.clone(), frame.pin.id);
    std::thread::spawn(move || {
        super::alignment::native_report(&app, super::alignment::NativeReport::Failed(key));
    });
}

#[cfg(not(windows))]
pub(super) fn frame(_: &AppHandle, _: Frame) {}

#[cfg(not(windows))]
pub(super) fn frames(_: &AppHandle, _: Vec<Frame>) {}

#[cfg(not(windows))]
pub(super) fn close(_: &AppHandle, _: &str, _: pin_shell::trace::Trace, _: Weak<AtomicBool>) {}

#[test]
fn edge_layout_requested_during_drag_wakes_once_when_that_pin_settles() {
    let mut frames = PublishedFrames::default();
    let view = |x, ready| {
        let rect = ScreenRect {
            x,
            y: 20,
            width: 280,
            height: 200,
        };
        Seen {
            id: pin_shell::PinId(1),
            key: String::new(),
            content: rect,
            window: rect,
            presented: None,
            layout_ready: ready,
            click_through: false,
            hwnd: 1,
        }
    };
    let pair = |x, ready| {
        Publication::Delta(vec![
            ("moving".into(), Some(view(x, ready))),
            ("other".into(), Some(view(540, true))),
        ])
    };
    // First move straddles the left display edge. No layout is possible here.
    // The pin returns before release, without a second preview request.
    assert!(!frames.publish(pair(-65, false)));
    assert!(frames.preview("other").is_some());
    assert!(frames.preview("moving").is_none());
    assert!(!frames.publish(pair(33, false)));
    assert!(frames.publish(pair(84, true)));
    assert_eq!(frames.preview("moving"), Some(&view(84, true)));
    assert!(!frames.publish(pair(84, true)));
    assert!(!frames.publish(pair(100, false)));
    assert!(!frames.publish(pair(130, true)));
    assert!(!frames.publish(pair(145, false)));
    assert!(frames.preview("moving").is_none());
    assert!(!frames.publish(Publication::Delta(vec![("moving".into(), None)])));
    assert!(!frames.publish(pair(145, true)));

    assert!(!frames.publish(pair(145, false)));
    assert!(frames.preview("moving").is_none());
    let mut reopened = view(145, true);
    reopened.id = pin_shell::PinId(2);
    assert!(!frames.publish(Publication::Full(BTreeMap::from([(
        "moving".into(),
        reopened
    )]))));

    // Release with part of the pin off-screen. The settled preview cannot
    // offer any positions, but the next drag can make the desk eligible.
    assert!(!frames.publish(pair(-65, false)));
    assert!(frames.preview("moving").is_none());
    assert!(!frames.edited());
    assert!(frames.publish(pair(-65, true)));
    assert_eq!(frames.preview("moving"), Some(&view(-65, true)));
    assert!(!frames.publish(pair(-50, false)));
    assert!(frames.edited());
    assert!(!frames.edited());
    assert!(frames.preview("moving").is_none());
    assert!(!frames.edited());
    assert!(frames.publish(pair(66, true)));
    assert!(!frames.publish(pair(66, true)));
}
