//! 低级键盘钩子，跑在自己的线程（自带消息循环）上：钉图窗口不激活、拿不到键盘焦点（ADR 0013）。
//!
//! 回调只查表（[`KeyGate`]）：光标在某张钉图（含阴影）上、键在拦截表里才拦下，投给界面线程；
//! 其余放行。表由界面线程发布，回调只在锁里取一个 `Arc`。回调送达得太晚时（系统可能已因超时
//! 移除钩子）重装，并报给编排写日志。
//!
//! Alt（#198）：按下、松开都报给界面线程（同组钉图的细边框），从不拦。这次按着 Alt 时在钉图上
//! 按下过或滚过（[`alt_used`]），松开时先补一对没有用处的键再松开 Alt：否则前台的程序只看到
//! “Alt 按下又松开”，会激活它的菜单栏。

use std::cell::{Cell, RefCell};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetThreadDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT,
    KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY, VK_CONTROL, VK_LMENU, VK_LWIN, VK_MENU, VK_RMENU,
    VK_RWIN, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetCursorPos, GetMessageW, HC_ACTION, HHOOK, KBDLLHOOKSTRUCT, LLKHF_INJECTED,
    MSG, PM_NOREMOVE, PeekMessageW, PostMessageW, PostThreadMessageW, SetTimer, SetWindowsHookExW,
    UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_APP, WM_KEYDOWN, WM_QUIT, WM_SYSKEYDOWN, WM_TIMER,
};

use super::foreground;
use super::input::{key_from_vk, pack_key, vk_from_key};
use crate::keys::{HitTable, Key, KeyContext, KeyGate, Mods, PRESS_TIMEOUT, Verdict, late_ms};
use crate::trace::{Step, Trace};
use crate::{HookEvent, HookFailure, KeyHandoff, Reinstall};

/// 回调返回后，在消息循环里处理键盘诊断与重装。
const WM_WORK: u32 = WM_APP + 1;
/// 两次重装至少隔这么久（一阵卡顿里每个按键都会晚）。
const REINSTALL_GAP: Duration = Duration::from_secs(1);
/// 松开 Alt 前补的键：没有分配用途的虚拟键码（与 AutoHotkey 的“菜单遮罩”相同）。
const MASK_KEY: u16 = 0xE8;
/// 这次按着 Alt 时在钉图上按下过或滚过（界面线程记，钩子线程在松开 Alt 时取走）。
static ALT_USED: AtomicBool = AtomicBool::new(false);

/// 按着 Alt 在钉图上按下或滚了滚轮（界面线程）：松开 Alt 时不让前台程序激活菜单栏。
pub(super) fn alt_used() {
    ALT_USED.store(true, Ordering::Relaxed);
}

/// 兜底：系统移除钩子之后不再有回调，晚到的回调也就看不到。每隔这么久没有按着的键时悄悄重装一次。
const REFRESH_MS: u32 = 30_000;
const REPORT_GAP: Duration = Duration::from_secs(2);

/// 发给宿主窗口的消息号。
#[derive(Clone, Copy)]
pub(super) struct Messages {
    /// 拦下的按键，参数见 [`pack_key`]。
    pub key: u32,
    /// Alt 按下（`wParam` 1）或松开（0）。
    pub alt: u32,
}

struct Shared {
    table: Mutex<Arc<HitTable>>,
    epoch: Instant,
    capture_until_ms: AtomicU64,
    target: isize,
    messages: Messages,
    report: Box<dyn Fn(HookEvent) + Send + Sync>,
}

impl Shared {
    fn reserve(&self, last: Option<Instant>) {
        let until = last.map_or(0, |at| {
            (at.duration_since(self.epoch) + PRESS_TIMEOUT).as_millis() as u64
        });
        self.capture_until_ms.store(until, Ordering::Release);
    }

    fn draining_keys(&self) -> bool {
        let until = self.capture_until_ms.load(Ordering::Acquire);
        until > self.epoch.elapsed().as_millis() as u64
    }
}

#[derive(Default)]
struct Reports {
    /// Esc、R 和其他钉图键各有一组槽。同种异常在两秒内只记一次。
    slots: [[ReportSlot; 4]; 3],
}

