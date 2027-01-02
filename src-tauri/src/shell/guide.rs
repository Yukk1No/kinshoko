//! A sibling of main. Only explicit guide requests may create it.
mod layout;

use std::{sync::mpsc, time::Duration};
use tauri::{AppHandle, Listener, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use super::{MAIN_WINDOW, window_pages::GUIDE, window_seed};
use crate::{
    data_dirs::SharedWebview as _,
    desktop::{self, win32},
};
use layout::Rect;

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(GUIDE.label)
}

fn place(window: &WebviewWindow, [x, y, w, h]: Rect) -> bool {
    window
        .hwnd()
        .is_ok_and(|hwnd| win32::set_window_rect(hwnd.0 as isize, x, y, w as u32, h as u32))
}

fn bounds(window: &WebviewWindow) -> Option<Rect> {
    let pos = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    Some([pos.x, pos.y, size.width as i32, size.height as i32])
}

fn anchor(app: &AppHandle, reserve: bool) -> Option<Rect> {
    let main = app.get_webview_window(MAIN_WINDOW)?;
    if main.is_minimized().ok()? || !main.is_visible().ok()? {
        return None;
    }
    let monitor = main.current_monitor().ok()??;
    let area = monitor.work_area();
    let work = [
        area.position.x,
        area.position.y,
        area.size.width as i32,
        area.size.height as i32,
    ];
    let scale = monitor.scale_factor();
    let maximized = main.is_maximized().ok()?;
    let mut rect = bounds(&main)?;
    if reserve && !maximized {
        let fit = layout::reserve(work, scale, rect);
        if fit != rect && place(&main, fit) {
            rect = bounds(&main)?;
        }
    }
    Some(layout::layout(work, scale, rect, maximized))
}

// Movement never shows a hidden strip. During capture, main can move or
// disappear and we still need the last valid position when capture ends.
pub(crate) fn follow(app: &AppHandle, reserve: bool) {
    if let Some(strip) = window(app)
        && let Some(target) = anchor(app, reserve)
        && bounds(&strip) != Some(target)
    {
        place(&strip, target);
    }
}

fn visible(strip: &WebviewWindow, on: bool) -> bool {
    strip
        .hwnd()
        .is_ok_and(|hwnd| win32::guide_visible(hwnd.0 as isize, on))
}

/// Reached through `show_guide`: the first run, an unfinished guide, or 设置 → 新手教程.
pub fn open_guide(app: &AppHandle) -> tauri::Result<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if window(&handle).is_some() {
            return;
        }
        let Some(target) = anchor(&handle, false) else {
            return;
        };
        let result = WebviewWindowBuilder::new(&handle, GUIDE.label, GUIDE.url())
            .initialization_script(window_seed(&handle, &GUIDE))
            .visible(false)
            .focused(false)
            .focusable(false)
            .decorations(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .shared_webview(&handle)
            .build();
        let strip = match result {
            Ok(strip) => strip,
            Err(error) => {
                crate::run_log::warn("guide build", error);
                return;
            }
        };
        // Tauri removes a WebviewWindow listener when that window is destroyed.
        let lesson = handle.state::<super::CloseLesson>().inner().clone();
        let cue = lesson.clone();
        strip.listen("guide-to-window", move |event| cue.receive(event.payload()));
        strip.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                lesson.dismiss();
            }
        });
        if let Ok(hwnd) = strip.hwnd() {
            win32::disable_transitions(hwnd.0 as isize);
        }
        if !place(&strip, target) {
            let _ = strip.destroy();
            return;
        }
        follow(&handle, true);
        if desktop::guide_allowed(&handle) && !visible(&strip, true) {
            let _ = strip.destroy();
        }
    })
}

pub fn close_guide(app: &AppHandle) -> tauri::Result<()> {
    if let Some(strip) = window(app) {
        strip.destroy()?;
    }
    Ok(())
}

// Worker barrier. A queued hide alone does not imply a composed desktop.
// A stale dispatch after a timeout cannot hide an idle guide.
pub(crate) fn before_grab(app: &AppHandle) -> Result<(), crate::command_error::CommandError> {
    use crate::command_error::CommandError;
    if window(app).is_none() {
        return Ok(());
    }
    let handle = app.clone();
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let hidden =
            desktop::guide_allowed(&handle) || window(&handle).is_none_or(|w| visible(&w, false));
        let _ = tx.send(hidden);
    })
    .map_err(CommandError::system)?;
    if rx.recv_timeout(Duration::from_secs(2)) != Ok(true) || !win32::flush_desktop() {
        return Err(CommandError::system("guide capture barrier"));
    }
    Ok(())
}

pub(crate) fn restore(app: &AppHandle) {
    if window(app).is_none() {
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if desktop::guide_allowed(&handle)
            && let Some(strip) = window(&handle)
        {
            visible(&strip, true);
        }
    });
}
