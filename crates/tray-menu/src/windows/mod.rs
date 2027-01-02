//! The popup's two windows and its message loop.
//!
//! The panel is exactly as big as what can be clicked. Its shadow is a second window that lets every click through, so
//! the soft edge never covers the tray icon below it. The window procedure only queues what happened; the loop in
//! [`popup`] owns the state and is the one place that changes it.

use std::cell::{Cell as Flag, RefCell};
use std::sync::atomic::{AtomicIsize, Ordering};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Dwm::DwmFlush;
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromRect,
};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Controls::WM_MOUSELEAVE;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{PCWSTR, Result, w};

mod paint;
mod palette;
mod uia;

use crate::layout::{self, Edge, Role, Step};
use crate::{Menu, Owner, Rect, Shown};
use paint::{Painter, View};

const CLASS: PCWSTR = w!("KinshokoTrayMenu");
const SHADOW_CLASS: PCWSTR = w!("KinshokoTrayMenuShadow");

/// How often the menu looks for clicks elsewhere, in milliseconds.
const LOOK: u32 = 30;

const ENTER: f32 = 0.15;
const LEAVE: f32 = 0.09;
/// How far the panel travels from the taskbar's side as it appears.
const TRAVEL: f32 = 8.0;
const WARM: f32 = 0.06;
const COOL: f32 = 0.14;
const ICON_PLAY: f32 = 0.42;

/// The open panel, for `dismiss` from any thread.
static OPEN: AtomicIsize = AtomicIsize::new(0);
/// Posted by `dismiss` and by the screen reader's "invoke".
const WM_DISMISS: u32 = WM_APP + 1;
const WM_INVOKE: u32 = WM_APP + 2;
const WM_SELECT: u32 = WM_APP + 3;

pub fn dismiss() {
    let open = OPEN.load(Ordering::Acquire);
    if open != 0 {
        // SAFETY: a stale handle only makes the call fail.
        unsafe {
            let _ = PostMessageW(Some(HWND(open as _)), WM_DISMISS, WPARAM(0), LPARAM(0));
        }
    }
}

pub fn popup<A: Copy>(menu: &Menu<A>, icon: Rect, since: Instant, owner: &impl Owner) -> Shown<A> {
    // SAFETY: balanced below on the same thread. UI Automation needs COM here.
    let com = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let mut first_frame = None;
    let picked = Popup::open(menu, icon).and_then(|mut p| {
        if !owner.opening(p.panel.0.0 as isize) {
            return Ok(None);
        }
        let picked = p.run(since, &mut first_frame);
        owner.closing();
        picked
    });
    if com.is_ok() {
        // SAFETY: matches the successful CoInitializeEx above; the popup and its COM objects are gone.
        unsafe { CoUninitialize() };
    }
    let picked = match picked {
        Ok(role) => role.map(|r| r.item(menu).action),
        Err(e) => {
            eprintln!("tray menu: {e}");
            None
        }
    };
    Shown {
        picked,
        first_frame,
    }
}

#[derive(Clone, Copy, Debug)]
enum Happened {
    Move(f32, f32),
    Gone,
    Down(f32, f32),
    Up(f32, f32),
    Key(u16),
    Letter(char),
    /// Another window took over, or a click landed elsewhere.
    Lost,
    Dismiss,
    Invoke(usize),
    Select(usize),
}

/// What the window procedure may touch.
struct Inbox {
    queue: RefCell<Vec<Happened>>,
    tracking: Flag<bool>,
    tree: RefCell<Option<uia::Tree>>,
}

struct Window(HWND);

