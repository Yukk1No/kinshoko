//! 钉图的统一样式菜单窗口（#102 T5，#106）。
//!
//! 钉图窗口小且透明，菜单不在里面渲染：右键（笔侧键、按住不动）时，应用壳把一个置顶、无边框、
//! 透明、不进任务栏的菜单窗口（[`MENU_WINDOW`]，页面 `desktop-menu.html`）铺满指针所在的显示器
//! （[`menu_surface`]），把这次菜单（[`PinMenuOpen`]）发给它；页面画好菜单后调用
//! `desktop_menu_shown` 才显示窗口并给它焦点。菜单关掉（Esc、点外部、窗口失去焦点）或选中列表里的
//! 一项后窗口只隐藏，下次复用；顶部凹槽里的翻转、旋转与透明度做完，窗口仍开着。显示、隐藏都是即时的，不带系统过渡（#194）。
//!
//! 焦点：钉图不拿焦点，菜单窗口拿着焦点关掉时（Esc、选中一项、点在菜单外的空白处），焦点交回打开
//! 菜单之前的程序。因为点了别的程序而失去焦点时不抢回来。
//!
//! 线程规则同 [`super`]：持有锁时不调用窗口 API。

use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::time::Duration;

use kinshoko_core::desktop::ScreenRect;
use kinshoko_core::desktop::{PinMenu, PinMenuOpen, menu_surface};
use kinshoko_core::diagnostics::{LogEvent, WindowKind};
use kinshoko_core::error_projection::ErrorKind;
use pin_shell::{MenuKeyGate, MenuKeyTicket};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindowBuilder, WindowEvent,
};

use super::{lock, pins, state};
use crate::command_error::CommandError;
use crate::data_dirs::SharedWebview as _;
use crate::shell::window_pages;
use crate::window_events::{self, WindowRequest};

pub const MENU_WINDOW: &str = window_pages::DESKTOP_MENU.label;

// The page acknowledges every two seconds. Allow several missed frames on cold start.
const PAGE_TIMEOUT: Duration = Duration::from_secs(8);

/// 菜单窗口的状态：最近一次菜单的编号，以及此刻打开着的那一次。
#[derive(Default)]
pub struct MenuState {
    instance: u64,
    generation: u32,
    open: Option<OpenMenu>,
    previous_foreground: Option<isize>,
    /// 菜单窗口会复用，钉图宿主重建时也要使用同一份代次状态。
    pub(super) keys: MenuKeyGate,
}

struct OpenMenu {
    request: PinMenuOpen,
    shown: bool,
    heartbeat: SyncSender<()>,
    // Dropping this ticket restores keys even if the dispatcher rejects the close.
    keys: MenuKeyTicket,
}

impl MenuState {
    fn destroyed(&mut self, instance: u64) {
        if self.instance == instance {
            self.open = None;
            self.previous_foreground = None;
        }
    }

    fn acknowledge(&mut self, generation: u32) -> bool {
        let Some(open) = self.open.as_mut() else {
            return false;
        };
        if open.request.generation != generation {
            return false;
        }
        // A queued heartbeat already covers this interval. Never refocus on renewal.
        let _ = open.heartbeat.try_send(());
        !std::mem::replace(&mut open.shown, true)
    }

    fn take(&mut self, generation: u32) -> Option<(OpenMenu, Option<isize>)> {
        if self.open.as_ref()?.request.generation != generation {
            return None;
        }
        Some((self.open.take()?, self.previous_foreground.take()))
    }
}

