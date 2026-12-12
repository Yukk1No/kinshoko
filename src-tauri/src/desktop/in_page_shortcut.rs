//! Global shortcuts that collide with an in-page shortcut (currently `F1`, which defaults to
//! desktop capture globally and selects a region in the focused library viewer or wall card).
//!
//! When the main window is focused and a colliding global hotkey fires, the native shell asks the
//! main WebView whether its focused view handled the key before falling back to the global action.

use std::collections::HashMap;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use kinshoko_core::ShortcutAction;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{Code, Shortcut};

use super::{lock, state};
use crate::command_error::CommandError;
use crate::window_events::{self, WindowRequest};

const IN_PAGE_SHORTCUT_TIMEOUT: Duration = Duration::from_millis(250);

/// Returns the DOM `KeyboardEvent.key` when a global shortcut can be consumed by an in-page
/// handler in the main window.
pub(crate) fn in_page_key(action: ShortcutAction, shortcut: Shortcut) -> Option<&'static str> {
    if action == ShortcutAction::Capture && shortcut == Shortcut::new(None, Code::F1) {
        Some("F1")
    } else {
        None
    }
}

/// One-shot handoff channel for in-page shortcut probes. Multiple concurrent presses are tracked
/// independently by token so rapid presses do not cancel each other.
#[derive(Default)]
pub(crate) struct InPageShortcutChannel {
    pending: Mutex<HashMap<String, PendingShortcut>>,
    changed: Condvar,
}

struct PendingShortcut {
    window: isize,
    handled: Option<bool>,
}

impl InPageShortcutChannel {
    pub(crate) fn register(&self, token: String, window: isize) {
        lock(&self.pending).insert(
            token,
            PendingShortcut {
                window,
                handled: None,
            },
        );
    }

    pub(crate) fn cancel(&self, token: &str) {
        lock(&self.pending).remove(token);
    }

    pub(crate) fn resolve(&self, token: &str, window: isize, handled: bool) -> bool {
        let mut pending = lock(&self.pending);
        if let Some(entry) = pending.get_mut(token)
            && entry.window == window
            && entry.handled.is_none()
        {
            entry.handled = Some(handled);
            self.changed.notify_all();
            return true;
        }
        false
    }

    pub(crate) fn invalidate(&self) {
        lock(&self.pending).clear();
        self.changed.notify_all();
    }

    pub(crate) fn wait(&self, token: &str, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        let mut pending = lock(&self.pending);
        loop {
            let Some(entry) = pending.get(token) else {
                return false;
            };
            if let Some(handled) = entry.handled {
                pending.remove(token);
                return handled;
            }
            let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
                pending.remove(token);
                return false;
            };
            pending = self
                .changed
                .wait_timeout(pending, remaining)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }
}

fn window_identity(window: &tauri::WebviewWindow) -> Result<isize, CommandError> {
    #[cfg(windows)]
    {
        Ok(window.hwnd().map_err(CommandError::system)?.0 as isize)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Ok(0)
    }
}

pub(crate) fn focused_main_window(app: &AppHandle) -> Option<isize> {
    let window = app.get_webview_window(crate::shell::MAIN_WINDOW)?;
    if !window.is_visible().ok()? || window.is_minimized().ok()? || !window.is_focused().ok()? {
        return None;
    }
    window_identity(&window).ok()
}

pub(crate) fn try_main_window(app: &AppHandle, window: isize, key: &str) -> bool {
    let token = uuid::Uuid::new_v4().simple().to_string();
    let channel = &state(app).in_page_shortcuts;
    channel.register(token.clone(), window);
    if window_events::send(
        app,
        WindowRequest::InPageShortcut {
            request: &token,
            key,
        },
    )
    .is_err()
    {
        channel.cancel(&token);
        return false;
    }
    channel.wait(&token, IN_PAGE_SHORTCUT_TIMEOUT)
}

pub(crate) fn report(
    app: &AppHandle,
    window: &tauri::WebviewWindow,
    request: &str,
    handled: bool,
) -> Result<bool, CommandError> {
    if window.label() != crate::shell::MAIN_WINDOW {
        return Ok(false);
    }
    let identity = window_identity(window)?;
    Ok(state(app)
        .in_page_shortcuts
        .resolve(request, identity, handled))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tauri_plugin_global_shortcut::Modifiers;

    #[test]
    fn only_unmodified_capture_f1_probes_in_page_handlers() {
        assert_eq!(
            in_page_key(ShortcutAction::Capture, Shortcut::new(None, Code::F1)),
            Some("F1")
        );
        assert_eq!(
            in_page_key(ShortcutAction::PinClipboard, Shortcut::new(None, Code::F1)),
            None
        );
        assert_eq!(
            in_page_key(ShortcutAction::HideAllPins, Shortcut::new(None, Code::F1)),
            None
        );
        assert_eq!(
            in_page_key(
                ShortcutAction::Capture,
                Shortcut::new(Some(Modifiers::SHIFT), Code::F1)
            ),
            None
        );
        assert_eq!(
            in_page_key(
                ShortcutAction::Capture,
                Shortcut::new(Some(Modifiers::CONTROL), Code::F1)
            ),
            None
        );
        assert_eq!(
            in_page_key(ShortcutAction::Capture, Shortcut::new(None, Code::F2)),
            None
        );
        assert_eq!(
            in_page_key(ShortcutAction::Capture, Shortcut::new(None, Code::F3)),
            None
        );
        assert_eq!(
            in_page_key(ShortcutAction::Capture, Shortcut::new(None, Code::F4)),
            None
        );
    }

    #[test]
    fn channel_returns_handled_result_for_matching_window_and_ignores_wrong_window() {
        let channel = Arc::new(InPageShortcutChannel::default());
        channel.register("req-1".into(), 42);

        let resolver = Arc::clone(&channel);
        let handle = std::thread::spawn(move || {
            assert!(!resolver.resolve("req-1", 99, false));
            assert!(resolver.resolve("req-1", 42, true));
            assert!(!resolver.resolve("req-1", 42, true));
        });

        assert!(channel.wait("req-1", Duration::from_secs(1)));
        handle.join().unwrap();
    }

    #[test]
    fn channel_returns_false_when_unhandled_invalidated_or_timed_out() {
        let channel = InPageShortcutChannel::default();

        channel.register("unhandled".into(), 10);
        assert!(channel.resolve("unhandled", 10, false));
        assert!(!channel.wait("unhandled", Duration::from_millis(50)));

        channel.register("invalidated".into(), 10);
        channel.invalidate();
        assert!(!channel.resolve("invalidated", 10, true));
        assert!(!channel.wait("invalidated", Duration::from_millis(50)));

        channel.register("timeout".into(), 10);
        assert!(!channel.wait("timeout", Duration::from_millis(10)));
        // A late report arriving after timeout must be rejected so the frontend does not act
        // after native already fell back to desktop capture.
        assert!(!channel.resolve("timeout", 10, true));
    }

    #[test]
    fn concurrent_requests_resolve_independently() {
        let channel = Arc::new(InPageShortcutChannel::default());
        channel.register("first".into(), 7);
        channel.register("second".into(), 7);

        let resolver = Arc::clone(&channel);
        let handle = std::thread::spawn(move || {
            resolver.resolve("second", 7, false);
            resolver.resolve("first", 7, true);
        });

        assert!(channel.wait("first", Duration::from_secs(1)));
        assert!(!channel.wait("second", Duration::from_secs(1)));
        handle.join().unwrap();
    }
}
