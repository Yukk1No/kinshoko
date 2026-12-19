//! 低级键盘钩子，跑在自己的线程（自带消息循环）上：钉图窗口不激活、拿不到键盘焦点（ADR 0013）。
//!
//! 回调核对上屏区域和光标下的窗口，再由 [`KeyGate`] 判断是否拦下，投给界面线程；
//! 其余放行。表由界面线程发布，回调只在锁里取一个 `Arc`。回调送达得太晚时（系统可能已因超时
//! 移除钩子）重装，并报给编排写日志。
//!
//! Alt（#198）：按下、松开都报给界面线程（同组钉图的细边框），从不拦。这次按着 Alt 时在钉图上
//! 按下过或滚过（[`alt_used`]），松开时先补一对没有用处的键再松开 Alt：否则前台的程序只看到
//! “Alt 按下又松开”，会激活它的菜单栏。

use std::cell::{Cell, RefCell};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{
    ERROR_INVALID_HOOK_HANDLE, ERROR_RETRY, HANDLE, HWND, LPARAM, LRESULT, POINT, WAIT_FAILED,
    WAIT_OBJECT_0, WAIT_TIMEOUT, WPARAM,
};
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::System::Threading::{
    CallbackMayRunLong, CloseThreadpoolWork, CreateEventW, CreateThreadpoolWork,
    GetCurrentThreadId, PTP_CALLBACK_INSTANCE, PTP_WORK, SetEvent, SubmitThreadpoolWork,
    WaitForSingleObject, WaitForThreadpoolWorkCallbacks,
};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetThreadDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT,
    KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY, VK_CONTROL, VK_LMENU, VK_LWIN, VK_MENU, VK_RMENU,
    VK_RWIN, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetCursorPos, HC_ACTION, HHOOK, KBDLLHOOKSTRUCT, LLKHF_INJECTED, MSG,
    MWMO_INPUTAVAILABLE, MsgWaitForMultipleObjectsEx, PM_NOREMOVE, PM_REMOVE, PeekMessageW,
    PostMessageW, PostThreadMessageW, QS_ALLINPUT, SetWindowsHookExW, UnhookWindowsHookEx,
    WH_KEYBOARD_LL, WM_APP, WM_KEYDOWN, WM_QUIT, WM_SYSKEYDOWN,
};

use super::foreground;
use super::hit::Snapshot;
use super::input::{KeyPosts, key_from_vk, vk_from_key};
use crate::keys::{Key, KeyContext, KeyGate, Mods, PRESS_TIMEOUT, Verdict, late_ms};
use crate::trace::{Step, Trace};
use crate::{HookEvent, HookFailure, KeyHandoff, Reinstall};

/// 回调返回后，在消息循环里处理键盘诊断与重装。
const WM_WORK: u32 = WM_APP + 1;
/// 两次重装至少隔这么久（一阵卡顿里每个按键都会晚）。
const REINSTALL_GAP: Duration = Duration::from_secs(1);
/// 松开 Alt 前补的键：没有分配用途的虚拟键码（与 AutoHotkey 的“菜单遮罩”相同）。
const MASK_KEY: u16 = 0xE8;
// One state per shell. Workers are joined before replacement. Only the UI
// marks a gesture as used, and only the worker updates the reported state.
struct AltState {
    generation: isize,
    observed: AtomicBool,
    reported: AtomicBool,
    used: AtomicBool,
}

impl Default for AltState {
    fn default() -> Self {
        static NEXT: AtomicIsize = AtomicIsize::new(1);
        Self {
            generation: NEXT.fetch_add(1, Ordering::Relaxed),
            observed: AtomicBool::new(false),
            reported: AtomicBool::new(false),
            used: AtomicBool::new(false),
        }
    }
}

impl AltState {
    fn update(&self, down: bool, post: impl FnOnce(bool) -> Result<(), i32>) -> Result<(), i32> {
        if !self.observed.swap(down, Ordering::Relaxed) && down {
            self.used.store(false, Ordering::Relaxed);
        }
        self.retry(post)
    }

