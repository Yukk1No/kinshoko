//! 窗口过程：槽窗口的输入与焦点，宿主窗口收各线程投来的消息。
//!
//! 输入排进本线程的队列，[`PinShell::pump`](crate::PinShell::pump) 取走；每排一条调一次唤醒回调。
//! 槽窗口过程不碰平台层的状态（只用 [`SlotData`] 的 `Cell`），因为它可能在平台层的方法里被同步调用。
//! 宿主窗口只收投递来的消息，借用状态时若已被借用（极少：方法里处理了别的线程发来的消息），重投一次。
//!
//! 鼠标走 `WM_MOUSE*`、笔和触摸走 `WM_POINTER*`，报出的事件形状相同。不用 `EnableMouseInPointer`：
//! 它对整个进程生效，会改掉 tao 与 WebView2 窗口收到的鼠标消息。

use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::rc::{Rc, Weak};
use std::sync::atomic::Ordering;

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::UI::Controls::WM_MOUSELEAVE;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetCapture, GetKeyState, ReleaseCapture, SetCapture, TME_LEAVE, TRACKMOUSEEVENT,
    TrackMouseEvent, VK_MENU,
};
use windows::Win32::UI::Input::Pointer::{
    GetPointerInfo, GetPointerPenInfo, GetPointerType, POINTER_INFO, POINTER_PEN_INFO,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DefWindowProcW, GWLP_USERDATA, GetWindowRect, HTCLIENT, MA_NOACTIVATE, PA_NOACTIVATE, PT_PEN,
    PT_TOUCH, PostMessageW, SetCursor, SetForegroundWindow, SetWindowLongPtrW, WM_APP,
    WM_CAPTURECHANGED, WM_CLOSE, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_LBUTTONDOWN, WM_LBUTTONUP,
    WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_NCDESTROY, WM_POINTERACTIVATE,
    WM_POINTERCAPTURECHANGED, WM_POINTERDOWN, WM_POINTERLEAVE, WM_POINTERUP, WM_POINTERUPDATE,
    WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SETCURSOR, WM_SETTINGCHANGE, WM_TIMER,
};

use super::State;
use super::input::{buttons_held, client_to_screen, lparam_point, wheel_ctrl, wheel_notches};
use super::window::{SlotData, any_slot_data, pin_under_cursor, slot_data};
use crate::types::{PinInput, Pointer, PointerEvent};
use crate::{Key, PointerButton, PointerKind};

/// 时钟线程：合成器已收下 `wParam` 对应的换窗请求。
pub(super) const WM_COMPOSITION_FAILED: u32 = WM_APP + 0x17;
pub(super) const WM_COMPOSED: u32 = WM_APP + 0x10;
/// 到时收起换下的槽（时钟线程，或槽上的指针松开时）。
pub(super) const WM_RETIRE: u32 = WM_APP + 0x11;
/// 钩子线程拦下的按键。
pub(super) const WM_PIN_KEY: u32 = WM_APP + 0x12;
/// 钩子线程看到 Alt 按下（`wParam` 1）或松开（0）。
pub(super) const WM_PIN_ALT: u32 = WM_APP + 0x15;
/// 重新看一遍显示器。
pub(super) const WM_DISPLAYS: u32 = WM_APP + 0x14;
const WM_PIN_DRAIN: u32 = WM_APP + 0x16;

/// A posted message for this binding only, even if Windows recycles the HWND.
pub struct DrainTarget {
    hwnd: isize,
    generation: usize,
}

impl DrainTarget {
    pub fn post(&self) -> Result<(), String> {
        let hwnd = HWND(self.hwnd as *mut _);
        // SAFETY: no pointer payload. The receiver checks both HWND and generation.
        let wp = WPARAM(self.generation);
        unsafe { PostMessageW(Some(hwnd), WM_PIN_DRAIN, wp, LPARAM(0)) }
            .map_err(|error| error.to_string())
    }
}

struct Binding {
    generation: usize,
    run: Rc<dyn Fn()>,
}