#[derive(Default)]
struct ReportSlot {
    last: Option<Instant>,
    pending: Option<(Key, KeyHandoff, KeyContext)>,
}

thread_local! {
    static SHARED: RefCell<Option<Arc<Shared>>> = const { RefCell::new(None) };
    static GATE: RefCell<KeyGate> = RefCell::new(KeyGate::default());
    static THREAD: Cell<u32> = const { Cell::new(0) };
    /// 上一次报出的 Alt 状态（按住不放的自动重复不再报）。
    static ALT: Cell<bool> = const { Cell::new(false) };
    static REPORTS: RefCell<Reports> = RefCell::new(Reports::default());
    static LATE: Cell<Option<u32>> = const { Cell::new(None) };
    static ALT_POST_ERROR: Cell<Option<i32>> = const { Cell::new(None) };
}

pub(super) struct Hook {
    shared: Arc<Shared>,
    thread_id: u32,
    thread: Option<JoinHandle<()>>,
}

impl Hook {
    pub fn start(
        target: HWND,
        messages: Messages,
        report: impl Fn(HookEvent) + Send + Sync + 'static,
    ) -> Hook {
        let shared = Arc::new(Shared {
            table: Mutex::new(Arc::new(HitTable::default())),
            epoch: Instant::now(),
            capture_until_ms: AtomicU64::new(0),
            target: target.0 as isize,
            messages,
            report: Box::new(report),
        });
        let (tx, rx) = mpsc::channel();
        let s = shared.clone();
        let thread = match std::thread::Builder::new()
            .name("pin-shell keyboard hook".into())
            .spawn(move || run(s, tx))
        {
            Ok(thread) => Some(thread),
            Err(error) => {
                (shared.report)(HookEvent::Failed {
                    stage: HookFailure::StartThread,
                    code: error.raw_os_error().unwrap_or_default(),
                });
                None
            }
        };
        let thread_id = if thread.is_some() {
            rx.recv().unwrap_or(0)
        } else {
            0
        };
        Hook {
            shared,
            thread_id,
            thread,
        }
    }

    pub fn draining_keys(&self) -> bool {
        self.shared.draining_keys()
    }

    /// 换上新的表（钉图窗口、拦哪些键）。
    pub fn publish(&self, table: HitTable) {
        let table = Arc::new(table);
        let old = self
            .shared
            .table
            .lock()
            .ok()
            .map(|mut t| std::mem::replace(&mut *t, table));
        drop(old);
    }
}

