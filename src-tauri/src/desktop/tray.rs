//! 托盘图标与托盘菜单。
use super::*;

pub(super) mod look;
mod model;
pub(super) mod popup;
use model::Action;
pub use model::ClipboardSource;

/// 右键松开时取当前状态。快捷键改绑可能持锁等主线程，退出时不能反过来等它。
fn show(app: &AppHandle, session: &popup::Session, icon: tray_menu::Rect) {
    let bindings = {
        let state = app.state::<shell::ShellState>();
        let shell = loop {
            if session.stopped() {
                return;
            }
            match state.0.try_lock() {
                Ok(shell) => break shell,
                Err(std::sync::TryLockError::Poisoned(e)) => break e.into_inner(),
                Err(std::sync::TryLockError::WouldBlock) => {
                    std::thread::sleep(std::time::Duration::from_millis(5))
                }
            }
        };
        shell.shortcuts.bindings(&shell.settings)
    };
    let pins = pins::open_pins(app);
    let out = {
        let edge = lock(&state(app).edge);
        pins.iter().filter(|p| !edge.is_hidden(&p.id)).count()
    };
    let hidden = (!pins.is_empty()).then_some(out == 0);
    let image = image_actions::has_image();
    let lang = kinshoko_core::interface_lang::current();
    let badge = *lock(&state(app).tray_news);
    // 安全模式变化后异步更新角标，旧数量不能显示在菜单里。
    let current = crate::library::effective_safe_mode(app, false).on;
    let news = model::visible_news(badge, current);
    let counts = look::Counts {
        pins: if out == 0 { pins.len() } else { out } as u32,
        news,
    };
    let menu = look::arrange(
        hidden,
        image,
        &counts,
        |key| crate::ui_text::in_lang(lang, key),
        |action| {
            let shortcut = match action {
                Action::Toggle => ShortcutAction::HideAllPins,
                Action::Clipboard => ShortcutAction::PinClipboard,
                Action::Capture => ShortcutAction::Capture,
                _ => return None,
            };
            bindings
                .iter()
                .find(|b| b.action == shortcut && b.problem.is_none())?
                .accelerator
                .clone()
        },
    );
    let selected = tray_menu::popup(&menu, icon, session);
    if let Some(action) = selected {
        enqueue(app, action);
    }
}

/// 菜单还在淡出时按截图快捷键，也要等菜单和阴影消失。
pub(super) fn capture_after_close(app: &AppHandle) {
    let handle = app.clone();
    state(app).tray_popup.after_close(
        |_owner| {
            #[cfg(windows)]
            win32::cancel_tray_popup(_owner);
        },
        move || enqueue(&handle, Action::Capture),
    );
}

fn enqueue(app: &AppHandle, action: Action) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if !state(&handle).tray_popup.stopped() {
            dispatch(&handle, action);
        }
    });
}

fn dispatch(app: &AppHandle, action: Action) {
    match action {
        Action::Open => shell::open_main_window(app),
        Action::News => request_open(app, OpenInKinshoko::Subscriptions),
        Action::Capture => capture::start(app),
        Action::Clipboard => pins::pin_clipboard_in_background(app, ClipboardSource::Tray),
        Action::Toggle => edge::toggle_in_background(app),
        Action::Quit => crate::backup::quit(app),
    }
}

/// 常驻托盘：单击图标或菜单“打开 Kinshoko”回到主窗口，“退出”结束常驻进程。
pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Kinshoko")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                match button {
                    MouseButton::Left => shell::open_main_window(tray.app_handle()),
                    MouseButton::Right => {
                        let app = tray.app_handle().clone();
                        // 取图标的位置，不取指针的：用菜单键打开时，指针停在别处。
                        let (at, size) = (
                            rect.position.to_physical::<i32>(1.0),
                            rect.size.to_physical::<i32>(1.0),
                        );
                        let icon = tray_menu::Rect {
                            left: at.x,
                            top: at.y,
                            right: at.x + size.width,
                            bottom: at.y + size.height,
                        };
                        let opened = state(tray.app_handle()).tray_popup.open(move |session| {
                            show(&app, session, icon);
                            let handle = app.clone();
                            // 只排队不等待：退出时界面线程正等着这个线程结束。
                            let _ = app.run_on_main_thread(move || name_tray(&handle));
                        });
                        match opened {
                            // 菜单开着时收起图标的名称提示，否则系统会把它盖在菜单上。
                            Ok(true) => {
                                let _ = tray.set_tooltip(None::<&str>);
                            }
                            Ok(false) => {}
                            Err(error) => crate::run_log::warn("tray popup", error),
                        }
                    }
                    _ => {}
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// 托盘图标上的订阅新图数量（#368）；为 0 时恢复原图标。
pub fn set_tray_badge<R: tauri::Runtime>(app: &AppHandle<R>, count: u32, safe: bool) {
    if let Some(desktop) = app.try_state::<DesktopState>() {
        *lock(&desktop.tray_news) = (count, safe);
    }
    let (Some(tray), Some(icon)) = (app.tray_by_id("main"), app.default_window_icon()) else {
        return;
    };
    let _ = tray.set_icon(Some(crate::subscription::badge(icon, count)));
    let _ = tray.set_tooltip(Some(tooltip(count)));
}

fn tooltip(count: u32) -> String {
    match count {
        0 => "Kinshoko".to_owned(),
        n => format!("Kinshoko ({n})"),
    }
}

/// 菜单关上后恢复图标的名称提示。
fn name_tray(app: &AppHandle) {
    let (count, _) = *lock(&state(app).tray_news);
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(tooltip(count)));
    }
}

/// 托盘图标的消息窗口句柄；要等主线程，不能在持锁时调用。
#[cfg(windows)]
pub fn tray_window(app: &AppHandle) -> Option<isize> {
    app.tray_by_id("main")?
        .with_inner_tray_icon(|tray| tray.window_handle() as isize)
        .ok()
}

#[cfg(not(windows))]
pub fn tray_window(_: &AppHandle) -> Option<isize> {
    None
}

/// 从托盘图标弹出系统通知，说明软件还在托盘里；返回系统是否收下了它。
pub fn show_tray_hint(tray: isize) -> bool {
    #[cfg(windows)]
    use crate::ui_text::{Text, text};
    #[cfg(windows)]
    return win32::tray_notification(tray, text(Text::TrayHintTitle), text(Text::TrayHint));
    #[cfg(not(windows))]
    {
        let _ = tray;
        false
    }
}