impl Drop for Window {
    fn drop(&mut self) {
        // SAFETY: created on this thread.
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

struct Popup<'a, A> {
    menu: &'a Menu<A>,
    painter: Painter,
    shadow: Option<paint::Surface>,
    // Fields drop in order: windows first, then the inbox the panel points at.
    panel: Window,
    back: Window,
    inbox: Box<Inbox>,
    at: (i32, i32),
    /// Where the entrance starts, relative to `at`.
    from: (f32, f32),
    hot: Option<usize>,
    pressed: Option<usize>,
    keyboard: bool,
    heat: Vec<f32>,
    clock: Vec<f32>,
    /// Something changed that is not an animation.
    dirty: bool,
    focused: bool,
    /// Closed by the right button: most likely on the tray icon again, and the menu has to be gone to open afresh.
    again: bool,
}

fn register(instance: HINSTANCE) {
    for class in [CLASS, SHADOW_CLASS] {
        // SAFETY: the class names and the procedure are static. A second registration fails and changes nothing.
        unsafe {
            RegisterClassExW(&WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(procedure),
                hInstance: instance,
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                lpszClassName: class,
                ..Default::default()
            });
        }
    }
}

fn whole(r: RECT) -> Rect {
    Rect {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
    }
}

impl<'a, A> Popup<'a, A> {
    fn open(menu: &'a Menu<A>, icon: Rect) -> Result<Self> {
        let raw = RECT {
            left: icon.left,
            top: icon.top,
            right: icon.right,
            bottom: icon.bottom,
        };
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let (mut dpi, mut dpi_y) = (96, 96);
        // SAFETY: out-pointers are to locals of the right type.
        let instance: HINSTANCE = unsafe {
            let monitor = MonitorFromRect(&raw, MONITOR_DEFAULTTONEAREST);
            GetMonitorInfoW(monitor, &mut info).ok()?;
            let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi, &mut dpi_y);
            GetModuleHandleW(None)?.into()
        };
        let (screen, work) = (whole(info.rcMonitor), whole(info.rcWork));
        let edge = layout::edge(icon, screen, work);
        let scale = dpi as f32 / 96.0;
        let painter = Painter::new(menu, palette::current(), edge != Edge::Top, scale)?;
        let shadow = painter.shadow()?;
        let at = layout::place(icon, work, edge, painter.panel.size, scale);
        let travel = TRAVEL * scale;
        let from = match edge {
            Edge::Bottom => (0.0, travel),
            Edge::Top => (0.0, -travel),
            Edge::Left => (-travel, 0.0),
            Edge::Right => (travel, 0.0),
        };
        register(instance);
        let inbox = Box::new(Inbox {
            queue: RefCell::default(),
            tracking: Flag::new(false),
            tree: RefCell::new(None),
        });
        let create = |class, extra, title| {
            // SAFETY: the classes were just registered.
            unsafe {
                CreateWindowExW(
                    WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | extra,
                    class,
                    title,
                    WS_POPUP,
                    at.0,
                    at.1,
                    0,
                    0,
                    None,
                    None,
                    Some(instance),
                    None,
                )
            }
            .map(Window)
        };
        let back = create(SHADOW_CLASS, WS_EX_TRANSPARENT | WS_EX_NOACTIVATE, w!(""))?;
        let panel = create(CLASS, WINDOW_EX_STYLE(0), w!("Kinshoko"))?;
        let cells = painter.layout.cells.len();
        *inbox.tree.borrow_mut() = Some(uia::Tree::new(menu, &painter.layout, at, scale, panel.0));
        // SAFETY: the box outlives the window: `panel` is dropped before `inbox`.
        unsafe { SetWindowLongPtrW(panel.0, GWLP_USERDATA, &raw const *inbox as isize) };
        let keyboard = by_keyboard(icon);
        Ok(Popup {
            menu,
            painter,
            shadow,
            panel,
            back,
            inbox,
            at,
            from,
            hot: keyboard.then_some(0),
            pressed: None,
            keyboard,
            heat: vec![0.0; cells],
            clock: vec![1.0; cells],
            dirty: false,
            focused: false,
            again: false,
        })
    }

    fn run(&mut self, since: Instant, first_frame: &mut Option<Duration>) -> Result<Option<Role>> {
        let calm = calm();
        OPEN.store(self.panel.0.0 as isize, Ordering::Release);
        let _closed = Closed;
        self.draw()?;
        // The first frame is already readable; the entrance only settles it.
        let mut enter: f32 = if calm { 1.0 } else { 0.35 };
        self.present(enter)?;
        // SAFETY: both windows belong to this thread.
        unsafe {
            let _ = SetWindowPos(
                self.back.0,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            let _ = ShowWindow(self.panel.0, SW_SHOWNA);
            let _ = BringWindowToTop(self.panel.0);
        }
        *first_frame = Some(since.elapsed());
        // SAFETY: as above.
        self.focused = unsafe {
            SetForegroundWindow(self.panel.0).as_bool() && GetForegroundWindow() == self.panel.0
        };
        unsafe {
            let _ = SetFocus(Some(self.panel.0));
        }
        self.with_tree(|t| t.opened());
        if let Some(i) = self.hot {
            self.with_tree(|t| t.focus(i));
        }

        // Forget the click that opened the menu.
        self.clicked_elsewhere();
        self.again = false;
        let mut last = Instant::now();
        loop {
            let busy = enter < 1.0 || self.warming();
            self.pump(busy)?;
            let now = Instant::now();
            // After a pause the first step must not jump.
            let dt = if busy {
                (now - last).as_secs_f32().min(0.05)
            } else {
                0.0
            };
            last = now;
            let queue = std::mem::take(&mut *self.inbox.queue.borrow_mut());
            for happened in queue {
                match self.handle(happened) {
                    Next::Stay => {}
                    Next::Pick(role) => {
                        self.hide();
                        return Ok(Some(role));
                    }
                    Next::Leave => {
                        self.fade(calm);
                        return Ok(None);
                    }
                }
            }
            if self.clicked_elsewhere() {
                self.fade(calm);
                return Ok(None);
            }
            if enter < 1.0 {
                enter = (enter + dt / ENTER).min(1.0);
                self.present(enter)?;
            }
            if self.warm(dt, calm) {
                self.draw()?;
                self.present(enter)?;
            }
        }
    }

    /// Wait for something to do, or for the next frame while something moves.
    fn pump(&mut self, busy: bool) -> Result<()> {
        // SAFETY: an ordinary message loop on the thread that owns the windows.
        unsafe {
            if busy {
                if DwmFlush().is_err() {
                    std::thread::sleep(Duration::from_millis(8));
                }
            } else if self.inbox.queue.borrow().is_empty() {
                MsgWaitForMultipleObjects(None, false, LOOK, QS_ALLINPUT);
            }
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        Ok(())
    }

    fn handle(&mut self, happened: Happened) -> Next {
        let scale = self.painter.scale;
        let hit = |x: f32, y: f32| self.painter.layout.hit(x / scale, y / scale);
        match happened {
            Happened::Move(x, y) => {
                let at = hit(x, y);
                if at.is_some() || !self.keyboard {
                    self.keyboard = false;
                    self.point(at);
                }
            }
            Happened::Gone => {
                if !self.keyboard {
                    self.point(None);
                }
            }
            Happened::Down(x, y) => {
                self.pressed = hit(x, y);
                self.dirty = true;
            }
            Happened::Up(x, y) => {
                let at = hit(x, y);
                let pressed = self.pressed.take();
                self.dirty = true;
                if at.is_some() && at == pressed {
                    return self.pick(at);
                }
            }
            Happened::Key(key) => return self.key(VIRTUAL_KEY(key)),
            Happened::Letter(c) => {
                let n = self.painter.layout.cells.len();
                let start = self.hot.map_or(0, |i| i + 1);
                let next = (start..start + n).map(|i| i % n).find(|i| {
                    let label = &self.painter.layout.cells[*i].role.item(self.menu).label;
                    label
                        .chars()
                        .next()
                        .is_some_and(|l| l.to_lowercase().eq(c.to_lowercase()))
                });
                if let Some(i) = next {
                    self.walk(i);
                }
            }
            Happened::Select(i) => self.walk(i),
            Happened::Invoke(i) => return self.pick(Some(i)),
            Happened::Lost => {
                // SAFETY: no pointers.
                self.again |= unsafe { GetAsyncKeyState(menu_button().0.into()) } != 0;
                return Next::Leave;
            }
            Happened::Dismiss => return Next::Leave,
        }
        Next::Stay
    }

    fn key(&mut self, key: VIRTUAL_KEY) -> Next {
        let step = match key {
            VK_DOWN => Step::Next,
            VK_UP => Step::Back,
            VK_TAB => {
                // SAFETY: no pointers.
                if unsafe { GetKeyState(VK_SHIFT.0.into()) } < 0 {
                    Step::Back
                } else {
                    Step::Next
                }
            }
            VK_HOME | VK_PRIOR => Step::First,
            VK_END | VK_NEXT => Step::Last,
            VK_LEFT | VK_RIGHT => {
                // Only the first row has two things side by side.
                let to = if key == VK_RIGHT {
                    Role::Quit
                } else {
                    Role::Open
                };
                let role = self.hot.map(|i| self.painter.layout.cells[i].role);
                if matches!(role, Some(Role::Open | Role::Quit))
                    && let Some(i) = self.painter.layout.cells.iter().position(|c| c.role == to)
                {
                    self.walk(i);
                }
                return Next::Stay;
            }
            VK_RETURN | VK_SPACE => return self.pick(self.hot),
            VK_ESCAPE | VK_MENU | VK_F10 => return Next::Leave,
            _ => return Next::Stay,
        };
        let to = self.painter.layout.step(self.hot, step);
        self.walk(to);
        Next::Stay
    }

    fn walk(&mut self, to: usize) {
        self.keyboard = true;
        self.point(Some(to));
        // A key press should land at once.
        for (i, h) in self.heat.iter_mut().enumerate() {
            *h = if i == to { 1.0 } else { 0.0 };
        }
        self.dirty = true;
        self.with_tree(|t| t.focus(to));
    }

    fn point(&mut self, to: Option<usize>) {
        if self.hot != to {
            self.hot = to;
            if let Some(i) = to {
                self.clock[i] = 0.0;
            }
            self.dirty = true;
        }
    }

    fn pick(&self, at: Option<usize>) -> Next {
        match at.map(|i| self.painter.layout.cells[i].role) {
            Some(role) if role.item(self.menu).enabled => Next::Pick(role),
            _ => Next::Stay,
        }
    }

    fn with_tree(&self, f: impl FnOnce(&uia::Tree)) {
        if let Some(tree) = &*self.inbox.tree.borrow() {
            f(tree);
        }
    }

    fn target(&self, i: usize) -> f32 {
        let on = self.painter.layout.cells[i].role.item(self.menu).enabled;
        if self.hot == Some(i) && on { 1.0 } else { 0.0 }
    }

    /// Whether any row is still changing.
    fn warming(&self) -> bool {
        self.dirty
            || (0..self.heat.len()).any(|i| self.heat[i] != self.target(i) || self.clock[i] < 1.0)
    }

    /// Advance the rows by `dt` seconds. True when the panel has to be drawn again.
    fn warm(&mut self, dt: f32, calm: bool) -> bool {
        let mut moved = std::mem::take(&mut self.dirty);
        for i in 0..self.heat.len() {
            let target = self.target(i);
            let (heat, clock) = (self.heat[i], self.clock[i]);
            if calm {
                (self.heat[i], self.clock[i]) = (target, 1.0);
            } else {
                self.heat[i] = if target == 1.0 {
                    (heat + dt / WARM).min(1.0)
                } else {
                    (heat - dt / COOL).max(0.0)
                };
                self.clock[i] = (clock + dt / ICON_PLAY).min(1.0);
            }
            moved |= heat != self.heat[i] || clock != self.clock[i];
        }
        moved
    }

    fn draw(&self) -> Result<()> {
        let item = |role: Role| role.item(self.menu);
        self.painter.frame(
            &View {
                heat: &self.heat,
                clock: &self.clock,
                pressed: self.pressed,
                ring: self.hot.filter(|_| self.keyboard),
            },
            |role| item(role).enabled,
            |role| item(role).count.is_some_and(|c| c.fresh),
        )
    }

    /// Put both windows where they are at `enter` (0 to 1) of the entrance.
    fn present(&self, enter: f32) -> Result<()> {
        let rest = 1.0 - ease(enter);
        let at = (
            self.at.0 + (self.from.0 * rest).round() as i32,
            self.at.1 + (self.from.1 * rest).round() as i32,
        );
        if let Some(shadow) = &self.shadow {
            let spill = (paint::SPILL * self.painter.scale).round() as i32;
            shadow.present(self.back.0, (at.0 - spill, at.1 - spill), enter)?;
        }
        self.painter.panel.present(self.panel.0, at, enter)
    }

    fn hide(&self) {
        drop(self.inbox.tree.take());
        // SAFETY: both windows belong to this thread.
        unsafe {
            let _ = ShowWindow(self.panel.0, SW_HIDE);
            let _ = ShowWindow(self.back.0, SW_HIDE);
            // Off the screen for real before a screenshot is taken.
            let _ = DwmFlush();
        }
    }

    fn fade(&self, calm: bool) {
        OPEN.store(0, Ordering::Release);
        let start = Instant::now();
        loop {
            let left = if calm || self.again {
                0.0
            } else {
                1.0 - start.elapsed().as_secs_f32() / LEAVE
            };
            if left <= 0.0
                || self
                    .painter
                    .panel
                    .present(self.panel.0, self.at, left)
                    .is_err()
            {
                break;
            }
            if let Some(shadow) = &self.shadow {
                let spill = (paint::SPILL * self.painter.scale).round() as i32;
                let _ = shadow.present(self.back.0, (self.at.0 - spill, self.at.1 - spill), left);
            }
            // SAFETY: no pointers.
            if unsafe { DwmFlush() }.is_err() {
                std::thread::sleep(Duration::from_millis(8));
            }
        }
        self.hide();
    }

    /// Not every click elsewhere takes the focus away: pinned images never do. So the buttons are looked at as well.
    fn clicked_elsewhere(&mut self) -> bool {
        // SAFETY: plain calls; `at` is a local. The low bit says "pressed since the last look".
        let (held, clicked, right, escape, at) = unsafe {
            let keys = [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON];
            let buttons = keys.map(|k| GetAsyncKeyState(k.0.into()));
            let menu = menu_button();
            let escape = GetAsyncKeyState(VK_ESCAPE.0.into()) != 0;
            let mut at = POINT::default();
            let known = GetCursorPos(&mut at).is_ok();
            let held = buttons.iter().any(|s| *s < 0);
            (
                held,
                buttons.iter().any(|s| *s != 0),
                keys.iter().zip(buttons).any(|(k, s)| *k == menu && s != 0),
                escape,
                known.then_some(at),
            )
        };
        if self.pressed.is_some() {
            // Pressed on a row and dragged off: a change of mind, not a click elsewhere.
            if !held {
                self.pressed = None;
                self.dirty = true;
            }
            return false;
        }
        let (w, h) = self.painter.panel.size;
        let (x, y) = self.at;
        let outside = at.is_some_and(|p| !(x..x + w).contains(&p.x) || !(y..y + h).contains(&p.y));
        self.again |= right && outside;
        (clicked && outside) || (escape && !self.focused)
    }
}

/// The button that opens menus, also for a left-handed mouse: `GetAsyncKeyState` knows only the physical ones.
fn menu_button() -> VIRTUAL_KEY {
    // SAFETY: no pointers.
    if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
        VK_LBUTTON
    } else {
        VK_RBUTTON
    }
}