impl Hook {
    /// 卸下钩子、停下线程并等它退出；之后不再投消息。可以调多次。
    pub fn stop(&mut self) {
        if self.thread_id != 0 {
            // SAFETY：只投递一条线程消息。
            let _ = unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
            self.thread_id = 0;
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for Hook {
    fn drop(&mut self) {
        self.stop();
    }
}

fn post(shared: &Shared, msg: u32, wp: usize, lp: isize) -> Result<(), i32> {
    // SAFETY：只投递消息，不等宿主处理。
    unsafe {
        PostMessageW(
            Some(HWND(shared.target as *mut _)),
            msg,
            WPARAM(wp),
            LPARAM(lp),
        )
    }
    .map_err(|e| e.code().0)
}

fn failed(shared: &Shared, stage: HookFailure, error: windows::core::Error) {
    (shared.report)(HookEvent::Failed {
        stage,
        code: error.code().0,
    });
}

fn install(shared: &Shared) -> Option<HHOOK> {
    // SAFETY：回调是本模块的 `extern "system"` 函数；低级钩子不需要模块句柄。
    match unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(callback), None, 0) } {
        Ok(h) => {
            // Do not claim a foreground key already down when the hook starts.
            GATE.with_borrow_mut(|gate| {
                for vk in 0..=255 {
                    if let Some(key) = key_from_vk(vk)
                        && !gate.repeating(key)
                        && held(vk as u16)
                    {
                        gate.unavailable(key);
                    }
                }
            });
            Some(h)
        }
        Err(e) => {
            failed(shared, HookFailure::Install, e);
            None
        }
    }
}

fn run(shared: Arc<Shared>, ready: mpsc::Sender<u32>) {
    // SAFETY：只改本线程的 DPI 感知，让 GetCursorPos 给物理像素；建消息队列。
    unsafe {
        let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
    }
    // SAFETY：无参数。
    let me = unsafe { GetCurrentThreadId() };
    THREAD.with(|t| t.set(me));
    SHARED.with(|s| *s.borrow_mut() = Some(shared.clone()));
    let _ = ready.send(me);
    let mut hook = install(&shared);
    let _watch = foreground::Watch::start(foreground_changed)
        .map_err(|e| failed(&shared, HookFailure::ForegroundWatch, e))
        .ok();
    let mut last_reinstall: Option<Instant> = None;
    let mut last_alt_failure: Option<Instant> = None;
    // SAFETY：线程计时器，到时往本线程的队列放 WM_TIMER。
    let timer = unsafe { SetTimer(None, 0, REFRESH_MS, None) };
    if timer == 0 {
        failed(
            &shared,
            HookFailure::RefreshTimer,
            windows::core::Error::from_thread(),
        );
    }
    let mut msg = MSG::default();
    loop {
        // SAFETY：`msg` 由本函数持有；-1 是错误，0 是正常退出。
        let result = unsafe { GetMessageW(&mut msg, None, 0, 0) }.0;
        if result < 0 {
            failed(
                &shared,
                HookFailure::MessageLoop,
                windows::core::Error::from_thread(),
            );
        }
        flush_reports(&shared);
        if let Some(code) = ALT_POST_ERROR.take()
            && last_alt_failure.is_none_or(|at| at.elapsed() >= REPORT_GAP)
        {
            last_alt_failure = Some(Instant::now());
            (shared.report)(HookEvent::Failed {
                stage: HookFailure::AltPost,
                code,
            });
        }
        if result <= 0 {
            break;
        }
        let late = LATE
            .take()
            .filter(|_| last_reinstall.is_none_or(|at| at.elapsed() >= REINSTALL_GAP));
        let periodic = msg.message == WM_TIMER && msg.wParam.0 == timer;
        if !(late.is_some() || periodic && keys_idle()) {
            continue;
        }
        last_reinstall = Some(Instant::now());
        let removed = hook.take().map(|h| {
            // SAFETY：`h` 是本线程装的钩子；可能已被系统移除。
            unsafe { UnhookWindowsHookEx(h) }
        });
        hook = install(&shared);
        if hook.is_some() {
            let reason = late.map(Reinstall::Late).or_else(|| match removed {
                None => Some(Reinstall::Missing(None)),
                Some(Err(e)) => Some(Reinstall::Missing(Some(e.code().0))),
                Some(Ok(())) => None,
            });
            if let Some(reason) = reason {
                (shared.report)(HookEvent::Reinstalled(reason));
            }
        }
    }
    if let Some(h) = hook {
        // SAFETY：同上。
        let _ = unsafe { UnhookWindowsHookEx(h) };
    }
}

fn keys_idle() -> bool {
    // 钩子被移除期间松开的键收不到松开，按物理状态清掉，否则兜底永远等不到空闲。
    GATE.with(|g| {
        let mut g = g.borrow_mut();
        g.forget_released(Instant::now(), |key| {
            let down = held(vk_from_key(key) as u16);
            if !down {
                remember(key, Trace::default());
            }
            down
        });
        g.idle()
    })
}

fn held(vk: u16) -> bool {
    // SAFETY：只读按键状态。最高位为 1 表示按着。
    (unsafe { GetAsyncKeyState(i32::from(vk)) }) < 0
}

unsafe extern "system" fn callback(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        // SAFETY：HC_ACTION 时 lParam 指向系统给的 KBDLLHOOKSTRUCT，回调期间有效。
        let k = unsafe { &*(lp.0 as *const KBDLLHOOKSTRUCT) };
        // SAFETY：无参数。
        if let Some(late) = late_ms(k.time, unsafe { GetTickCount() })
            && LATE.replace(Some(late)).is_none()
        {
            wake_reports();
        }
        let down = matches!(wp.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
        // 自己补发的键（见 `alt`）原样放行。
        let injected = k.flags.0 & LLKHF_INJECTED.0 != 0;
        if is_alt(k.vkCode) && !injected && alt(k.vkCode, down) {
            return LRESULT(1);
        }
        if decide(k.vkCode, down, injected) {
            return LRESULT(1);
        }
    }
    // SAFETY：把没拦的事件交给下一个钩子，参数原样转交。
    unsafe { CallNextHookEx(None, code, wp, lp) }
}

fn is_alt(vk: u32) -> bool {
    [VK_MENU, VK_LMENU, VK_RMENU]
        .iter()
        .any(|k| u32::from(k.0) == vk)
}

/// Alt 按下、松开：状态变了报给界面线程。返回要不要拦下这次松开（已改为补发遮罩键再松开）。
fn alt(vk: u32, down: bool) -> bool {
    if ALT.with(|a| a.replace(down)) != down {
        if down {
            ALT_USED.store(false, Ordering::Relaxed);
        }
        if let Some(shared) = SHARED.with(|s| s.borrow().clone())
            && let Err(code) = post(&shared, shared.messages.alt, usize::from(down), 0)
            && ALT_POST_ERROR.replace(Some(code)).is_none()
        {
            wake_reports();
        }
    }
    if down || !ALT_USED.swap(false, Ordering::Relaxed) {
        return false;
    }
    let key = |vk: u16, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(vk),
                wScan: 0,
                dwFlags: if up {
                    KEYEVENTF_KEYUP
                } else {
                    KEYBD_EVENT_FLAGS(0)
                },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let inputs = [
        key(MASK_KEY, false),
        key(MASK_KEY, true),
        key(vk as u16, true),
    ];
    // SAFETY：`inputs` 由本函数持有，大小与 INPUT 一致。补发的键带 LLKHF_INJECTED，回到这里时放行。
    let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
    // 送不出去时让真的松开过去（菜单栏也许会被激活，但 Alt 不会卡住）。
    sent as usize == inputs.len()
}

/// Only the original down owns its eventual up, even across cursor movement.
fn remember(key: Key, trace: Trace) -> Trace {
    thread_local! {
        static LAST: std::cell::Cell<[Trace; 2]> = std::cell::Cell::new([Trace::default(); 2]);
    }
    let slot = match key {
        Key::Escape => 0,
        Key::Letter('R') => 1,
        _ => return Trace::default(),
    };
    LAST.with(|last| {
        let mut keys = last.get();
        let old = std::mem::replace(&mut keys[slot], trace);
        last.set(keys);
        old
    })
}

/// 不是钉图认的键直接放行，不碰表也不取光标。
fn decide(vk: u32, down: bool, injected: bool) -> bool {
    let Some(key) = key_from_vk(vk) else {
        return false;
    };
    let Some(shared) = SHARED.with(|s| s.borrow().clone()) else {
        return false;
    };
    let swallowed = decide_key(&shared, key, down, injected);
    shared.reserve(GATE.with_borrow(KeyGate::last_capture));
    swallowed
}

fn decide_key(shared: &Shared, key: Key, down: bool, injected: bool) -> bool {
    if !down {
        let swallowed = matches!(
            GATE.with(|g| g.borrow_mut().up(Some(key))),
            Verdict::Swallow(_)
        );
        remember(key, Trace::default()).mark(Step::Up { swallowed });
        return swallowed;
    }
    let (repeat, captured) = GATE.with_borrow_mut(|gate| {
        if gate.expire(key, Instant::now()) {
            remember(key, Trace::default());
            if held(vk_from_key(key) as u16) {
                gate.unavailable(key);
            }
        }
        (gate.repeating(key), gate.captured(key))
    });
    if repeat && !captured {
        return GATE.with_borrow_mut(|gate| gate.unavailable(key));
    }
    let generation = Trace::generation();
    let Ok(table) = shared.table.try_lock().map(|table| {
        // Reserve before releasing the snapshot lock: the UI may publish an
        // empty table and check for outstanding ups before PostMessage returns.
        if !table.pins.is_empty() {
            shared.reserve(Some(Instant::now()));
        }
        table.clone()
    }) else {
        return GATE.with_borrow_mut(|gate| gate.unavailable(key));
    };
    if !table.visible && !table.keys.menu_open() {
        return GATE.with_borrow_mut(|gate| gate.unavailable(key));
    }
    let mut p = POINT::default();
    // SAFETY：`p` 由本函数持有。
    let cursor = unsafe { GetCursorPos(&mut p) };
    let mods = Mods {
        shift: held(VK_SHIFT.0),
        ctrl: held(VK_CONTROL.0),
        alt: held(VK_MENU.0),
        win: held(VK_LWIN.0) || held(VK_RWIN.0),
    };
    let hit = table.hit(key, cursor.as_ref().ok().map(|()| (p.x, p.y)));
    let (held, outcome, trace) = GATE.with(|g| {
        let mut g = g.borrow_mut();
        let held = !g.idle();
        let trace = if matches!(key, Key::Escape | Key::Letter('R')) && generation != 0 {
            let trace = Trace::down(
                generation,
                key,
                hit.pin.is_some(),
                hit.menu_open,
                hit.enabled,
                repeat,
                mods.ctrl || mods.alt || mods.win,
            );
            if !repeat {
                remember(key, trace);
            }
            trace
        } else {
            Trace::default()
        };
        let outcome = match cursor {
            Ok(()) => g.dispatch_down(hit, key, mods, |captured| {
                trace.mark(Step::Posting {
                    shift: captured.shift,
                    repeat: captured.repeat,
                });
                let (wp, lp) = pack_key(captured, trace);
                post(shared, shared.messages.key, wp, lp).map_err(KeyHandoff::PostFailed)
            }),
            Err(error) => {
                g.unavailable(key);
                Err(KeyHandoff::CursorUnavailable(error.code().0))
            }
        };
        (held, outcome, trace)
    });
    let (swallow, handoff) = match outcome {
        Ok(Verdict::Swallow(Some(_))) => {
            trace.mark(Step::Posted);
            return true;
        }
        Ok(Verdict::Swallow(None)) => (true, KeyHandoff::SuppressedRepeat),
        Ok(Verdict::Pass) => (false, KeyHandoff::Passed),
        Err(handoff) => (GATE.with_borrow(|g| g.captured(key)), handoff),
    };
    match handoff {
        KeyHandoff::Passed => trace.mark(Step::Passed),
        KeyHandoff::SuppressedRepeat => trace.mark(Step::Suppressed),
        KeyHandoff::PostFailed(code) => trace.mark(Step::PostFailed(code)),
        KeyHandoff::CursorUnavailable(_) => {}
    }
    if matches!(key, Key::Escape | Key::Letter('R')) || matches!(handoff, KeyHandoff::PostFailed(_))
    {
        let context = KeyContext::new(hit, &table.keys, mods, injected, held);
        if context.worth_reporting(key, table.visible)
            || matches!(handoff, KeyHandoff::PostFailed(_))
            || (table.visible && matches!(handoff, KeyHandoff::CursorUnavailable(_)))
        {
            report_key(key, handoff, context);
        }
    }
    swallow
}

fn wake_reports() {
    // SAFETY：只投递一条线程消息给本线程。队列满时已有消息或定时器会处理暂存的诊断。
    let _ = unsafe { PostThreadMessageW(THREAD.get(), WM_WORK, WPARAM(0), LPARAM(0)) };
}

fn report_key(key: Key, handoff: KeyHandoff, context: KeyContext) {
    let kind = match key {
        Key::Escape => 0,
        Key::Letter('R') => 1,
        _ => 2,
    };
    let stage = match handoff {
        KeyHandoff::Passed => 0,
        KeyHandoff::SuppressedRepeat => 1,
        KeyHandoff::PostFailed(_) => 2,
        KeyHandoff::CursorUnavailable(_) => 3,
    };
    let needs_wake = REPORTS.with_borrow_mut(|report| {
        let slot = &mut report.slots[kind][stage];
        if slot.pending.is_some() || slot.last.is_some_and(|at| at.elapsed() < REPORT_GAP) {
            return false;
        }
        slot.last = Some(Instant::now());
        slot.pending = Some((key, handoff, context));
        true
    });
    if needs_wake {
        wake_reports();
    }
}

fn flush_reports(shared: &Shared) {
    let pending = REPORTS.with_borrow_mut(|report| {
        report
            .slots
            .each_mut()
            .map(|group| group.each_mut().map(|slot| slot.pending.take()))
    });
    let mut foreground = None;
    for (key, handoff, context) in pending.into_iter().flatten().flatten() {
        let foreground_pid = *foreground.get_or_insert_with(foreground::current_pid);
        (shared.report)(HookEvent::Key {
            key,
            handoff,
            context,
            foreground_pid,
        });
    }
}

fn foreground_changed(pid: u32) {
    if let Some(shared) = SHARED.with(|s| s.borrow().clone()) {
        (shared.report)(HookEvent::Foreground { pid });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::PinId;
    use crate::keys::KeyHit;

    #[test]
    fn retries_are_bounded_and_stop_invalidates_the_old_host() {
        let mut attempts = 0;
        let mut delays = Vec::new();
        let exhausted = supervise(
            |ms| {
                delays.push(ms);
                false
            },
            || attempts += 1,
        );
        assert!(exhausted);
        assert_eq!(attempts, 5);
        assert_eq!(delays, [0, 250, 1000, 4000, 16000]);

        let mut attempts = 0;
        assert!(!supervise(|ms| ms != 0, || attempts += 1));
        assert_eq!(attempts, 1);
        assert!(!supervise(|_| true, || panic!("retired host")));
    }

    #[test]
    fn stop_wins_over_queued_work_without_a_quit_post() {
        let stop = Stop::new().unwrap();
        let mut msg = MSG::default();
        // SAFETY: create a queue and enqueue work for this test thread only.
        unsafe {
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            PostThreadMessageW(GetCurrentThreadId(), WM_WORK, WPARAM(0), LPARAM(0)).unwrap();
        }
        stop.signal().unwrap();
        assert!(!stop.wait_for_input(1000).unwrap());
        assert!(stop.cancelled(16000));
        // SAFETY: remove only this test's message.
        unsafe {
            assert!(PeekMessageW(&mut msg, None, WM_WORK, WM_WORK, PM_REMOVE).as_bool());
        }
    }

    #[test]
    fn failed_refresh_keeps_owner_and_overlap_dispatches_only_once() {
        let mut installed = 1;
        ACTIVE.set(false);
        assert_eq!(replace(&mut installed, |_| None), None);
        assert_eq!(installed, 1);
        assert!(!ACTIVE.get());
        let old = replace(&mut installed, |next| {
            assert!(next);
            assert!(!ACTIVE.get());
            Some(2)
        });
        assert_eq!(old, Some(1));
        assert_eq!(installed, 2);
        let mut calls = 0;
        for slot in [true, false] {
            if owns_input(slot) {
                calls += 1;
            }
        }
        assert_eq!(calls, 1);
        ACTIVE.set(false);
    }

    #[test]
    fn busy_then_empty_table_drains_only_the_captured_key() {
        let shared = Arc::new(Shared {
            table: Mutex::new(Arc::new(HitTable::default())),
            epoch: Instant::now(),
            capture_until_ms: AtomicU64::new(0),
            target: 0,
            messages: Messages { key: 0, alt: 0 },
            report: Box::new(|_| unreachable!()),
        });
        SHARED.with_borrow_mut(|slot| *slot = Some(shared.clone()));
        let hit = KeyHit {
            pin: Some(PinId(1)),
            enabled: true,
            menu_open: false,
        };
        let esc = vk_from_key(Key::Escape);
        let r = vk_from_key(Key::Letter('R'));
        GATE.with_borrow_mut(|gate| {
            gate.dispatch_down(hit, Key::Escape, Mods::default(), |_| Ok::<_, ()>(()))
                .unwrap();
        });
        let mut listener = 1;
        assert_eq!(replace(&mut listener, |_| Some(2)), Some(1));
        let busy = shared.table.lock().unwrap();
        assert!(decide(esc, true, false));
        assert!(!decide(r, true, false));
        assert!(shared.draining_keys());
        drop(busy);
        assert!(decide(esc, true, false));
        assert!(!decide(r, true, false));
        assert!(decide(esc, false, false));
        assert!(!shared.draining_keys());
        assert!(!decide(r, false, false));
        assert!(!decide(esc, true, false));
        assert!(!decide(esc, false, false));
        SHARED.with_borrow_mut(|slot| *slot = None);
    }
}
