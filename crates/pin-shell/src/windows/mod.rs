//! Windows 适配器：每个槽一个 `WS_EX_NOREDIRECTIONBITMAP` 窗口，各挂一个 DComp 目标与根 visual，
//! 两个槽（所有钉图）共用一个 `IDCompositionDesktopDevice`。换上就是一次 `Commit` 里同时改两个
//! visual 的不透明度；等合成器收下备用槽在时钟线程上做（[`clock`]），界面线程不调 `DwmFlush`。
//!
//! 用法：在界面线程（Tauri 的主线程）上 [`WinShell::new`]，窗口消息由那个线程的消息循环分发；
//! 没有别的消息循环时（工具、测试）调 [`dispatch_pending`]。进程必须是 Per-Monitor V2（Tauri 已设）。

mod clock;
pub(crate) mod foreground;
mod hit;
mod hook;
mod input;
mod monitors;
mod proc;
mod tools;
mod window;

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::DirectComposition::{
    DCompositionCreateDevice3, IDCompositionDesktopDevice,
};
use windows::Win32::UI::HiDpi::{
    AreDpiAwarenessContextsEqual, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    GetThreadDpiAwarenessContext, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::SetCapture;
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyWindow, DispatchMessageW, GW_HWNDPREV, GWL_EXSTYLE, GetForegroundWindow, GetWindow,
    GetWindowLongW, HWND_TOPMOST, KillTimer, MSG, PM_REMOVE, PeekMessageW, SET_WINDOW_POS_FLAGS,
    SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER,
    SWP_SHOWWINDOW, SetCursor, SetForegroundWindow, SetTimer, SetWindowLongW, SetWindowPos,
    TranslateMessage, WS_EX_LAYERED, WS_EX_TRANSPARENT,
};

use crate::displays::{Display, DisplayWatch};
use crate::keys::PinKeys;
use crate::slots::Slots;
use crate::types::{PinCursor, PinId, PinInput, ShellError};
use crate::{PinShell, ScreenRect};
use window::Slot;

fn err(context: &str, e: windows::core::Error) -> ShellError {
    ShellError(format!("{context}：{e}"))
}

