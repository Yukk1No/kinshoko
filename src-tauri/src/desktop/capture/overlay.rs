use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, mpsc};
use std::time::{Duration, Instant};

use kinshoko_core::desktop::{ScreenRect, overlay_window};
use kinshoko_core::error_projection::ErrorKind;
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{AppHandle, Listener, Manager, Webview, WebviewWindow, WindowEvent};

use super::{CAPTURE_WINDOW, Session, build_window, read, state, transition};
use crate::command_error::CommandError;
use crate::sync::lock;

#[derive(Default)]
pub(crate) struct Overlay {
    // Changed only under the session lock. The label is reused across native windows.
    instance: Mutex<Option<uuid::Uuid>>,
    #[cfg(windows)]
    pub(super) needs_flush: AtomicBool,
    building: Mutex<bool>,
    available: Condvar,
    exiting: AtomicBool,
}

pub(super) struct WindowSlot<'a>(&'a Overlay);

impl Drop for WindowSlot<'_> {
    fn drop(&mut self) {
        *lock(&self.0.building) = false;
        self.0.available.notify_all();
    }
}

impl Overlay {
    pub(super) fn instance(&self) -> Option<uuid::Uuid> {
        *lock(&self.instance)
    }

    fn destroyed(&self, session: &mut Session, instance: uuid::Uuid) -> Option<String> {
        let mut current = lock(&self.instance);
        if *current != Some(instance) {
            return None;
        }
        *current = None;
        #[cfg(windows)]
        self.needs_flush.store(true, Ordering::Release);
        session.release_window()
    }

    // Only background builders wait. Neither this lock nor the session lock crosses a window API.
    fn claim(&self) -> Option<WindowSlot<'_>> {
        let mut busy = self
            .available
            .wait_while(lock(&self.building), |busy| {
                *busy && !self.exiting.load(Ordering::Acquire)
            })
            .unwrap_or_else(|e| e.into_inner());
        if self.exiting.load(Ordering::Acquire) {
            return None;
        }
        *busy = true;
        Some(WindowSlot(self))
    }

    // Ownership may have changed while this worker waited for another monitor's placement.
    pub(super) fn claim_for(
        &self,
        current: impl FnOnce() -> bool,
    ) -> Result<WindowSlot<'_>, CommandError> {
        let slot = self.claim().ok_or_else(stopped)?;
        if current() {
            Ok(slot)
        } else {
            Err(super::expired())
        }
    }

    fn stop(&self) {
        let _busy = lock(&self.building);
        self.exiting.store(true, Ordering::Release);
        self.available.notify_all();
    }
}

pub(crate) fn register(app: &AppHandle) {
    let handle = app.clone();
    app.once("capture-warmup", move |_| {
        std::thread::spawn(move || {
            if let Some(slot) = state(&handle).capture_overlay.claim()
                && read(&handle, |s| matches!(s, Session::Idle))
            {
                let _ = slot.window(&handle, false);
            }
        });
    });
}

pub(crate) fn main_loaded(webview: &Webview, payload: &PageLoadPayload<'_>) {
    if webview.label() == crate::shell::MAIN_WINDOW && payload.event() == PageLoadEvent::Finished {
        let _ = webview.eval(include_str!("warmup.js"));
    }
}

#[derive(Clone, PartialEq)]
#[cfg_attr(test, derive(Default))]
pub(super) struct Display {
    name: Option<String>,
    origin: (i32, i32),
    size: (u32, u32),
    scale: f64,
}

impl Display {
    pub(super) fn at(app: &AppHandle, x: f64, y: f64) -> Option<Self> {
        let monitor = app.monitor_from_point(x, y).ok()??;
        Some(Self {
            name: monitor.name().cloned(),
            origin: (monitor.position().x, monitor.position().y),
            size: (monitor.size().width, monitor.size().height),
            scale: monitor.scale_factor(),
        })
    }

    pub(super) fn matches_image(&self, origin: (i32, i32), size: (u32, u32)) -> bool {
        self.origin == origin && self.size == size
    }

    pub(super) fn fits(&self, window: &WebviewWindow) -> bool {
        let rect = overlay_window(ScreenRect {
            x: self.origin.0,
            y: self.origin.1,
            width: self.size.0,
            height: self.size.1,
        });
        Self::at(window.app_handle(), f64::from(rect.x), f64::from(rect.y)).as_ref() == Some(self)
            && window
                .inner_position()
                .is_ok_and(|p| (p.x, p.y) == self.origin)
            && window
                .inner_size()
                .is_ok_and(|s| (s.width, s.height) == (rect.width, rect.height))
            && window.scale_factor().is_ok_and(|scale| scale == self.scale)
    }
}