pub(super) fn install(host: HWND, run: Rc<dyn Fn()>) -> DrainTarget {
    use std::sync::atomic::AtomicUsize;

    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let generation = NEXT.fetch_add(1, Ordering::Relaxed);
    DRAIN.with(|slot| slot.replace(Some(Binding { generation, run })));
    DrainTarget {
        hwnd: host.0 as isize,
        generation,
    }
}

/// 定时重看显示器（颜色配置文件改了没有系统通知）。
pub(super) const DISPLAY_TIMER: usize = 1;

thread_local! {
    static DRAIN: RefCell<Option<Binding>> = const { RefCell::new(None) };
    static EVENTS: RefCell<VecDeque<PinInput>> = const { RefCell::new(VecDeque::new()) };
    static WAKE: RefCell<Option<Rc<Wake>>> = const { RefCell::new(None) };
    static STATE: RefCell<Weak<RefCell<State>>> = const { RefCell::new(Weak::new()) };
    static HOST: Cell<isize> = const { Cell::new(0) };
}

type Wake = dyn Fn(Option<Key>, crate::trace::Trace);

/// 本线程的平台层：宿主窗口过程从这里找到状态，输入排进这里的队列。
pub(super) fn bind(state: &Rc<RefCell<State>>, host: HWND, wake: Rc<Wake>) {
    STATE.with(|s| *s.borrow_mut() = Rc::downgrade(state));
    HOST.with(|h| h.set(host.0 as isize));
    WAKE.with(|w| *w.borrow_mut() = Some(wake));
}

pub(super) fn unbind() {
    DRAIN.with(|slot| slot.take());
    STATE.with(|s| *s.borrow_mut() = Weak::new());
    HOST.with(|h| h.set(0));
    WAKE.with(|w| *w.borrow_mut() = None);
    EVENTS.with(|e| e.borrow_mut().clear());
}

pub(super) fn bound() -> bool {
    STATE.with(|s| s.borrow().strong_count() > 0)
}

pub(super) fn push(events: impl IntoIterator<Item = PinInput>) {
    let mut any = false;
    let mut shortcut = None;
    let mut token = crate::trace::Trace::default();
    EVENTS.with(|q| {
        let mut q = q.borrow_mut();
        for e in events {
            if let PinInput::Key {
                key: key @ (Key::Escape | Key::Letter('R')),
                trace,
                ..
            } = e
            {
                shortcut = Some(key);
                token = trace;
            }
            q.push_back(e);
            any = true;
        }
    });
    token.mark(crate::trace::Step::Queued);
    if any && let Some(wake) = WAKE.with(|w| w.borrow().clone()) {
        token.mark(crate::trace::Step::WakeSent);
        wake(shortcut, token);
    }
}

pub(super) fn pop() -> Option<PinInput> {
    EVENTS.with(|q| q.borrow_mut().pop_front())
}

pub(super) fn drain() -> Vec<PinInput> {
    EVENTS.with(|q| q.borrow_mut().drain(..).collect())
}

pub(super) fn post_host(msg: u32, wp: usize) {
    let host = HOST.with(Cell::get);
    if host != 0 {
        // SAFETY：只投递消息。
        let _ = unsafe { PostMessageW(Some(HWND(host as *mut _)), msg, WPARAM(wp), LPARAM(0)) };
    }
}

fn origin(hwnd: HWND) -> (i32, i32) {
    let mut r = RECT::default();
    // SAFETY：`r` 由本函数持有。
    let _ = unsafe { GetWindowRect(hwnd, &mut r) };
    (r.left, r.top)
}

/// 光标现在是不是在同一张钉图的某个槽上（换窗时指针从一个槽到另一个槽，不算离开）。
fn over_same_pin(data: &SlotData) -> bool {
    pin_under_cursor() == Some(data.pin)
}

/// 这条消息排进队列时 Alt 按着没有。
fn alt_held() -> bool {
    // SAFETY：只读本线程的按键状态。最高位为 1 表示按着。
    let state = unsafe { GetKeyState(i32::from(VK_MENU.0)) };
    state < 0
}