/// 处理本线程排着的窗口消息。只给没有别的消息循环的宿主（工具、测试）用；Tauri 里 tao 的循环会分发。
pub fn dispatch_pending() {
    let mut msg = MSG::default();
    // SAFETY：`msg` 由本函数持有；分发本线程的消息。
    unsafe {
        while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}

pub use foreground::{ForegroundProcess, Integrity};
pub use proc::DrainTarget;

struct WinPin {
    slots: Slots,
    windows: [Slot; 2],
    click_through: bool,
    /// 调 `swap` 的时刻，报 `Swapped` 时算等了多久。
    swap_at: Option<Instant>,
    /// 换下的槽与换下的时刻：过两个刷新周期、槽上没有按着的指针时收起。
    retire: Option<(usize, Instant)>,
}

/// 平台层的状态。宿主窗口过程（时钟、钩子线程投来的消息）也要用，所以放在 `Rc<RefCell<_>>` 里。
pub(crate) struct State {
    dcomp: IDCompositionDesktopDevice,
    host: HWND,
    pins: BTreeMap<PinId, WinPin>,
    partial: BTreeMap<PinId, [Option<window::Ticket>; 2]>,
    /// 钉图从上到下。
    order: crate::order::Order,
    keys: PinKeys,
    refresh: Duration,
    watch: DisplayWatch,
    hook: hook::Hook,
    clock: clock::Clock,
}

/// Windows 的 [`PinShell`]。不能跨线程：所有方法都在建它的那个线程上调。
pub struct WinShell {
    state: Rc<RefCell<State>>,
}

impl WinShell {
    /// 在界面线程上建平台层：注册窗口类、建宿主窗口与 DComp 设备，起时钟线程和键盘钩子线程。
    /// `wake` 在有新输入或通知时（在本线程上）调用，提醒宿主找机会 [`PinShell::pump`]；它不能同步
    /// 回调平台层（可能正处在平台层的方法里），应当投递到事件循环里再 pump。
    pub fn new(wake: impl Fn() + 'static) -> Result<WinShell, ShellError> {
        Self::with_hook_events(move |_, _| wake(), |_| {})
    }

    /// `wake` also carries the shortcut that triggered the wake, if any. Hook diagnostics take
    /// a separate route so a failed window post or input pump cannot hide them. The report
    /// callback only enqueues work and is never called inside WH_KEYBOARD_LL.
    pub fn with_hook_events(
        wake: impl Fn(Option<crate::Key>, crate::trace::Trace) + 'static,
        report: impl Fn(crate::HookEvent) + Send + Sync + 'static,
    ) -> Result<WinShell, ShellError> {
        if proc::bound() {
            return Err(ShellError("这个线程上已经有一个 WinShell".into()));
        }
        // SAFETY：设置进程 DPI 感知（已设过时失败，忽略）并读回本线程的。
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            if !AreDpiAwarenessContextsEqual(
                GetThreadDpiAwarenessContext(),
                DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
            )
            .as_bool()
            {
                return Err(ShellError(
                    "进程不是 Per-Monitor V2，钉图坐标会被系统缩放".into(),
                ));
            }
        }
        window::register(Some(proc::slot_proc), Some(proc::host_proc))
            .map_err(|e| err("注册窗口类", e))?;
        let host = window::create_host().map_err(|e| err("建宿主窗口", e))?;
        let cleanup = |error: ShellError| {
            // SAFETY: newly created host, no hook or binding installed yet.
            let _ = unsafe { DestroyWindow(host) };
            error
        };
        // SAFETY：不需要参数。
        let dcomp: IDCompositionDesktopDevice = unsafe { DCompositionCreateDevice3(None) }
            .map_err(|e| cleanup(err("建 DComp 设备", e)))?;
        let clock = clock::Clock::start(host, proc::WM_COMPOSED)
            .map_err(|e| cleanup(ShellError(e.to_string())))?;
        let mut watch = DisplayWatch::default();
        watch.update(monitors::layouts());
        let state = Rc::new(RefCell::new(State {
            dcomp,
            host,
            pins: BTreeMap::new(),
            partial: BTreeMap::new(),
            order: Default::default(),
            keys: PinKeys::none(),
            refresh: clock::refresh_period(),
            watch,
            hook: hook::Hook::start(
                host,
                hook::Messages {
                    key: proc::WM_PIN_KEY,
                    alt: proc::WM_PIN_ALT,
                },
                report,
            ),
            clock,
        }));
        proc::bind(&state, host, Rc::new(wake));
        // SAFETY：本线程的宿主窗口；颜色配置文件改了没有系统通知，两秒看一次。
        unsafe { SetTimer(Some(host), proc::DISPLAY_TIMER, 2000, None) };
        Ok(WinShell { state })
    }

    /// Install an asynchronous UI turn, scoped to this shell's lifetime.
    pub fn drain_target(&self, run: impl Fn() + 'static) -> DrainTarget {
        proc::install(self.state.borrow().host, Rc::new(run))
    }

    /// Move the current thread's input into the application FIFO inside the wake callback.
    /// This only takes the queue, never borrowing the shell or calling the orchestrator.
    pub fn take_pending() -> Option<PinInput> {
        proc::pop()
    }

    /// Keep the hook alive only for outstanding releases, never for passed keys.
    pub fn draining_keys(&self) -> bool {
        self.state.borrow().hook.draining_keys()
    }

    /// 看得见的槽的窗口句柄（按整数）：应用壳据此查哪些窗口盖在钉图上（F1 截图冻结时的遮挡）。
    pub fn window_handle(&self, pin: PinId) -> Option<isize> {
        let s = self.state.borrow();
        let p = s.pins.get(&pin)?;
        Some(p.windows[p.slots.visible()].hwnd.0 as isize)
    }
}