pub(super) fn moved() -> CommandError {
    CommandError::new(
        ErrorKind::CaptureSourceMoving,
        "capture display geometry changed",
    )
}

fn stopped() -> CommandError {
    CommandError::system("capture window is shutting down")
}

// This probe runs off the UI thread. A broken renderer can leave a valid native window handle.
pub(super) fn responds(window: &WebviewWindow) -> bool {
    let (send, recv) = mpsc::channel();
    window
        .eval_with_callback(
            "document.documentElement.dataset.captureListening === 'true'",
            move |v| {
                let _ = send.send(v);
            },
        )
        .is_ok()
        && recv
            .recv_timeout(Duration::from_secs(1))
            .is_ok_and(|v| v == "true")
}

impl WindowSlot<'_> {
    pub(super) fn window(
        &self,
        app: &AppHandle,
        check_renderer: bool,
    ) -> Result<WebviewWindow, CommandError> {
        let overlay = self.0;
        if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
            if !check_renderer || responds(&window) {
                return Ok(window);
            }
            window.destroy().map_err(CommandError::system)?;
            // destroy queues a native event. Wait for Tauri to release the label before rebuilding.
            let deadline = Instant::now() + Duration::from_secs(2);
            while app.get_webview_window(CAPTURE_WINDOW).is_some() {
                if overlay.exiting.load(Ordering::Acquire) || Instant::now() >= deadline {
                    return Err(CommandError::system("capture window did not close"));
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        let window = build_window(app)?;
        let instance = uuid::Uuid::new_v4();
        transition(app, |_| *lock(&overlay.instance) = Some(instance));
        let handle = app.clone();
        window.on_window_event(move |event| match event {
            WindowEvent::Destroyed => {
                let overlay = &state(&handle).capture_overlay;
                if let Some(next) = transition(&handle, |s| overlay.destroyed(s, instance)) {
                    super::spawn_grab(&handle, next);
                }
            }
            WindowEvent::Moved(_)
            | WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. } => {
                let selected = read(&handle, |s| {
                    if state(&handle).capture_overlay.instance() != Some(instance) {
                        return None;
                    }
                    s.selecting(None)
                        .map(|p| (p.token.clone(), p.display.clone()))
                });
                if let Some((token, display)) = selected {
                    let app = handle.clone();
                    std::thread::spawn(move || {
                        if let Some(window) = app.get_webview_window(CAPTURE_WINDOW)
                            && !display.fits(&window)
                        {
                            super::end(&app, &token);
                        }
                    });
                }
            }
            _ => {}
        });
        if overlay.exiting.load(Ordering::Acquire) {
            let _ = window.destroy();
            return Err(stopped());
        }
        Ok(window)
    }
}

pub(crate) fn shutdown(app: &AppHandle) {
    if let Some(desktop) = app.try_state::<crate::desktop::DesktopState>() {
        desktop.capture_overlay.stop();
        super::reset(app);
        if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_late_destroy_cannot_release_the_replacement_windows_hide() {
        let overlay = Overlay::default();
        let current = uuid::Uuid::new_v4();
        *lock(&overlay.instance) = Some(current);
        let mut session = Session::Idle;
        session.start("a");
        let hide = session
            .begin_hide(overlay.instance(), |s| s.cancel("a"))
            .unwrap();
        session.start("b");
        assert!(
            overlay
                .destroyed(&mut session, uuid::Uuid::new_v4())
                .is_none()
        );
        assert!(session.owns_hide(&hide, overlay.instance()));
        assert_eq!(
            overlay.destroyed(&mut session, current).as_deref(),
            Some("b")
        );
        assert!(session.preparing("b"));
        assert!(session.hidden(&hide).is_none());
    }

    #[test]
    fn exit_fences_pending_and_future_builders_without_waiting_for_the_window() {
        let overlay = Overlay::default();
        let building = overlay.claim().unwrap();
        std::thread::scope(|scope| {
            let waiting = scope.spawn(|| overlay.claim().is_some());
            overlay.stop();
            assert!(!waiting.join().unwrap());
        });
        drop(building);
        assert!(overlay.claim().is_none());
    }

    #[test]
    fn frozen_geometry_includes_the_monitor_origin_dimensions_and_scale() {
        let display = Display {
            origin: (-2560, -400),
            size: (2560, 1440),
            scale: 1.5,
            ..Default::default()
        };
        assert!(display.matches_image((-2560, -400), (2560, 1440)));
        assert!(!display.matches_image((0, 0), (2560, 1440)));
        assert!(!display.matches_image((-2560, -400), (1920, 1080)));
        assert!(
            display
                != Display {
                    scale: 1.25,
                    ..display.clone()
                }
        );
    }
}
