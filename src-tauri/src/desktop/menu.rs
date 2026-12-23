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

/// 菜单窗口的状态：最近一次菜单的编号，以及此刻打开着的那一次。
#[derive(Default)]
pub struct MenuState {
    generation: u32,
    open: Option<OpenMenu>,
    previous_foreground: Option<isize>,
    /// 菜单窗口会复用，钉图宿主重建时也要使用同一份代次状态。
    pub(super) keys: MenuKeyGate,
}

struct OpenMenu {
    request: PinMenuOpen,
    // Dropping this ticket restores keys even if the dispatcher rejects the close.
    keys: MenuKeyTicket,
}

impl MenuState {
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
    let window = match app.get_webview_window(MENU_WINDOW) {
        Some(window) => window,
        None => build(app).or_else(|error| app.get_webview_window(MENU_WINDOW).ok_or(error))?,
    };
    let handle = app.clone();
    app.run_on_main_thread(move || {
        #[cfg(windows)]
        let previous_foreground = super::win32::foreground_window().map(|(hwnd, _)| hwnd);
        #[cfg(not(windows))]
        let previous_foreground = None;
        let open = {
            let mut menus = lock(&state(&handle).menu);
            if !keys.activate() {
                return;
            }
            menus.generation = menus.generation.wrapping_add(1);
            let open = PinMenuOpen {
                generation: menus.generation,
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
                keys,
            });
            open
        };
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
    window.on_window_event(move |event| {
        if let WindowEvent::Resized(size) = event {
            keep_on_monitor(&handle, *size);
        }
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
        let current = lock(&state(&handle).menu)
            .open
            .as_ref()
            .is_some_and(|open| open.request.generation == generation);
        if !current {
            return;
        }
        if let Some(window) = handle.get_webview_window(MENU_WINDOW) {
            if let Err(error) = window.show().and_then(|()| window.set_focus()) {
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
    let mut focused = false;
    if let Some(window) = app.get_webview_window(MENU_WINDOW) {
        focused = window.is_focused().unwrap_or(false);
        match window.hide() {
            Ok(()) => crate::run_log::record(LogEvent::WindowHidden {
                window: WindowKind::PinMenu,
            }),
            Err(error) => crate::run_log::warn("无法隐藏钉图菜单", error),
        }
    }
    drop(open.keys);
    super::edge::restore_menu_focus(focused, previous_foreground);
    Some(open.request.menu.pin)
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

    #[test]
    fn dispatch_failure_releases_only_the_matching_generation() {
        let gate = pin_shell::MenuKeyGate::default();
        let mut state = MenuState::default();
        let keys = gate.open();
        assert!(keys.activate());
        state.open = Some(OpenMenu {
            keys,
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
                    grayscale: false,
                    actual_size: true,
                    veiled: false,
                    copy_blocked: false,
                    can_collect: false,
                    confirm_reveal: false,
                },
            },
        });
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