impl Drop for WinShell {
    fn drop(&mut self) {
        let pins: Vec<PinId> = {
            let state = self.state.borrow();
            state
                .pins
                .keys()
                .chain(state.partial.keys())
                .copied()
                .collect()
        };
        for pin in pins {
            self.close(pin);
        }
        proc::unbind();
        // 先停钩子、时钟两个线程，它们不会再往宿主窗口投消息，再销毁窗口。
        let host = {
            let mut s = self.state.borrow_mut();
            s.hook.stop();
            s.clock.stop();
            s.host
        };
        // SAFETY：本线程的宿主窗口。
        unsafe {
            let _ = KillTimer(Some(host), proc::DISPLAY_TIMER);
            let _ = DestroyWindow(host);
        }
    }
}

fn set_pos(hwnd: HWND, after: Option<HWND>, rect: Option<ScreenRect>, flags: SET_WINDOW_POS_FLAGS) {
    let (x, y, w, h) = rect.map_or((0, 0, 0, 0), |r| {
        (r.x, r.y, r.width as i32, r.height as i32)
    });
    // SAFETY：本线程的窗口；所有调用都带 SWP_NOACTIVATE。
    let _ = unsafe {
        SetWindowPos(
            hwnd,
            after,
            x,
            y,
            w,
            h,
            flags | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        )
    };
}

// Layered + transparent skips new hits without surrendering implicit pen capture.
fn pass_through(hwnd: HWND, on: bool) {
    let bits = (WS_EX_LAYERED | WS_EX_TRANSPARENT).0;
    // SAFETY: UI-owned slot, change only these two extended style bits.
    unsafe {
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        let next = if on { ex | bits } else { ex & !bits };
        if next != ex {
            SetWindowLongW(hwnd, GWL_EXSTYLE, next as i32);
        }
    }
}

impl WinPin {
    fn cancel_swap(&mut self) {
        self.slots.cancel_swap();
        self.swap_at = None;
        let slot = self.slots.standby();
        let s = &mut self.windows[slot];
        if !s.shown {
            return;
        }
        pass_through(s.hwnd, true);
        if pressed(s.hwnd) {
            self.retire = Some((slot, Instant::now()));
        } else {
            hide_slot(s);
            self.retire = None;
        }
    }
}

fn pressed(hwnd: HWND) -> bool {
    // SAFETY: read only on the owning UI thread.
    unsafe { window::slot_data(hwnd) }.is_some_and(|d| d.mouse_pressed.get() || d.ink.pressed())
}

fn hide_slot(s: &mut Slot) {
    set_pos(
        s.hwnd,
        None,
        None,
        SWP_HIDEWINDOW | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
    );
    s.shown = false;
}

impl State {
    fn pin(&mut self, pin: PinId) -> Option<&mut WinPin> {
        let p = self.pins.get_mut(&pin);
        debug_assert!(p.is_some(), "钉图 {pin:?} 不存在或已关");
        p
    }

    /// 把钩子要查的表换成现在的样子。
    fn publish(&self) {
        let mut snapshot = hit::Snapshot::default();
        snapshot.table.keys = self.keys.clone();
        for id in self.order.front_to_back() {
            let pin = &self.pins[id];
            snapshot.table.visible |= pin.slots.window().is_some();
            snapshot.add(*id, pin);
        }
        self.hook.publish(snapshot);
    }

    fn commit(&self) {
        // SAFETY：设备有效；把所有排着的 visual 改动一次提交。
        let _ = unsafe { self.dcomp.Commit() };
    }