    fn retry(&self, post: impl FnOnce(bool) -> Result<(), i32>) -> Result<(), i32> {
        let down = self.observed.load(Ordering::Relaxed);
        if self.reported.load(Ordering::Relaxed) != down {
            post(down)?;
            self.reported.store(down, Ordering::Relaxed);
        }
        Ok(())
    }

    fn reconcile(&self, down: bool, post: impl FnOnce(bool) -> Result<(), i32>) -> Result<(), i32> {
        // A sampled release must never send a mask key or swallow a later up.
        if !down {
            self.used.store(false, Ordering::Relaxed);
        }
        self.observed.store(down, Ordering::Relaxed);
        self.retry(post)
    }

    fn take_mask(&self) -> bool {
        self.used.swap(false, Ordering::Relaxed)
    }
}

thread_local! {
    static UI_KEYS: RefCell<Option<Arc<KeyPosts>>> = const { RefCell::new(None) };
    static UI_ALT: RefCell<Option<Arc<AltState>>> = const { RefCell::new(None) };
}

pub(super) fn current_host(generation: isize) -> bool {
    UI_ALT.with_borrow(|slot| matches!(slot, Some(alt) if alt.generation == generation))
}

pub(super) fn take_key(ticket: usize, generation: isize) -> Option<crate::PinInput> {
    if !current_host(generation) {
        return None;
    }
    UI_KEYS.with_borrow(|keys| keys.as_ref()?.take(ticket, Instant::now()))
}

/// 按着 Alt 在钉图上按下或滚了滚轮（界面线程）：松开 Alt 时不让前台程序激活菜单栏。
pub(super) fn alt_used() {
    UI_ALT.with_borrow(|slot| {
        if let Some(alt) = slot {
            alt.used.store(true, Ordering::Relaxed);
        }
    });
}

/// 兜底：系统移除钩子之后不再有回调，晚到的回调也就看不到。每隔这么久没有按着的键时悄悄重装一次。
const REFRESH: Duration = Duration::from_secs(30);
const REPORT_GAP: Duration = Duration::from_secs(2);

/// 发给宿主窗口的消息号。
#[derive(Clone, Copy)]
pub(super) struct Messages {
    /// 拦下的按键，参数见 [`KeyPosts`]。
    pub key: u32,
    /// Alt 按下（`wParam` 1）或松开（0）。
    pub alt: u32,
}

struct Shared {
    alt: Arc<AltState>,
    posts: Arc<KeyPosts>,
    table: Mutex<Arc<Snapshot>>,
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
    static ACTIVE: Cell<bool> = const { Cell::new(false) };
    static THREAD: Cell<u32> = const { Cell::new(0) };
    static ALT_RETRY: Cell<Option<Instant>> = const { Cell::new(None) };
    static REPORTS: RefCell<Reports> = RefCell::new(Reports::default());
    static LATE: Cell<Option<u32>> = const { Cell::new(None) };
    static ALT_POST_ERROR: Cell<Option<i32>> = const { Cell::new(None) };
}

struct Stop {
    event: OwnedHandle,
    requested: AtomicBool,
}

impl Stop {
    fn new() -> windows::core::Result<Self> {
        // SAFETY: unnamed manual-reset event, uniquely owned until all waits finish.
        let event = unsafe { CreateEventW(None, true, false, None)? };
        Ok(Self {
            event: unsafe { OwnedHandle::from_raw_handle(event.0) },
            requested: AtomicBool::new(false),
        })
    }

    fn handle(&self) -> HANDLE {
        HANDLE(self.event.as_raw_handle())
    }

    fn signal(&self) -> windows::core::Result<()> {
        self.requested.store(true, Ordering::Release);
        // SAFETY: the owner outlives the call.
        unsafe { SetEvent(self.handle()) }
    }

