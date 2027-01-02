//! Native tray menu. Snapshot on right release, before Windows starts tracking.
use super::*;
use std::sync::atomic::AtomicU32;
mod model;
pub use model::ClipboardSource;
pub(super) use model::{Action, Row};

static NEWS:AtomicU32=AtomicU32::new(0);

fn show(app:&AppHandle, x:i32,y:i32){
    // A hotkey rebind can be waiting for the UI thread. Never take ShellState there.
    let bindings={
        let state=app.state::<shell::ShellState>();
        let shell=lock(&state.0);
        shell.shortcuts.bindings(&shell.settings)
    };
    let pins=pins::open_pins(app);
    let hidden=(!pins.is_empty()).then(||{
        let edge=lock(&state(app).edge);
        pins.iter().all(|p|edge.is_hidden(&p.id))
    });
    let case=std::env::var("SHOT").unwrap();
    let hidden=match case.as_str(){"empty"=>None,"hidden"=>Some(true),_=>Some(false)};
    NEWS.store(if case=="news"{12}else{0},Ordering::Release);
    let rows=model::rows(hidden,image_actions::has_image(),NEWS.load(std::sync::atomic::Ordering::Acquire),crate::ui_text::text,|action|{
        let shortcut=match action{
            Action::Toggle=>ShortcutAction::HideAllPins,
            Action::Clipboard=>ShortcutAction::PinClipboard,
            Action::Capture=>ShortcutAction::Capture,
            _=>return None,
        };
        bindings.iter().find(|b|b.action==shortcut && b.problem.is_none())?.accelerator.clone()
    });
    #[cfg(windows)]
    let selected=win32::tray_popup(&rows,x,y);
    #[cfg(not(windows))]
    let selected:Option<Action>={let _=(rows,x,y);None};
    match selected {
        Some(Action::Open)=>shell::open_main_window(app),
        Some(Action::News)=>shell::open_main_window(app),
        Some(Action::Capture)=>capture::start(app),
        Some(Action::Clipboard)=>pins::pin_clipboard_in_background(app,ClipboardSource::Tray),
        Some(Action::Toggle)=>edge::toggle_in_background(app),
        Some(Action::Quit)=>crate::backup::quit(app),
        _=>{}
    }
}

pub fn create_tray(app:&AppHandle)->tauri::Result<()> {
    let mut tray=TrayIconBuilder::with_id("main").tooltip("Kinshoko").show_menu_on_left_click(false)
    .on_tray_icon_event(|tray,event|{
        if let TrayIconEvent::Click{button,button_state:MouseButtonState::Up,position,..}=event{
            match button {
                MouseButton::Left=>shell::open_main_window(tray.app_handle()),
                MouseButton::Right=>{
                    let app=tray.app_handle().clone();
                    std::thread::spawn(move||show(&app,position.x as i32,position.y as i32));
                }
                _=>{}
            }
        }
    });
    if let Some(icon)=app.default_window_icon(){tray=tray.icon(icon.clone());}
    tray.build(app)?;
    let app=app.clone();std::thread::spawn(move||{std::thread::sleep(std::time::Duration::from_secs(2));show(&app,350,500);});
    Ok(())
}

/// 托盘图标上的订阅新图数量（#368）；为 0 时恢复原图标。
pub fn set_tray_badge<R: tauri::Runtime>(app: &AppHandle<R>, count: u32) {
    NEWS.store(count,std::sync::atomic::Ordering::Release);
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
