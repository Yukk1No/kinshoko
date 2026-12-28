//! 界面线程上的编排：建在线程局部变量里，第一次要用时建平台层与渲染线程，钉图都关掉后整个丢掉。

use std::cell::{Cell, RefCell};
use std::io::Write as _;
use std::sync::Arc;
use std::time::{Duration, Instant};

use kinshoko_core::desktop::frame::SourceSize;
use kinshoko_core::desktop::{PinContent, SavedPin};
use pin_shell::trace::{Step, Trace};
use pin_shell::windows::WinShell;
use tauri::AppHandle;

use super::courier::{self, Job};
use super::inbox::{Event, Inbox};
use super::orchestra::Submit;
use super::{Orchestra, RenderThread};
use crate::desktop::{lock, state};

#[cfg(test)]
mod tests;

pub(super) type Native = Orchestra<WinShell, RenderThread>;

thread_local! {
    static NATIVE: RefCell<Option<Native>> = const { RefCell::new(None) };
    static INBOX: RefCell<Option<Arc<Inbox>>> = const { RefCell::new(None) };
    static EXITING: Cell<bool> = const { Cell::new(false) };
}

pub(in crate::desktop) fn shutdown(app: &AppHandle) {
    if let Some(inbox) = current() {
        with_existing(app, |o| dispatch(o, inbox.take_for_exit()));
    }
    EXITING.set(true);
    INBOX.take();
    courier::drain_for_exit();
    let native = NATIVE.with(|slot| slot.borrow_mut().take());
    if let Some(native) = native
        && !native.renderer().stop_for_exit()
    {
        // Process exit only. Never destroy targets under a stalled GPU worker.
        std::mem::forget(native);
        crate::run_log::warn("pin shutdown", "renderer release unconfirmed");
    }
    super::publish(Default::default());
}

/// 逐帧核对（`tools/pin-frame-check --app`）读的提交记录：设了这个环境变量时每次提交追加一行。
const TRACE_ENV: &str = "KINSHOKO_PIN_TRACE";

/// 在界面线程上用编排做一件事（任意线程调用）。还没有编排时先建；建不起来或 `f` 出错时
/// 调 `failed`（在界面线程上，不要在里面等锁）。
pub fn post(
    app: &AppHandle,
    f: impl FnOnce(&mut Native) -> Result<(), String> + Send + 'static,
    failed: impl FnOnce(String) + Send + 'static,
) {
    let handle = app.clone();
    let failed = Arc::new(std::sync::Mutex::new(Some(failed)));
    let on_ui = failed.clone();
    if let Err(e) = app.run_on_main_thread(move || {
        if let Err(e) = with(&handle, true, f)
            && let Some(failed) = lock(&on_ui).take()
        {
            failed(e);
        }
    }) && let Some(failed) = lock(&failed).take()
    {
        failed(e.to_string());
    }
}

/// 只在已有编排时做（任意线程调用）。
pub fn post_existing(app: &AppHandle, f: impl FnOnce(&mut Native) + Send + 'static) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || with_existing(&handle, f));
}

/// 只在已有编排时做（平台层的输入、渲染层的回报、到时的收尾）。界面线程上调用。
pub fn with_existing(app: &AppHandle, f: impl FnOnce(&mut Native)) {
    let _ = with(app, false, |o| {
        f(o);
        Ok(())
    });
}

pub fn post_close(app: &AppHandle, trace: Trace, f: impl FnOnce(&mut Native) + Send + 'static) {
    let handle = app.clone();
    let posted = app.run_on_main_thread(move || {
        if EXITING.get() {
            trace.mark(Step::CloseExiting);
            return;
        }
        let mut entered = false;
        let result = with(&handle, false, |o| {
            entered = true;
            f(o);
            Ok(())
        });
        if result.is_err() {
            trace.mark(Step::CloseBusy);
        } else if !entered {
            trace.mark(Step::CloseNoHost);
        }
    });
    if posted.is_err() {
        trace.mark(Step::ClosePostRejected);
    }
}

fn current() -> Option<Arc<Inbox>> {
    INBOX.with(|cell| cell.borrow().clone())
}

fn drain(app: &AppHandle) {
    let Some(inbox) = current() else { return };
    // Borrow first. A nested message must leave the entire FIFO for the retry.
    let result = with(app, false, |o| {
        dispatch(o, inbox.take());
        Ok(())
    });
    if result.is_err() {
        inbox.busy();
    }
}

fn dispatch(o: &mut Native, events: Vec<Event>) {
    for event in events {
        let now = Instant::now();
        match event {
            Event::Input(input) => o.input(input, now),
            Event::Render(event) => o.render_event(event, now),
            Event::Tick(_) => o.tick(now),
        }
    }
}