    fn cancelled(&self, delay: u32) -> bool {
        // SAFETY: the event stays live throughout the interruptible backoff.
        self.requested.load(Ordering::Acquire)
            || unsafe { WaitForSingleObject(self.handle(), delay) } != WAIT_TIMEOUT
            || self.requested.load(Ordering::Acquire)
    }

    fn wait_for_input(&self, ms: u32) -> windows::core::Result<bool> {
        // SAFETY: the stop handle comes before queue input. A timeout drives
        // refresh even when WM_TIMER cannot be allocated or is starved.
        let result = unsafe {
            MsgWaitForMultipleObjectsEx(
                Some(&[self.handle()]),
                ms,
                QS_ALLINPUT,
                MWMO_INPUTAVAILABLE,
            )
        };
        match result {
            WAIT_FAILED => Err(windows::core::Error::from_thread()),
            WAIT_OBJECT_0 => Ok(false),
            _ => Ok(!self.requested.load(Ordering::Acquire)),
        }
    }
}

struct Host {
    shared: Arc<Shared>,
    stop: Stop,
    gate: Mutex<KeyGate>,
}

struct Listener {
    host: Arc<Host>,
    work: PTP_WORK,
}

impl Listener {
    fn start(shared: Arc<Shared>) -> windows::core::Result<Self> {
        let host = Arc::new(Host {
            shared,
            stop: Stop::new()?,
            gate: Mutex::default(),
        });
        // SAFETY: Listener holds this Arc until Drop drains the single submission.
        let context = Arc::as_ptr(&host).cast_mut().cast();
        let work = unsafe { CreateThreadpoolWork(Some(monitor), Some(context), None)? };
        unsafe { SubmitThreadpoolWork(work) };
        Ok(Self { host, work })
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        if let Err(error) = self.host.stop.signal() {
            failed(&self.host.shared, HookFailure::MessageLoop, error);
        }
        // SAFETY: cancel pending startup or wait for the monitor to join its
        // last worker before the host HWND and callback context can be reused.
        unsafe {
            WaitForThreadpoolWorkCallbacks(self.work, true);
            CloseThreadpoolWork(self.work);
        }
    }
}

unsafe extern "system" fn monitor(
    instance: PTP_CALLBACK_INSTANCE,
    context: *mut std::ffi::c_void,
    _: PTP_WORK,
) {
    // SAFETY: Listener owns the strong reference for the entire callback.
    let host = unsafe {
        let _ = CallbackMayRunLong(instance);
        let ptr = context.cast::<Host>();
        Arc::increment_strong_count(ptr);
        Arc::from_raw(ptr)
    };
    if supervise(|ms| host.stop.cancelled(ms), || attempt(&host)) && !host.stop.cancelled(0) {
        // ERROR_RETRY marks the end of this host's budget, after the specific failures.
        (host.shared.report)(HookEvent::Failed {
            stage: HookFailure::StartThread,
            code: ERROR_RETRY.0 as i32,
        });
    }
}

// A successful installation never resets the budget: even an immediate
// install/exit cycle can only create five threads per host.
fn supervise(mut cancelled: impl FnMut(u32) -> bool, mut attempt: impl FnMut()) -> bool {
    for delay in [0, 250, 1000, 4000, 16000] {
        if cancelled(delay) {
            return false;
        }
        attempt();
    }
    true
}

fn attempt(host: &Arc<Host>) {
    let worker = host.clone();
    let outcome = observe(|ready| {
        std::thread::Builder::new()
            .name("pin-shell keyboard hook".into())
            .spawn(move || run(worker, ready))
    });
    match outcome {
        Ok(Some(code)) if !host.stop.cancelled(0) => {
            (host.shared.report)(HookEvent::Failed {
                stage: HookFailure::MessageLoop,
                code,
            });
        }
        Ok(_) => {}
        Err(error) => {
            (host.shared.report)(HookEvent::Failed {
                stage: HookFailure::StartThread,
                code: error.raw_os_error().unwrap_or_default(),
            });
        }
    }
}