/// 在指针处为钉图弹出菜单。
pub fn popup(app: &AppHandle, menu: PinMenu, keys: MenuKeyTicket) -> Result<(), CommandError> {
    if !keys.is_current() {
        return Ok(());
    }
    let cursor = app.cursor_position().map_err(CommandError::system)?;
    let surface = menu_surface(
        (cursor.x.floor() as i32, cursor.y.floor() as i32),
        &pins::monitors(),
    )
    .ok_or_else(|| CommandError::new(ErrorKind::NoMonitor, "找不到显示器"))?;
    // Windows 上 WebView2 需要从后台线程建窗口。窗口复用后的摆放、显示和隐藏都在界面线程排序。
    if app.get_webview_window(MENU_WINDOW).is_none() {
        build(app).or_else(|error| app.get_webview_window(MENU_WINDOW).ok_or(error))?;
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let Some(window) = handle.get_webview_window(MENU_WINDOW) else {
            return;
        };
        let (heartbeat, receipts) = mpsc::sync_channel(1);
        #[cfg(windows)]
        let previous_foreground = super::win32::foreground_window().map(|(hwnd, _)| hwnd);
        #[cfg(not(windows))]
        let previous_foreground = None;
        let open = {
            let mut menus = lock(&state(&handle).menu);
            let Some(generation) = menus.generation.checked_add(1) else {
                return;
            };
            if !keys.activate() {
                return;
            }
            menus.generation = generation;
            let open = PinMenuOpen {
                generation,
                surface,
                menu,
            };
            menus.previous_foreground = foreground_for_popup(
                menus.open.is_some(),
                menus.previous_foreground,
                previous_foreground,
            );
            menus.open = Some(OpenMenu {
                request: open.clone(),
                shown: false,
                heartbeat,
                keys,
            });
            open
        };
        let app = handle.clone();
        let generation = open.generation;
        if let Err(error) = std::thread::Builder::new().spawn(move || {
            watch_page(&app, generation, receipts);
        }) {
            close_on_main(&handle, generation);
            // 不上界面：菜单监视线程启动失败的诊断。
            crate::run_log::warn("无法监视钉图菜单", error);
            return;
        }
        // Set the new generation first because moving the window may cause a resize callback.
        if let Err(error) = place(&window, surface.window) {
            close_on_main(&handle, open.generation);
            crate::run_log::warn("无法摆放钉图菜单", error);
            return;
        }
        if let Err(error) = window_events::send(&handle, WindowRequest::DesktopMenu(&open)) {
            close_on_main(&handle, open.generation);
            crate::run_log::warn("无法把钉图菜单交给页面", error);
        }
    })
    .map_err(CommandError::system)
}

// Dropping OpenMenu disconnects the receiver immediately, even when the window is reused.
fn watch_page(app: &AppHandle, generation: u32, receipts: mpsc::Receiver<()>) {
    loop {
        match receipts.recv_timeout(PAGE_TIMEOUT) {
            Ok(()) => continue,
            Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => break,
        }
    }
    // Release keys even if the UI dispatcher itself is stalled.
    let Some((open, previous)) = lock(&state(app).menu).take(generation) else {
        return;
    };
    drop(open);
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if lock(&state(&handle).menu).generation == generation {
            hide_on_main(&handle, previous);
        }
    }) {
        // 不上界面：超时收起失败的诊断。
        crate::run_log::warn("钉图菜单超时后无法收起", error);
    }
}

fn foreground_for_popup(
    replacing: bool,
    saved: Option<isize>,
    captured: Option<isize>,
) -> Option<isize> {
    if replacing { saved } else { captured }
}

fn build(app: &AppHandle) -> Result<tauri::WebviewWindow, CommandError> {
    let started = std::time::Instant::now();
    let window = WebviewWindowBuilder::new(app, MENU_WINDOW, window_pages::DESKTOP_MENU.url())
        .initialization_script(crate::shell::window_seed(app, &window_pages::DESKTOP_MENU))
        .title(crate::ui_text::text(crate::ui_text::Text::MenuWindowTitle))
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .shared_webview(app)
        .build()
        .map_err(CommandError::system)?;
    crate::run_log::window_created(WindowKind::PinMenu, started);
    // 显示、隐藏都要即时：系统过渡会让铺满显示器的窗口从中间放大、隐藏时边缩小边淡出，
    // 菜单就像向左滑走（#194）。三种关法最后都只是隐藏这个窗口，在这里关掉一次即可。
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        super::win32::disable_transitions(hwnd.0 as isize);
        // 铺满显示器：不标成工具窗口时，菜单开着的这一会儿背后的程序停止绘制（#275）。
        super::win32::make_tool_window(hwnd.0 as isize);
    }
    let handle = app.clone();
    let instance = {
        let mut menus = lock(&state(app).menu);
        menus.instance += 1;
        menus.instance
    };
    window.on_window_event(move |event| match event {
        WindowEvent::Destroyed => lock(&state(&handle).menu).destroyed(instance),
        WindowEvent::Resized(size) if lock(&state(&handle).menu).instance == instance => {
            keep_on_monitor(&handle, *size);
        }
        _ => {}
    });
    Ok(window)
}