/// Opened with Win+B and the menu key or Shift F10, so start on a row. The notification area puts the pointer on the
/// middle of the icon first, so there it takes a key pressed since the last look to tell it from a mouse.
fn by_keyboard(icon: Rect) -> bool {
    let mut at = POINT::default();
    // SAFETY: `at` is a local.
    if unsafe { GetCursorPos(&mut at) }.is_err() {
        return false;
    }
    let slack = icon.bottom - icon.top;
    let away = !(icon.left - slack..icon.right + slack).contains(&at.x)
        || !(icon.top - slack..icon.bottom + slack).contains(&at.y);
    let middle = (at.x - (icon.left + icon.right) / 2).abs() <= 1
        && (at.y - (icon.top + icon.bottom) / 2).abs() <= 1;
    // SAFETY: no pointers. Both are read, so that an old press is forgotten.
    let keys = [VK_APPS, VK_F10].map(|k| unsafe { GetAsyncKeyState(k.0.into()) } != 0);
    away || (middle && keys.contains(&true))
}

enum Next {
    Stay,
    Pick(Role),
    Leave,
}

struct Closed;
impl Drop for Closed {
    fn drop(&mut self) {
        OPEN.store(0, Ordering::Release);
    }
}

fn ease(t: f32) -> f32 {
    1.0 - (1.0 - t).powi(3)
}