// Only the monitor waits. None means startup ended before acknowledgment.
// Once installed, a normal return without stop is an unexpected exit too.
fn observe(
    spawn: impl FnOnce(mpsc::Sender<()>) -> std::io::Result<std::thread::JoinHandle<()>>,
) -> std::io::Result<Option<i32>> {
    let (ready, installed) = mpsc::channel();
    let thread = spawn(ready)?;
    let listening = installed.recv().is_ok();
    let panicked = thread.join().is_err();
    Ok((panicked || listening).then_some(i32::from(panicked)))
}

pub(super) struct Hook {
    shared: Arc<Shared>,
    listener: Option<Listener>,
}

impl Hook {
    pub fn start(
        target: HWND,
        messages: Messages,
        report: impl Fn(HookEvent) + Send + Sync + 'static,
    ) -> Hook {
        let shared = Arc::new(Shared {
            alt: Arc::default(),
            posts: Arc::default(),
            table: Mutex::new(Arc::new(Snapshot::default())),
            epoch: Instant::now(),
            capture_until_ms: AtomicU64::new(0),
            target: target.0 as isize,
            messages,
            report: Box::new(report),
        });
        UI_KEYS.set(Some(shared.posts.clone()));
        UI_ALT.set(Some(shared.alt.clone()));
        let listener = Listener::start(shared.clone())
            .map_err(|e| failed(&shared, HookFailure::StartThread, e))
            .ok();
        Hook { shared, listener }
    }

    pub fn draining_keys(&self) -> bool {
        self.shared.draining_keys()
    }

    /// 换上新的表（钉图窗口、拦哪些键）。
    pub fn publish(&self, table: Snapshot) {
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
        if current_host(self.shared.alt.generation) {
            UI_KEYS.set(None);
            UI_ALT.set(None);
        }
        self.listener = None;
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

fn install(shared: &Shared, slot: bool) -> Option<Installed> {
    let callback = if slot { secondary } else { primary };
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
            let down = held(VK_MENU.0);
            let result = shared.alt.reconcile(down, |held| post_alt(shared, held));
            check_alt_post(result);
            Some(Installed(h))
        }
        Err(e) => {
            failed(shared, HookFailure::Install, e);
            None
        }
    }
}

// Different entry points distinguish the two links even for a passed key
// that calls the next hook. No timestamps or key identities are deduplicated.
fn owns_input(slot: bool) -> bool {
    ACTIVE.get() == slot
}

fn replace<T>(current: &mut T, install: impl FnOnce(bool) -> Option<T>) -> Option<T> {
    let next = !ACTIVE.get();
    let new = install(next)?;
    ACTIVE.set(next);
    Some(std::mem::replace(current, new))
}

struct Installed(HHOOK);

impl Installed {
    fn remove(self) -> windows::core::Result<()> {
        let handle = self.0;
        std::mem::forget(self);
        // SAFETY: consumed on the installing thread.
        unsafe { UnhookWindowsHookEx(handle) }
    }
}

impl Drop for Installed {
    fn drop(&mut self) {
        // SAFETY: also covers unwinding and every early return.
        let _ = unsafe { UnhookWindowsHookEx(self.0) };
    }
}

struct Session(Arc<Host>);

impl Drop for Session {
    fn drop(&mut self) {
        // Only one worker runs at a time. Transfer ownership outside the callback.
        let mut saved = self.0.gate.lock().unwrap_or_else(|e| e.into_inner());
        *saved = GATE.take();
        SHARED.set(None);
    }
}