fn pointer(data: &SlotData, kind: PointerKind, at: (i32, i32), event: PointerEvent) {
    let alt = alt_held();
    if alt && matches!(event, PointerEvent::Down(_)) {
        super::hook::alt_used();
    }
    push([PinInput::Pointer(Pointer {
        pin: data.pin,
        kind,
        at,
        event,
        alt,
    })]);
}

pub(super) unsafe extern "system" fn slot_proc(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
) -> LRESULT {
    if msg == WM_NCDESTROY {
        // SAFETY：收回 `create_slot` 交出的 Box；之后这个窗口不再有槽数据。
        unsafe {
            let p = SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0) as *mut SlotData;
            if !p.is_null() {
                // Synchronous inside DestroyWindow: never borrow State or dispatch here.
                let data = Box::from_raw(p);
                data.destroyed.store(true, Ordering::Release);
            }
        }
    }
    // 点钉图不抢绘画软件的焦点（也在拿到槽数据之前生效）。
    match msg {
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_POINTERACTIVATE => return LRESULT(PA_NOACTIVATE as isize),
        // 钉图当前台时（`take_keys`）Alt+F4 会送来关窗请求；槽窗口只由平台层自己销毁，不交给系统。
        WM_CLOSE => return LRESULT(0),
        _ => {}
    }
    // SAFETY：本窗口是槽窗口；引用只在这次调用里用。
    if let Some(data) = unsafe { slot_data(hwnd) }
        && let Some(r) = slot_message(hwnd, data, msg, wp, lp)
    {
        return r;
    }
    // SAFETY：没处理的消息交给系统默认处理。
    unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
}

fn slot_message(hwnd: HWND, data: &SlotData, msg: u32, wp: WPARAM, lp: LPARAM) -> Option<LRESULT> {
    let handled = Some(LRESULT(0));
    match msg {
        WM_SETCURSOR if (lp.0 & 0xffff) as u32 == HTCLIENT => {
            // SAFETY：系统光标句柄。
            unsafe { SetCursor(Some(data.cursor.get())) };
            Some(LRESULT(1))
        }
        // 忽略系统建议的矩形：窗口一律按物理像素摆，尺寸不随 DPI 跳。显示器的缩放变了，重看一遍。
        WM_DPICHANGED => {
            post_host(WM_DISPLAYS, 0);
            handled
        }
        WM_LBUTTONDOWN | WM_RBUTTONDOWN => {
            let button = if msg == WM_LBUTTONDOWN {
                PointerButton::Primary
            } else {
                PointerButton::Secondary
            };
            take_keys(hwnd);
            // SAFETY：本线程的窗口。
            unsafe { SetCapture(hwnd) };
            data.mouse_pressed.set(true);
            data.button.set(button);
            let at = client_to_screen(origin(hwnd), lparam_point(lp.0));
            pointer(data, PointerKind::Mouse, at, PointerEvent::Down(button));
            handled
        }
        WM_LBUTTONUP | WM_RBUTTONUP => {
            let button = if msg == WM_LBUTTONUP {
                PointerButton::Primary
            } else {
                PointerButton::Secondary
            };
            let at = client_to_screen(origin(hwnd), lparam_point(lp.0));
            if !buttons_held(wp.0) {
                data.mouse_pressed.set(false);
                // SAFETY：释放本线程的捕获；随后的 WM_CAPTURECHANGED 因 `mouse_pressed` 已清掉不报取消。
                let _ = unsafe { ReleaseCapture() };
                post_host(WM_RETIRE, 0);
            }
            pointer(data, PointerKind::Mouse, at, PointerEvent::Up(button));
            handled
        }
        WM_MOUSEMOVE => {
            if !data.tracking.get() {
                let mut t = TRACKMOUSEEVENT {
                    cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE,
                    hwndTrack: hwnd,
                    dwHoverTime: 0,
                };
                // SAFETY：`t` 由本函数持有。
                data.tracking
                    .set(unsafe { TrackMouseEvent(&mut t) }.is_ok());
            }
            let at = client_to_screen(origin(hwnd), lparam_point(lp.0));
            pointer(data, PointerKind::Mouse, at, PointerEvent::Move);
            handled
        }
        WM_MOUSELEAVE => {
            data.tracking.set(false);
            if !data.mouse_pressed.get() && !data.ink.active() && !over_same_pin(data) {
                pointer(data, PointerKind::Mouse, (0, 0), PointerEvent::Leave);
            }
            handled
        }
        WM_CAPTURECHANGED => {
            // SAFETY：`lParam` 是拿到捕获的窗口；只读它是不是同一张钉图的槽。
            let sibling =
                unsafe { any_slot_data(HWND(lp.0 as *mut _)) }.is_some_and(|d| d.pin == data.pin);
            if data.mouse_pressed.replace(false) && !sibling {
                pointer(data, PointerKind::Mouse, (0, 0), PointerEvent::Cancel);
                post_host(WM_RETIRE, 0);
            }
            handled
        }
        // 滚轮的坐标已是屏幕坐标。
        WM_MOUSEWHEEL => {
            let alt = alt_held();
            if alt {
                super::hook::alt_used();
            }
            push([PinInput::Wheel {
                pin: data.pin,
                at: lparam_point(lp.0),
                notches: wheel_notches(wp.0),
                ctrl: wheel_ctrl(wp.0),
                alt,
            }]);
            handled
        }
        WM_POINTERDOWN
        | WM_POINTERUPDATE
        | WM_POINTERUP
        | WM_POINTERLEAVE
        | WM_POINTERCAPTURECHANGED => pen_or_touch(hwnd, data, msg, (wp.0 & 0xffff) as u32),
        _ => None,
    }
}