/// The system setting "show animations" is off.
fn calm() -> bool {
    let mut on = windows::core::BOOL(1);
    // SAFETY: the call writes one BOOL.
    let read = unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            Some((&raw mut on).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    read.is_ok() && !on.as_bool()
}

unsafe extern "system" fn procedure(
    window: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: the pointer is null or the inbox of a popup that is still open on this thread.
    let inbox = unsafe { (GetWindowLongPtrW(window, GWLP_USERDATA) as *const Inbox).as_ref() };
    let Some(inbox) = inbox else {
        // SAFETY: forwarding the same arguments.
        return unsafe { DefWindowProcW(window, msg, wparam, lparam) };
    };
    let put = |h| inbox.queue.borrow_mut().push(h);
    let at = || {
        (
            (lparam.0 & 0xffff) as i16 as f32,
            (lparam.0 >> 16) as i16 as f32,
        )
    };
    match msg {
        WM_MOUSEMOVE => {
            if !inbox.tracking.replace(true) {
                let mut track = TRACKMOUSEEVENT {
                    cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE,
                    hwndTrack: window,
                    dwHoverTime: 0,
                };
                // SAFETY: `track` is a valid local.
                let _ = unsafe { TrackMouseEvent(&mut track) };
            }
            put(Happened::Move(at().0, at().1));
        }
        WM_MOUSELEAVE => {
            inbox.tracking.set(false);
            put(Happened::Gone);
        }
        // Either button chooses, as in any tray menu.
        WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_LBUTTONDBLCLK => put(Happened::Down(at().0, at().1)),
        WM_LBUTTONUP | WM_RBUTTONUP => put(Happened::Up(at().0, at().1)),
        WM_KEYDOWN | WM_SYSKEYDOWN => put(Happened::Key(wparam.0 as u16)),
        WM_CHAR => {
            if let Some(c) = char::from_u32(wparam.0 as u32).filter(|c| c.is_alphanumeric()) {
                put(Happened::Letter(c));
            }
        }
        WM_ACTIVATE if wparam.0 & 0xffff == WA_INACTIVE as usize => put(Happened::Lost),
        WM_DISMISS | WM_CLOSE | WM_CANCELMODE | WM_DISPLAYCHANGE | WM_DPICHANGED => {
            put(Happened::Dismiss)
        }
        WM_INVOKE => put(Happened::Invoke(wparam.0)),
        WM_SELECT => put(Happened::Select(wparam.0)),
        WM_GETOBJECT => {
            if let Some(reply) = inbox
                .tree
                .borrow()
                .as_ref()
                .and_then(|t| t.answer(window, wparam, lparam))
            {
                return reply;
            }
            // SAFETY: forwarding the same arguments.
            return unsafe { DefWindowProcW(window, msg, wparam, lparam) };
        }
        // SAFETY: forwarding the same arguments.
        _ => return unsafe { DefWindowProcW(window, msg, wparam, lparam) },
    }
    LRESULT(0)
}