fn run(host: Arc<Host>, ready: mpsc::Sender<()>) {
    let shared = &host.shared;
    // SAFETY: set DPI awareness and create this thread's queue before installing.
    unsafe {
        let dpi = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        if dpi.0.is_null() {
            let error = windows::core::Error::from_thread();
            failed(shared, HookFailure::Install, error);
            return;
        }
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        THREAD.set(GetCurrentThreadId());
    }
    if host.stop.cancelled(0) {
        return;
    }
    let _session = Session(host.clone());
    let mut saved = host.gate.lock().unwrap_or_else(|e| e.into_inner());
    GATE.set(std::mem::take(&mut *saved));
    drop(saved);
    SHARED.set(Some(shared.clone()));
    let Some(mut hook) = install(shared, false) else {
        return;
    };
    if host.stop.cancelled(0) || ready.send(()).is_err() {
        return;
    }
    let _watch = foreground::Watch::start(foreground_changed)
        .map_err(|e| failed(shared, HookFailure::ForegroundWatch, e))
        .ok();
    let mut last_reinstall: Option<Instant> = None;
    let mut last_alt_failure: Option<Instant> = None;
    let mut refresh = Instant::now() + REFRESH;
    let mut msg = MSG::default();
    loop {
        let deadline = ALT_RETRY.get().map_or(refresh, |at| at.min(refresh));
        let remaining = deadline.saturating_duration_since(Instant::now());
        let ms = remaining.as_nanos().div_ceil(1_000_000) as u32;
        match host.stop.wait_for_input(ms) {
            Ok(false) => return,
            Err(error) => {
                failed(shared, HookFailure::MessageLoop, error);
                return;
            }
            Ok(true) => {}
        }
        // SAFETY: Peek dispatches sent hook calls even without a posted message.
        // Check stop between messages, including under a continuously full queue.
        let posted = unsafe { PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE) }.as_bool();
        if host.stop.requested.load(Ordering::Acquire) || (posted && msg.message == WM_QUIT) {
            return;
        }
        flush_reports(shared);
        if ALT_RETRY.get().is_some_and(|at| Instant::now() >= at) {
            ALT_RETRY.set(None);
            if let Err(code) = shared.alt.retry(|down| post_alt(shared, down)) {
                ALT_POST_ERROR.set(Some(code));
            }
        }
        if let Some(code) = ALT_POST_ERROR.take()
            && last_alt_failure.is_none_or(|at| at.elapsed() >= REPORT_GAP)
        {
            last_alt_failure = Some(Instant::now());
            (shared.report)(HookEvent::Failed {
                stage: HookFailure::AltPost,
                code,
            });
        }
        let late = LATE
            .take()
            .filter(|_| last_reinstall.is_none_or(|at| at.elapsed() >= REINSTALL_GAP));
        let periodic = Instant::now() >= refresh;
        if periodic {
            refresh = Instant::now() + REFRESH;
        }
        if !(late.is_some() || periodic && keys_idle()) {
            continue;
        }
        last_reinstall = Some(Instant::now());
        let Some(old) = replace(&mut hook, |slot| install(shared, slot)) else {
            continue;
        };
        let removed = old.remove();
        if let Err(error) = &removed
            && error.code() != windows::core::HRESULT::from_win32(ERROR_INVALID_HOOK_HANDLE.0)
        {
            // Never reuse a callback slot if the old link might still be live.
            failed(shared, HookFailure::MessageLoop, error.clone());
            return;
        }
        let reason = late
            .map(Reinstall::Late)
            .or_else(|| removed.err().map(|e| Reinstall::Missing(Some(e.code().0))));
        if let Some(reason) = reason {
            (shared.report)(HookEvent::Reinstalled(reason));
        }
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

#[derive(Clone, Copy)]
struct KeyTime {
    at: Instant,
    late: Option<u32>,
}

impl KeyTime {
    fn new(event: u32, now: u32) -> Self {
        let age = now.wrapping_sub(event) as i32;
        let elapsed = Duration::from_millis(age.max(0) as u64);
        let at = Instant::now();
        Self {
            at: at.checked_sub(elapsed).unwrap_or(at),
            late: late_ms(event, now),
        }
    }
}

unsafe extern "system" fn primary(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe { callback(false, code, wp, lp) }
}

unsafe extern "system" fn secondary(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe { callback(true, code, wp, lp) }
}

unsafe fn callback(slot: bool, code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && owns_input(slot) {
        // SAFETY：HC_ACTION 时 lParam 指向系统给的 KBDLLHOOKSTRUCT，回调期间有效。
        let k = unsafe { &*(lp.0 as *const KBDLLHOOKSTRUCT) };
        // SAFETY：无参数。
        let time = KeyTime::new(k.time, unsafe { GetTickCount() });
        if let Some(late) = time.late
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
        if decide(k.vkCode, down, injected, time) {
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

fn post_alt(shared: &Shared, down: bool) -> Result<(), i32> {
    post(
        shared,
        shared.messages.alt,
        usize::from(down),
        shared.alt.generation,
    )
}

fn check_alt_post(result: Result<(), i32>) {
    if let Err(code) = result {
        // One deferred retry of the latest state, never a loop in the hook.
        if ALT_RETRY.get().is_none() {
            ALT_RETRY.set(Some(Instant::now() + Duration::from_millis(250)));
        }
        if ALT_POST_ERROR.replace(Some(code)).is_none() {
            wake_reports();
        }
    } else {
        ALT_RETRY.set(None);
    }
}

/// Alt 按下、松开：状态变了报给界面线程。返回要不要拦下这次松开（已改为补发遮罩键再松开）。
fn alt(vk: u32, down: bool) -> bool {
    let Some(shared) = SHARED.with_borrow(Clone::clone) else {
        return false;
    };
    let result = shared.alt.update(down, |held| post_alt(&shared, held));
    check_alt_post(result);
    if down || !shared.alt.take_mask() {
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
fn decide(vk: u32, down: bool, injected: bool, time: KeyTime) -> bool {
    let Some(key) = key_from_vk(vk) else {
        return false;
    };
    let Some(shared) = SHARED.with(|s| s.borrow().clone()) else {
        return false;
    };
    let swallowed = decide_key(&shared, key, down, injected, time);
    shared.reserve(GATE.with_borrow(KeyGate::last_capture));
    swallowed
}

fn decide_key(shared: &Shared, key: Key, down: bool, injected: bool, time: KeyTime) -> bool {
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
    if time.late.is_some() || (repeat && !captured) {
        return GATE.with_borrow_mut(|gate| gate.unavailable(key));
    }
    let generation = Trace::generation();
    let Ok(snapshot) = shared.table.try_lock().map(|snapshot| {
        // Reserve before releasing the snapshot lock: the UI may publish an
        // empty table and check for outstanding ups before PostMessage returns.
        if !snapshot.table.pins.is_empty() {
            shared.reserve(Some(Instant::now()));
        }
        snapshot.clone()
    }) else {
        return GATE.with_borrow_mut(|gate| gate.unavailable(key));
    };
    let table = &snapshot.table;
    let stamp = table.keys.stamp(time.at);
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
    let mut hit = table.hit(key, cursor.as_ref().ok().map(|()| (p.x, p.y)));
    hit.pin = hit.pin.filter(|&pin| {
        snapshot.confirms(pin, p)
            && shared
                .table
                .try_lock()
                .is_ok_and(|current| Arc::ptr_eq(&current, &snapshot))
    });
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
                shared
                    .posts
                    .send(captured, stamp, trace, |ticket| {
                        post(shared, shared.messages.key, ticket, shared.alt.generation)
                    })
                    .map_err(KeyHandoff::PostFailed)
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
    fn alt_survives_restart_and_reconciles_a_release_during_backoff() {
        let alt = AltState::default();
        let mut sent = Vec::new();
        let mut post = |down| {
            sent.push(down);
            Ok(())
        };
        alt.update(true, &mut post).unwrap();
        alt.used.store(true, Ordering::Relaxed);
        alt.reconcile(true, &mut post).unwrap();
        alt.update(true, &mut post).unwrap();
        assert!(alt.take_mask());
        alt.update(false, &mut post).unwrap();
        alt.update(true, &mut post).unwrap();
        alt.used.store(true, Ordering::Relaxed);
        alt.reconcile(false, &mut post).unwrap();
        assert!(!alt.take_mask());
        alt.update(false, &mut post).unwrap();
        assert_eq!(sent, [true, false, true, false]);
    }

    #[test]
    fn failed_alt_posts_are_not_acknowledged_or_replayed_into_a_new_host() {
        let alt = AltState::default();
        assert_eq!(alt.update(true, |_| Err(1)), Err(1));
        alt.update(false, |_| unreachable!()).unwrap();
        alt.reconcile(true, |down| {
            assert!(down);
            Ok(())
        })
        .unwrap();
        assert_eq!(alt.reconcile(false, |_| Err(2)), Err(2));
        let next = Arc::new(AltState::default());
        UI_ALT.set(Some(next.clone()));
        assert!(!current_host(alt.generation));
        assert!(current_host(next.generation));
        alt_used();
        assert!(next.take_mask());
        assert!(!alt.take_mask());
        UI_ALT.set(None);
        next.reconcile(false, |_| unreachable!()).unwrap();
        alt.retry(|down| {
            assert!(!down);
            Ok(())
        })
        .unwrap();
        alt.retry(|_| unreachable!()).unwrap();
        next.reconcile(true, |down| {
            assert!(down);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn another_host_cannot_spend_a_reused_ticket_number() {
        let old = AltState::default();
        let current = Arc::new(AltState::default());
        let posts = Arc::new(KeyPosts::default());
        UI_ALT.set(Some(current.clone()));
        UI_KEYS.set(Some(posts.clone()));
        let captured = crate::keys::Captured {
            pin: PinId(1),
            key: Key::Escape,
            shift: false,
            repeat: false,
        };
        let stamp = crate::MenuKeyGate::default().stamp(Instant::now() + REPORT_GAP);
        posts
            .send(captured, stamp, Trace::default(), |_| Ok(()))
            .unwrap();
        assert!(take_key(1, old.generation).is_none());
        assert!(take_key(1, current.generation).is_some());
        assert!(take_key(1, current.generation).is_none());
        UI_KEYS.set(None);
        UI_ALT.set(None);
    }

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
    fn spawn_install_and_exit_failures_reach_the_next_attempt() {
        let count = Cell::new(0);
        let exhausted = supervise(
            |_| count.get() == 4,
            || {
                let n = count.get();
                let result = observe(|ready| {
                    if n == 0 {
                        return Err(std::io::Error::other("spawn"));
                    }
                    std::thread::Builder::new().spawn(move || {
                        if n >= 2 {
                            ready.send(()).unwrap();
                        }
                        if n == 2 {
                            panic!("unexpected exit");
                        }
                    })
                });
                match n {
                    0 => assert!(result.is_err()),
                    1 => assert_eq!(result.unwrap(), None),
                    2 => assert_eq!(result.unwrap(), Some(1)),
                    _ => assert_eq!(result.unwrap(), Some(0)),
                }
                count.set(n + 1);
            },
        );
        assert!(!exhausted);
        assert_eq!(count.get(), 4);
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
            alt: Arc::default(),
            posts: Arc::default(),
            table: Mutex::new(Arc::new(Snapshot::default())),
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
        let fresh = KeyTime::new(u32::MAX - 100, 98);
        assert_eq!(fresh.late, None);
        let late = KeyTime::new(u32::MAX - 100, 100);
        assert!(late.late.is_some());
        assert!(!decide(r, true, false, late));
        assert!(GATE.with_borrow(|g| g.repeating(Key::Letter('R'))));
        assert!(decide(esc, true, false, late));
        let decide = |vk, down, injected| decide(vk, down, injected, KeyTime::new(1, 1));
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