/// 按下钉图时，前台若是更高完整性的程序（例如管理员身份的终端），系统不把按键交给低级键盘钩子，
/// 钉图快捷键就全收不到。这时让钉图成为前台，之后的按键交给本进程，钩子照常判断。前台是普通程序
/// （绘画软件）或全屏程序时照旧不抢焦点。刚收到这次按下，系统允许本进程换前台。
fn take_keys(hwnd: HWND) {
    if super::foreground::should_take_keys() {
        // SAFETY：本线程的槽窗口；失败时前台不变，只是快捷键仍收不到。
        let _ = unsafe { SetForegroundWindow(hwnd) };
    }
}

/// 笔和触摸的指针消息；鼠标（没开 `EnableMouseInPointer` 时不会来）交给系统。
fn pen_or_touch(hwnd: HWND, data: &SlotData, msg: u32, id: u32) -> Option<LRESULT> {
    let handled = Some(LRESULT(0));
    // Capture loss can arrive after Windows has discarded the pointer information.
    if msg == WM_POINTERCAPTURECHANGED {
        if let Some(contact) = data.ink.finish(id) {
            post_host(WM_RETIRE, 0);
            pointer(data, contact.kind, (0, 0), PointerEvent::Cancel);
        }
        return handled;
    }
    if (data.ink.active() || msg == WM_POINTERUP) && !data.ink.tracks(id) {
        return handled;
    }
    let mut ty = Default::default();
    // SAFETY：出参由本函数持有。
    unsafe { GetPointerType(id, &mut ty) }.ok()?;
    let kind = if ty == PT_PEN {
        PointerKind::Pen
    } else if ty == PT_TOUCH {
        PointerKind::Touch
    } else {
        return None;
    };
    let mut info = POINTER_INFO::default();
    // SAFETY：出参由本函数持有。`ptPixelLocation` 是屏幕物理像素（进程 Per-Monitor V2）。
    unsafe { GetPointerInfo(id, &mut info) }.ok()?;
    let at = (info.ptPixelLocation.x, info.ptPixelLocation.y);
    let event = match msg {
        WM_POINTERDOWN => {
            let button = if kind == PointerKind::Pen && barrel(id) {
                PointerButton::Secondary
            } else {
                PointerButton::Primary
            };
            if !data.ink.begin(id, kind, button) {
                return handled;
            }
            take_keys(hwnd);
            PointerEvent::Down(button)
        }
        WM_POINTERUPDATE if data.ink.tracks(id) || kind == PointerKind::Pen => PointerEvent::Move,
        WM_POINTERUP => {
            let Some(contact) = data.ink.finish(id) else {
                return handled;
            };
            post_host(WM_RETIRE, 0);
            PointerEvent::Up(contact.button)
        }
        WM_POINTERLEAVE => {
            if data.ink.active() || data.mouse_pressed.get() || over_same_pin(data) {
                return handled;
            }
            PointerEvent::Leave
        }
        _ => return handled,
    };
    pointer(data, kind, at, event);
    // 处理过就不让系统再合成一份鼠标消息。
    handled
}