    fn composed(&mut self, ticket: u64, ready: bool) -> Vec<PinInput> {
        let Some((&pin, p)) = self
            .pins
            .iter_mut()
            .find(|(_, p)| p.slots.pending() == Some(ticket))
        else {
            return Vec::new();
        };
        let old = p.slots.visible();
        let new = p.slots.standby();
        // SAFETY: both visuals belong to this device. Publish only after Commit succeeds.
        let committed = ready
            && unsafe {
                p.windows[new]
                    .visual
                    .SetOpacity2(1.0)
                    .and_then(|_| p.windows[old].visual.SetOpacity2(0.0))
                    .and_then(|_| self.dcomp.Commit())
                    .is_ok()
            };
        if !committed {
            if ready {
                // SAFETY: overwrite even partially queued changes before any later Commit.
                unsafe {
                    let _ = p.windows[new].visual.SetOpacity2(0.0);
                    let _ = p.windows[old].visual.SetOpacity2(1.0);
                    let _ = self.dcomp.Commit();
                }
            }
            p.cancel_swap();
            return Vec::new();
        }
        let now = Instant::now();
        p.slots.complete(ticket).expect("matched pending ticket");
        p.retire = Some((old, now));
        let waited_ms = p
            .swap_at
            .take()
            .map_or(0.0, |t| t.elapsed().as_secs_f64() * 1000.0);
        let (old, new) = (p.windows[old].hwnd, p.windows[new].hwnd);
        pass_through(old, true);
        pass_through(new, p.click_through);
        // SAFETY：只读前台窗口句柄。
        let foreground = unsafe { GetForegroundWindow() };
        // 钉图为收快捷键当了前台（`proc::take_keys`）：换下的槽收起时前台会落回别的程序，先交给新槽。
        if foreground == old {
            // SAFETY：本线程的槽窗口；本进程是前台，可以换。成为前台会把新槽提到最上面，
            // 放回它原来的位置，叠放顺序仍与 `order`（钩子查的表）一致。
            let above = unsafe {
                let above = GetWindow(new, GW_HWNDPREV).ok();
                let _ = SetForegroundWindow(new);
                above
            };
            let after = above.unwrap_or(HWND_TOPMOST);
            set_pos(new, Some(after), None, SWP_NOMOVE | SWP_NOSIZE);
        }
        // 拖动中换窗：鼠标捕获交给新槽（笔和触摸的隐式捕获留在旧槽，旧槽等松开再收起）。
        if proc::holds_capture(old) {
            // SAFETY：两个都是本线程的槽窗口；引用只在这里用。
            unsafe {
                if let (Some(o), Some(n)) = (window::slot_data(old), window::slot_data(new)) {
                    o.hand_over(n);
                }
                SetCapture(new);
            }
        }
        self.clock.retire_at(now + self.refresh * 2);
        self.publish();
        vec![PinInput::Swapped { pin, waited_ms }]
    }

    /// 收起到时的换下的槽；槽上还按着指针的等松开（松开时会再来一次）。
    fn retire_due(&mut self) {
        let now = Instant::now();
        let wait = self.refresh * 2;
        let mut later = None;
        for p in self.pins.values_mut() {
            let Some((slot, at)) = p.retire else { continue };
            let s = &mut p.windows[slot];
            if now < at + wait {
                clock::schedule(&mut later, at + wait);
            } else if !pressed(s.hwnd) {
                hide_slot(s);
                p.retire = None;
            }
        }
        if let Some(t) = later {
            self.clock.retire_at(t);
        }
    }

    fn check_displays(&mut self) -> Vec<PinInput> {
        if self.watch.update(monitors::layouts()) {
            vec![PinInput::DisplaysChanged]
        } else {
            Vec::new()
        }
    }

    fn place(&mut self, pin: PinId, slot: usize, rect: ScreenRect, after: HWND) {
        let Some(p) = self.pin(pin) else { return };
        let s = &mut p.windows[slot];
        let mut flags = SET_WINDOW_POS_FLAGS(0);
        if !s.shown {
            flags |= SWP_SHOWWINDOW;
            s.shown = true;
        }
        set_pos(s.hwnd, Some(after), Some(rect), flags);
    }
}

impl PinShell for WinShell {
    fn create_below(
        &mut self,
        pin: PinId,
        above: &std::collections::BTreeSet<PinId>,
    ) -> Result<[wgpu::SurfaceTargetUnsafe; 2], ShellError> {
        let mut s = self.state.borrow_mut();
        if s.pins.contains_key(&pin) || s.partial.contains_key(&pin) {
            return Err(ShellError(format!("钉图 {pin:?} 已经建过")));
        }
        let mut allocated = [None, None];
        let [ink_a, ink_b] = window::Ink::pair();
        let pair =
            window::create_slot(&s.dcomp, pin, 1.0, ink_a, &mut allocated[0]).and_then(|a| {
                window::create_slot(&s.dcomp, pin, 0.0, ink_b, &mut allocated[1]).map(|b| (a, b))
            });
        let (a, b) = match pair {
            Ok(pair) => pair,
            Err(e) => {
                s.partial.insert(pin, allocated);
                drop(s);
                self.close(pin);
                return Err(err("建窗口", e));
            }
        };
        let targets = [a.surface_target(), b.surface_target()];
        s.pins.insert(
            pin,
            WinPin {
                slots: Slots::new(),
                windows: [a, b],
                click_through: false,
                swap_at: None,
                retire: None,
            },
        );
        s.order.insert(pin, above);
        s.commit();
        Ok(targets)
    }