fn with(
    app: &AppHandle,
    create: bool,
    f: impl FnOnce(&mut Native) -> Result<(), String>,
) -> Result<(), String> {
    if EXITING.get() {
        return Ok(());
    }
    NATIVE.with(|cell| {
        let Ok(mut slot) = cell.try_borrow_mut() else {
            return Err("编排被重入".to_owned());
        };
        if slot.is_none() && create {
            *slot = Some(build(app).map_err(|e| format!("原生钉图建不起来：{e}"))?);
        }
        let Some(o) = slot.as_mut() else {
            return Ok(());
        };
        let result = f(o);
        let preview_ready = super::publish(
            o.views(Instant::now())
                .into_iter()
                .filter_map(|v| {
                    let hwnd = o.platform().window_handle(v.id)?;
                    let seen = super::Seen {
                        content: v.content,
                        window: v.window,
                        presented: if v.still { o.presented_pin(v.id) } else { None },
                        layout_ready: v.still && o.layout_ready(v.id),
                        click_through: v.click_through,
                        hwnd,
                    };
                    Some((v.key, seen))
                })
                .collect(),
        );
        for effect in o.take_effects() {
            let owner = o.effect_owner(&effect);
            courier::send(app, Job::Effect(effect, owner));
        }
        if preview_ready {
            courier::send(app, Job::LayoutReady);
        }
        let deadline = if !o.is_empty() {
            o.next_deadline()
        } else {
            let check = release_check(o.platform().draining_keys(), Instant::now());
            if check.is_none() {
                INBOX.take();
                *slot = None;
            }
            check
        };
        if let Some(inbox) = current() {
            inbox.deadline(deadline);
        }
        result
    })
}

// No windows remain. Reuse the courier timer until up or expiry.
pub(super) fn release_check(held: bool, now: Instant) -> Option<Instant> {
    held.then(|| now + Duration::from_millis(100))
}

fn build(app: &AppHandle) -> Result<Native, String> {
    let report = app.clone();
    let shell = WinShell::with_hook_events(
        |key, trace| {
            if let Some(inbox) = current() {
                while let Some(input) = WinShell::take_pending() {
                    inbox.push(Event::Input(input), key, trace);
                }
            }
        },
        move |event| courier::send(&report, Job::Hook(event)),
    )
    .map_err(|e| e.to_string())?;
    let ui = app.clone();
    let target = shell.drain_target(move || drain(&ui));
    let sender = app.clone();
    let send = move |job| courier::send(&sender, job);
    let inbox = Inbox::new(move || target.post(), send);
    let notifier = Arc::downgrade(&inbox);
    let reader = app.clone();
    let render = RenderThread::start(
        Arc::new(move |pin: &SavedPin, size| read_source(&reader, pin, size)),
        Arc::new(move |event| {
            if let Some(inbox) = notifier.upgrade() {
                inbox.render(event);
            }
        }),
    );
    let keys = lock(&state(app).menu).keys.clone();
    let game = state(app).game_in_front.clone();
    let mut o = Orchestra::with_gates(shell, render, keys, game);
    if let Some(path) = std::env::var_os(TRACE_ENV) {
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map_err(|e| format!("打不开提交记录：{e}"))?;
        let started = Instant::now();
        o.on_submit(move |s: &Submit| {
            let (c, w) = (s.content, s.window);
            let _ = writeln!(
                file,
                "{:.3} {} {} {} {} {} {} {} {} {} {} {}",
                started.elapsed().as_secs_f64() * 1000.0,
                s.pin.0,
                c.x,
                c.y,
                c.width,
                c.height,
                w.x,
                w.y,
                w.width,
                w.height,
                s.scale,
                s.opacity
            );
        });
    }
    INBOX.set(Some(inbox));
    Ok(o)
}

/// 源图文件的字节：截图钉图读截图历史里的截图，资料库钉图经参考视角取派生图。读图线程上调用。
fn read_source(app: &AppHandle, pin: &SavedPin, size: SourceSize) -> Result<Vec<u8>, String> {
    let file = match &pin.content {
        PinContent::Capture { capture_id } => lock(&state(app).history).file(capture_id),
        PinContent::Reference { .. } => {
            let size = match size {
                SourceSize::Full => "full".to_owned(),
                SourceSize::Width(px) => format!("fit-{px}"),
            };
            super::super::reference_file(app, &pin.id, &size)
        }
    }
    .ok_or("找不到钉图的图")?;
    std::fs::read(&file).map_err(|e| format!("读不了 {}：{e}", file.display()))
}
