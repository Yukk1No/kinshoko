//! 托盘图标与托盘菜单。
use super::*;

mod model;
pub(super) mod popup;
pub(super) use model::Action;
pub use model::ClipboardSource;
#[cfg(windows)]
pub(super) use model::Row;

/// 右键松开时取当前状态。快捷键改绑可能持锁等主线程，退出时不能反过来等它。
fn show(app: &AppHandle, session: &popup::Session, x: i32, y: i32) {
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
    let hidden = (!pins.is_empty()).then(|| {
        let edge = lock(&state(app).edge);
        pins.iter().all(|p| edge.is_hidden(&p.id))
    });
    let image = image_actions::has_image();
    let lang = kinshoko_core::interface_lang::current();
    let badge = *lock(&state(app).tray_news);
    // 安全模式变化后异步更新角标，旧数量不能显示在菜单里。
    let current = crate::library::effective_safe_mode(app, false).on;
    let rows = model::rows(
        hidden,
        image,
        model::visible_news(badge, current),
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
    #[cfg(windows)]
    let selected = win32::tray_popup(session, &rows, x, y);
    #[cfg(not(windows))]
    let selected: Option<Action> = {
        let _ = (rows, x, y);
        None
    };
    if let Some(action) = selected {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if !state(&handle).tray_popup.stopped() {
                dispatch(&handle, action);
            }
        });
    }
}

fn dispatch(app: &AppHandle, action: Action) {
    match action {
        Action::Open => shell::open_main_window(app),
        Action::News => request_open(app, OpenInKinshoko::Subscriptions),
        Action::Capture => capture::start(app),
        Action::Clipboard => pins::pin_clipboard_in_background(app, ClipboardSource::Tray),
        Action::Toggle => edge::toggle_in_background(app),
        Action::Quit => crate::backup::quit(app),
        Action::Separator => {}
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
                position,
                ..
            } = event
            {
                match button {
                    MouseButton::Left => shell::open_main_window(tray.app_handle()),
                    MouseButton::Right => {
                        let app = tray.app_handle().clone();
                        if let Err(error) =
                            state(tray.app_handle()).tray_popup.open(move |session| {
                                show(&app, session, position.x as i32, position.y as i32)
                            })
                        {
                            crate::run_log::warn("tray popup", error);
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
    let tooltip = match count {
        0 => "Kinshoko".to_owned(),
        n => format!("Kinshoko ({n})"),
    };
    let _ = tray.set_tooltip(Some(tooltip));
}