    fn retarget(&mut self, pin: PinId) -> Result<[wgpu::SurfaceTargetUnsafe; 2], ShellError> {
        let mut s = self.state.borrow_mut();
        let dcomp = s.dcomp.clone();
        let p = s
            .pins
            .get_mut(&pin)
            .ok_or_else(|| ShellError(format!("钉图 {pin:?} 不存在")))?;
        // 换窗请求是对旧 visual 的，合成器回报晚到也不能再把新的、还没画的备用槽换上。
        p.cancel_swap();
        let visible = p.slots.visible();
        let opacity = |i: usize| if i == visible { 1.0 } else { 0.0 };
        // 两个都建好再换上：失败时两个槽都留着原来的 visual。
        let a = window::new_visual(&dcomp, &p.windows[0].target, opacity(0));
        let b = window::new_visual(&dcomp, &p.windows[1].target, opacity(1));
        let (a, b) = match (a, b) {
            (Ok(a), Ok(b)) => (a, b),
            (Err(e), _) | (_, Err(e)) => {
                for slot in &p.windows {
                    // SAFETY：目标与原来的 visual 都有效；改回原来的根。
                    let _ = unsafe { slot.target.SetRoot(&slot.visual) };
                }
                return Err(err("重建 visual", e));
            }
        };
        p.windows[0].visual = a;
        p.windows[1].visual = b;
        let targets = [p.windows[0].surface_target(), p.windows[1].surface_target()];
        p.slots.set_key_area(visible, None);
        s.publish();
        Ok(targets)
    }

    fn show(&mut self, pin: PinId, rect: ScreenRect) -> bool {
        let mut s = self.state.borrow_mut();
        // SAFETY: commit the rendered visual before exposing a new hit target.
        if unsafe { s.dcomp.Commit() }.is_err() {
            return false;
        }
        let Some(p) = s.pin(pin) else { return false };
        p.slots.show(rect);
        let v = p.slots.visible();
        let after = s
            .order
            .predecessor(pin, |id| s.pins[&id].slots.window().is_some())
            .map(|id| {
                let p = &s.pins[&id];
                p.windows[p.slots.back_slot()].hwnd
            })
            .unwrap_or(HWND_TOPMOST);
        s.place(pin, v, rect, after);
        s.publish();
        true
    }

    fn translate(&mut self, pin: PinId, rect: ScreenRect) {
        self.translate_with_area(pin, rect, None);
    }

    fn translate_with_area(&mut self, pin: PinId, rect: ScreenRect, area: Option<ScreenRect>) {
        let mut s = self.state.borrow_mut();
        let Some(p) = s.pin(pin) else { return };
        if let Err(e) = p.slots.translate_with_area(rect, area) {
            debug_assert!(false, "translate({pin:?}, {rect:?})：{e:?}");
            return;
        }
        let hwnd = p.windows[p.slots.visible()].hwnd;
        set_pos(hwnd, None, Some(rect), SWP_NOZORDER | SWP_NOSIZE);
        s.publish();
    }

    fn stage(&mut self, pin: PinId, rect: ScreenRect) {
        let mut s = self.state.borrow_mut();
        let Some(p) = s.pin(pin) else { return };
        p.slots.stage(rect);
        p.swap_at = None;
        let standby = p.slots.standby();
        // 换下后还没收起的槽直接重摆（不透明度已是 0）。
        if p.retire.is_some_and(|(slot, _)| slot == standby) {
            p.retire = None;
        }
        // 摆在可见槽紧下面：两个都在时指针仍落在原来那个上。
        let above = p.windows[p.slots.visible()].hwnd;
        pass_through(p.windows[standby].hwnd, true);
        s.place(pin, standby, rect, above);
    }

