//! Native tray menu. Snapshot on right release; `look` turns it into the window the artist sees.
use super::*;

mod look;
mod model;
use model::Action;
pub use model::ClipboardSource;

fn show(app: &AppHandle, icon: tray_menu::Rect, since: std::time::Instant) {
    // A hotkey rebind can be waiting for the UI thread. Never take ShellState there.
    let bindings = {
        let state = app.state::<shell::ShellState>();
        let shell = lock(&state.0);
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
    // The badge refresh after a mode change runs asynchronously.
    let current = crate::library::effective_safe_mode(app, false).on;
    let news = model::visible_news(badge, current);
    // Prototype screenshots only: no account on the capture machine has new images.
    #[cfg(debug_assertions)]
    let news = std::env::var("KINSHOKO_TRAY_NEWS").map_or(news, |n| n.parse().unwrap_or(news));
    let rows = model::rows(
        hidden,
        image,
        news,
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
    #[cfg(debug_assertions)]
    println!("tray menu: state read in {:?}", since.elapsed());
    let counts = look::Counts {
        pins: if out == 0 { pins.len() } else { out } as u32,
        news,
    };
    let selected = look::popup(&rows, hidden == Some(true), &counts, icon, since);
    match selected {
        Some(Action::Open) => shell::open_main_window(app),
        Some(Action::News) => shell::open_subscriptions(app),
        Some(Action::Capture) => capture::start(app),
        Some(Action::Clipboard) => pins::pin_clipboard_in_background(app, ClipboardSource::Tray),
        Some(Action::Toggle) => edge::toggle_in_background(app),
        Some(Action::Quit) => crate::backup::quit(app),
        _ => {}
    }
}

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
                        let since = std::time::Instant::now();
                        // The icon, not the pointer: the menu key reports wherever the mouse was left.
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
                        std::thread::spawn(move || show(&app, icon, since));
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