/// 笔的侧键按着。
fn barrel(id: u32) -> bool {
    let mut pen = POINTER_PEN_INFO::default();
    // SAFETY：出参由本函数持有。
    unsafe { GetPointerPenInfo(id, &mut pen) }.is_ok()
        && pen.penFlags & windows::Win32::UI::WindowsAndMessaging::PEN_FLAG_BARREL != 0
}

pub(super) unsafe extern "system" fn host_proc(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
) -> LRESULT {
    match msg {
        WM_PIN_DRAIN => {
            let run = DRAIN.with(|slot| {
                slot.borrow()
                    .as_ref()
                    .filter(|b| b.generation == wp.0 && HOST.get() == hwnd.0 as isize)
                    .map(|b| b.run.clone())
            });
            // No TLS borrow across dispatch: the last release can destroy this host.
            if let Some(run) = run {
                run();
            }
            return LRESULT(0);
        }
        WM_PIN_KEY => {
            if HOST.get() == hwnd.0 as isize
                && let Some(input) = super::hook::take_key(wp.0, lp.0)
            {
                push([input]);
            }
            return LRESULT(0);
        }
        WM_PIN_ALT => {
            if super::hook::current_host(lp.0) && HOST.get() == hwnd.0 as isize {
                push([PinInput::Alt { held: wp.0 != 0 }]);
            }
            return LRESULT(0);
        }
        WM_COMPOSED | WM_COMPOSITION_FAILED | WM_RETIRE | WM_DISPLAYS => {
            with_state(msg, wp.0);
            return LRESULT(0);
        }
        WM_DISPLAYCHANGE | WM_SETTINGCHANGE => post_host(WM_DISPLAYS, 0),
        WM_TIMER if wp.0 == DISPLAY_TIMER => {
            with_state(WM_DISPLAYS, 0);
            return LRESULT(0);
        }
        _ => {}
    }
    // SAFETY：没处理的消息交给系统默认处理。
    unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
}

fn with_state(msg: u32, wp: usize) {
    let Some(state) = STATE.with(|s| s.borrow().upgrade()) else {
        return;
    };
    let Ok(mut s) = state.try_borrow_mut() else {
        post_host(msg, wp);
        return;
    };
    let events = match msg {
        WM_COMPOSED | WM_COMPOSITION_FAILED => s.composed(wp as u64, msg == WM_COMPOSED),
        WM_RETIRE => {
            s.retire_due();
            Vec::new()
        }
        _ => {
            s.retire_due();
            s.check_displays()
        }
    };
    drop(s);
    push(events);
}

/// 槽上有没有按着的指针、捕获在不在它身上。
pub(super) fn holds_capture(hwnd: HWND) -> bool {
    // SAFETY：只查询。
    unsafe { GetCapture() == hwnd }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::windows::{WinShell, dispatch_pending};

    #[test]
    fn posted_drain_is_async_and_generation_checked_even_for_the_same_hwnd() {
        let shell = WinShell::new(|| {}).unwrap();
        let turns = Rc::new(Cell::new(0));
        let old = shell.drain_target(|| panic!("stale binding"));
        let seen = turns.clone();
        let live = shell.drain_target(move || seen.set(seen.get() + 1));
        old.post().unwrap();
        live.post().unwrap();
        assert_eq!(turns.get(), 0);
        dispatch_pending();
        assert_eq!(turns.get(), 1);
    }
}