    fn swap(&mut self, pin: PinId) -> u64 {
        // Never reuse a ticket across host destruction and HWND recycling.
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(1);
        let ticket = NEXT.fetch_add(1, Ordering::Relaxed) as u64;
        let mut s = self.state.borrow_mut();
        let Some(p) = s.pin(pin) else { return ticket };
        if let Err(e) = p.slots.request_swap(ticket) {
            debug_assert!(false, "swap({pin:?})：{e:?}");
            return ticket;
        }
        p.swap_at = Some(Instant::now());
        if !s.clock.after_composition(ticket) {
            s.pins.get_mut(&pin).unwrap().cancel_swap();
        }
        ticket
    }

    fn swap_committed(&self, pin: PinId, ticket: u64) -> bool {
        self.state
            .borrow()
            .pins
            .get(&pin)
            .is_some_and(|p| p.slots.committed(ticket))
    }

    fn cancel_swap(&mut self, pin: PinId) {
        if let Some(p) = self.state.borrow_mut().pin(pin) {
            p.cancel_swap();
        }
    }

    fn visible_slot(&self, pin: PinId) -> usize {
        self.state
            .borrow()
            .pins
            .get(&pin)
            .map_or(0, |p| p.slots.visible())
    }

    fn record_frame(&mut self, pin: PinId, slot: usize, frame: crate::Presented) {
        self.state
            .borrow_mut()
            .pins
            .get_mut(&pin)
            .unwrap()
            .slots
            .record_frame(slot, frame);
    }

    fn presented(&self, pin: PinId) -> Option<crate::Presented> {
        self.state.borrow().pins.get(&pin)?.slots.presented()
    }

    fn set_key_area(&mut self, pin: PinId, slot: usize, area: Option<ScreenRect>) {
        let mut s = self.state.borrow_mut();
        if let Some(p) = s.pin(pin)
            && p.slots.set_key_area(slot, area)
        {
            s.publish();
        }
    }

    fn raise(&mut self, pin: PinId) -> bool {
        let mut s = self.state.borrow_mut();
        let Some(p) = s.pin(pin) else { return false };
        let visible = p.windows[p.slots.visible()].hwnd;
        let standby = p.windows[p.slots.standby()].hwnd;
        set_pos(visible, Some(HWND_TOPMOST), None, SWP_NOMOVE | SWP_NOSIZE);
        set_pos(standby, Some(visible), None, SWP_NOMOVE | SWP_NOSIZE);
        let changed = s.order.raise(pin);
        s.publish();
        changed
    }

    fn set_click_through(&mut self, pin: PinId, on: bool) {
        let mut s = self.state.borrow_mut();
        let Some(p) = s.pin(pin) else { return };
        p.click_through = on;
        for (i, slot) in p.windows.iter().enumerate() {
            pass_through(slot.hwnd, on || (slot.shown && i != p.slots.visible()));
        }
        s.publish();
    }

    fn set_cursor(&mut self, pin: PinId, cursor: PinCursor) {
        let mut s = self.state.borrow_mut();
        let Some(p) = s.pin(pin) else { return };
        let handle = window::cursor(cursor);
        for slot in &p.windows {
            // SAFETY：本线程的槽窗口；引用只在这里用。
            if let Some(d) = unsafe { window::slot_data(slot.hwnd) } {
                d.cursor.set(handle);
            }
        }
        // 光标已经在这张钉图上：马上换，不等下一次移动。
        if window::pin_under_cursor() == Some(pin) {
            // SAFETY：系统光标句柄。
            unsafe { SetCursor(Some(handle)) };
        }
    }

    fn set_keys(&mut self, keys: PinKeys) {
        let mut s = self.state.borrow_mut();
        s.keys = keys;
        s.publish();
    }

    fn displays(&self) -> Vec<Display> {
        monitors::displays()
    }

    fn pump(&mut self) -> Vec<PinInput> {
        proc::drain()
    }

    fn close(&mut self, pin: PinId) {
        self.close_observed(pin, Default::default());
    }