/// 移到缩放比例不同的显示器上时系统会按新比例改窗口尺寸：改回菜单窗口的矩形。
fn keep_on_monitor(app: &AppHandle, size: PhysicalSize<u32>) {
    let Some(rect) = lock(&state(app).menu)
        .open
        .as_ref()
        .map(|open| open.request.surface.window)
    else {
        return;
    };
    if (size.width, size.height) != (rect.width, rect.height)
        && let Some(window) = app.get_webview_window(MENU_WINDOW)
    {
        let _ = place(&window, rect);
    }
}

/// 此刻打开着的菜单（菜单窗口第一次建好、页面加载完时取；做菜单留着的动作前核对是不是这一次）。
pub fn current(app: &AppHandle) -> Option<PinMenuOpen> {
    lock(&state(app).menu)
        .open
        .as_ref()
        .map(|open| open.request.clone())
}

/// 页面画好了第 `generation` 次菜单：显示菜单窗口并给它焦点。
pub fn shown(app: &AppHandle, generation: u32) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if !lock(&state(&handle).menu).acknowledge(generation) {
            return;
        }
        if let Some(window) = handle.get_webview_window(MENU_WINDOW) {
            let shown = window.show();
            #[cfg(windows)]
            super::win32::restore_tool_window(&window);
            if let Err(error) = shown.and_then(|()| window.set_focus()) {
                close_on_main(&handle, generation);
                crate::run_log::warn("无法显示钉图菜单或给它焦点", error);
            }
        } else {
            lock(&state(&handle).menu).take(generation);
            crate::run_log::warn("无法显示钉图菜单", "菜单窗口已不在");
        }
    }) {
        release_after_dispatch_error(app, generation, error);
    }
}

/// 关掉第 `generation` 次菜单，返回它是哪个钉图的；不是此刻打开着的那一次时什么都不做。
/// 菜单窗口拿着焦点时，焦点交回打开菜单之前的程序。
pub fn close(app: &AppHandle, generation: u32) -> Option<String> {
    let (send, result) = std::sync::mpsc::channel();
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        let _ = send.send(close_on_main(&handle, generation));
    }) {
        release_after_dispatch_error(app, generation, error);
        return None;
    }
    match result.recv() {
        Ok(pin) => pin,
        Err(error) => {
            release_after_dispatch_error(app, generation, error);
            None
        }
    }
}

fn release_after_dispatch_error(app: &AppHandle, generation: u32, error: impl std::fmt::Display) {
    if lock(&state(app).menu).take(generation).is_some() {
        crate::run_log::warn(
            "钉图菜单窗口操作未交给界面线程，已结束这次菜单的键盘接管",
            error,
        );
    }
}

fn close_on_main(app: &AppHandle, generation: u32) -> Option<String> {
    let (open, previous_foreground) = lock(&state(app).menu).take(generation)?;
    hide_on_main(app, previous_foreground);
    drop(open.keys);
    Some(open.request.menu.pin)
}

fn hide_on_main(app: &AppHandle, previous_foreground: Option<isize>) {
    let mut focused = false;
    if let Some(window) = app.get_webview_window(MENU_WINDOW) {
        focused = window.is_focused().unwrap_or(false);
        let hidden = window.hide();
        #[cfg(windows)]
        super::win32::restore_tool_window(&window);
        match hidden {
            Ok(()) => crate::run_log::record(LogEvent::WindowHidden {
                window: WindowKind::PinMenu,
            }),
            Err(error) => crate::run_log::warn("无法隐藏钉图菜单", error),
        }
    }
    super::edge::restore_menu_focus(focused, previous_foreground);
}