    fn partial_creation(&self, pin: PinId) -> bool {
        self.state.borrow().partial.contains_key(&pin)
    }

    fn offscreen(&self, pin: PinId) -> bool {
        self.state.borrow().pins[&pin].slots.offscreen()
    }

    fn withdraw(&mut self, pin: PinId) {
        self.state.borrow_mut().order.remove(pin);
        self.hide_preserving_order(pin);
    }

    fn hide_preserving_order(&mut self, pin: PinId) {
        let mut s = self.state.borrow_mut();
        let Some(p) = s.pins.get_mut(&pin) else {
            return;
        };
        p.slots.hide();
        p.retire = None;
        p.swap_at = None;
        for slot in &mut p.windows {
            if slot.ticket.owns_window() {
                hide_slot(slot);
            }
        }
        s.publish();
    }

    fn close_observed(&mut self, pin: PinId, trace: crate::trace::Trace) -> [bool; 2] {
        let mut s = self.state.borrow_mut();
        let full = s.pins.remove(&pin);
        let tickets = match &full {
            Some(p) => p.windows.each_ref().map(|slot| Some(slot.ticket.clone())),
            None => match s.partial.remove(&pin) {
                Some(partial) => partial,
                None => return [false; 2],
            },
        };
        s.order.remove(pin);
        s.publish();
        drop(s);
        for (i, ticket) in tickets.iter().enumerate() {
            let Some(slot) = ticket else { continue };
            if !slot.owns_window() {
                continue;
            }
            // SAFETY：本线程的窗口；槽数据在 WM_NCDESTROY 里释放。
            let result = unsafe { DestroyWindow(slot.hwnd) }.map_err(|e| e.code().0);
            use crate::trace::Step;
            trace.mark(if i == 0 {
                Step::SlotA(result)
            } else {
                Step::SlotB(result)
            });
        }
        let done = tickets.each_ref().map(|ticket| {
            ticket
                .as_ref()
                .is_none_or(|slot| slot.destroyed.load(Ordering::Acquire))
        });
        let mut s = self.state.borrow_mut();
        if done != [true, true] {
            if let Some(p) = full {
                s.pins.insert(pin, p);
            } else {
                s.partial.insert(pin, tickets);
            }
        }
        s.commit();
        done
    }
}

#[cfg(test)]
mod close_tests {
    use super::*;

    #[test]
    fn dropping_shell_destroys_slots_left_by_partial_creation() {
        let pin = PinId(1);
        let mut shell = WinShell::new(|| {}).unwrap();
        shell.create(pin).unwrap();
        let tickets = {
            let mut state = shell.state.borrow_mut();
            let full = state.pins.remove(&pin).unwrap();
            state.order.remove(pin);
            let tickets = full.windows.map(|slot| slot.ticket);
            state.partial.insert(pin, tickets.clone().map(Some));
            tickets
        };
        drop(shell);
        assert!(tickets.iter().all(|t| t.destroyed.load(Ordering::Acquire)));
    }

    #[test]
    fn recycled_handle_and_pin_number_cannot_acknowledge_a_new_slot() {
        let pin = PinId(1);
        let mut shell = WinShell::new(|| {}).unwrap();
        shell.create(pin).unwrap();
        let mut stale = shell.state.borrow().pins[&pin].windows[0].ticket.clone();
        assert!(stale.owns_window());
        assert_eq!(shell.close_observed(pin, Default::default()), [true; 2]);
        assert!(stale.destroyed.load(Ordering::Acquire));
        drop(shell);

        let mut fresh = WinShell::new(|| {}).unwrap();
        fresh.create(pin).unwrap();
        let live = fresh.state.borrow().pins[&pin].windows[0].ticket.clone();
        // Simulate handle reuse and loss of the previous generation's acknowledgement.
        stale.hwnd = live.hwnd;
        stale.destroyed.store(false, Ordering::Release);
        assert!(!stale.owns_window());
        assert!(live.owns_window());
        assert_eq!(fresh.close_observed(pin, Default::default()), [true; 2]);
        assert!(!stale.destroyed.load(Ordering::Acquire));
        assert!(live.destroyed.load(Ordering::Acquire));
    }
}