/// 关掉此刻打开着的菜单（换一桌钉图之前，#591）。没有打开的菜单时什么都不做。
pub fn close_open(app: &AppHandle) {
    let generation = {
        let menus = lock(&state(app).menu);
        menus.keys.invalidate();
        menus.open.as_ref().map(|o| o.request.generation)
    };
    if let Some(generation) = generation {
        close(app, generation);
    }
}

/// 一次调用同时改窗口的位置与尺寸（Windows 上），免得合成出只改了一半的一帧。
fn place(window: &tauri::WebviewWindow, rect: ScreenRect) -> Result<(), CommandError> {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd()
        && super::win32::set_window_rect(hwnd.0 as isize, rect.x, rect.y, rect.width, rect.height)
    {
        return Ok(());
    }
    // 先移到目标显示器再定尺寸：跨越缩放比例不同的显示器时，移动会先按新比例改一次尺寸。
    window
        .set_position(PhysicalPosition::new(rect.x, rect.y))
        .and_then(|_| window.set_size(PhysicalSize::new(rect.width, rect.height)))
        .map_err(CommandError::system)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opened() -> (MenuState, MenuKeyGate, mpsc::Receiver<()>) {
        let gate = pin_shell::MenuKeyGate::default();
        let mut state = MenuState {
            instance: 3,
            generation: 2,
            ..MenuState::default()
        };
        let keys = gate.open();
        assert!(keys.activate());
        let (heartbeat, receipts) = mpsc::sync_channel(1);
        state.open = Some(OpenMenu {
            keys,
            shown: false,
            heartbeat,
            request: PinMenuOpen {
                generation: 2,
                surface: menu_surface(
                    (0, 0),
                    &[ScreenRect {
                        x: 0,
                        y: 0,
                        width: 100,
                        height: 100,
                    }],
                )
                .unwrap(),
                menu: PinMenu {
                    pin: "pin".into(),
                    capture: false,
                    opacity: 100,
                    locked: false,
                    actual_size: true,
                    veiled: false,
                    copy_blocked: false,
                    can_collect: false,
                    confirm_reveal: false,
                },
            },
        });
        (state, gate, receipts)
    }

    #[test]
    fn only_the_current_window_can_release_a_shown_menu() {
        let (mut state, gate, receipts) = opened();
        assert!(!state.acknowledge(1));
        assert!(receipts.try_recv().is_err());
        assert!(state.acknowledge(2));
        receipts.try_recv().unwrap();
        assert!(!state.acknowledge(2));
        receipts.try_recv().unwrap();
        state.destroyed(2);
        assert!(gate.is_open());
        state.destroyed(3);
        assert!(!gate.is_open());
        assert!(!state.acknowledge(2));
    }

    #[test]
    fn timeout_and_dispatch_failure_release_only_the_matching_generation() {
        let (mut state, gate, _receipts) = opened();
        assert!(state.take(1).is_none());
        assert!(gate.is_open());
        assert!(state.take(2).is_some());
        assert!(!gate.is_open());
    }

    #[test]
    fn replacing_a_menu_keeps_the_original_foreground() {
        assert_eq!(foreground_for_popup(true, Some(10), Some(20)), Some(10));
        assert_eq!(foreground_for_popup(true, Some(10), None), Some(10));
    }

    #[test]
    fn replacing_a_menu_without_a_return_target_keeps_it_empty() {
        assert_eq!(foreground_for_popup(true, None, Some(20)), None);
    }

    #[test]
    fn a_new_menu_records_the_current_foreground() {
        assert_eq!(foreground_for_popup(false, Some(10), Some(20)), Some(20));
        assert_eq!(foreground_for_popup(false, None, None), None);
    }
}
