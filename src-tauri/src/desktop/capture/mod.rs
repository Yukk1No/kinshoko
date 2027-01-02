//! 框选截图（F1）：冻结光标所在的显示器，在上面框选区域，钉住或复制。
//!
//! 流程（#7 原型）：抓取整台显示器 → 记下截取时的显示器配置文件 → 把隐藏的框选窗口移到显示器的
//! 物理矩形上（让出最下面一行，ADR 0011）→ 页面载入冻结屏幕后调用 `capture_ready` 才显示，免得先闪一下空窗口。
//! The main page warms an empty, hidden overlay after startup. F1 also works before warmup.
//! 选区以相对显示器的物理像素传回；落在未遮挡参考图内时保留来源、按原始像素裁下，否则裁下屏幕像素。
//! 两种结果都存入截图历史（#227）。

use kinshoko_core::error_projection::ErrorKind;

mod finish;
mod overlay;
mod session;
mod sources;

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use kinshoko_core::desktop::{
    CaptureSurface, FrozenScreen, OriginalPixels, Region, ScreenRect, Screenshot, overlay_window,
};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindowBuilder};

pub use finish::*;
pub(crate) use overlay::{Overlay, shutdown};
pub(super) use overlay::{main_loaded, register};
use session::{FrozenImage, Pending, StartEffect, read, transition};
pub(crate) use session::{Session, reset};
pub use sources::*;
use sources::{main_metrics, references, request_main_frame, same_surfaces};

use super::state;
use crate::command_error::CommandError;
use crate::data_dirs::SharedWebview as _;
use crate::shell::window_pages;
use crate::window_events::{self, WindowRequest};
use kinshoko_core::WorkspaceSession;
use kinshoko_core::diagnostics::{LogEvent, WindowKind};
use kinshoko_core::session::Grant;

pub const CAPTURE_WINDOW: &str = window_pages::CAPTURE.label;

pub(super) struct ReferenceSurface {
    pub window: String,
    /// 原生钉图（没有 WebView 窗口）：看得见的槽的窗口句柄。
    pub hwnd: Option<isize>,
    pub selection: CaptureSurface,
}

/// 开始截图：已经在框选时把框选窗口叫到前面，否则在别的线程上抓屏。
pub fn start(app: &AppHandle) {
    super::timing("start");
    crate::run_log::record(LogEvent::CaptureStarted);
    let token = uuid::Uuid::new_v4().simple().to_string();
    match transition(app, |s| s.start(&token)) {
        StartEffect::Grab => {}
        StartEffect::Focus(current) => {
            let app = app.clone();
            std::thread::spawn(move || refocus(&app, &current));
            return;
        }
        StartEffect::Nothing => return,
    }
    spawn_grab(app, token);
}

fn spawn_grab(app: &AppHandle, token: String) {
    let worker = app.clone();
    let worker_token = token.clone();
    let spawned = std::thread::Builder::new()
        .name("kinshoko-capture".into())
        .spawn(move || {
            if let Err(e) = grab_and_show(&worker, &worker_token) {
                crate::run_log::error("截图失败", e);
                end(&worker, &worker_token);
            }
        });
    if spawned.is_err() {
        end(app, &token);
    }
}

fn refocus(app: &AppHandle, token: &str) {
    if let Some(window) = app.get_webview_window(CAPTURE_WINDOW)
        && overlay::responds(&window)
    {
        if window.is_visible().unwrap_or(false) {
            show_current(app, token, &window);
        } else if read(app, |s| s.page_ready(token)) {
            let _ = window_events::send(app, WindowRequest::CaptureSession);
        }
    } else {
        cancel(app, token, true);
    }
}

fn cancel(app: &AppHandle, token: &str, retry: bool) {
    let (hide, restart, cancelled) = transition(app, |s| {
        let restart =
            (retry && s.page_ready(token)).then(|| uuid::Uuid::new_v4().simple().to_string());
        let mut cancelled = false;
        let hide = s.begin_hide(state(app).capture_overlay.instance(), |s| {
            cancelled = s.cancel(token);
            cancelled
        });
        // Queue renderer recovery under the same lock so a subsequent revoke clears it.
        (
            hide,
            restart.filter(|next| s.start(next) == StartEffect::Grab),
            cancelled,
        )
    });
    if cancelled && !retry {
        use crate::onboarding::{Action, CaptureResult, record};
        record(app, Action::Capture(CaptureResult::Cancelled));
    }
    if let Some(hide) = hide {
        hide_capture_window(app, hide);
    }
    if let Some(next) = restart {
        spawn_grab(app, next);
    }
}

fn end(app: &AppHandle, token: &str) {
    if let Some(hide) = transition(app, |s| {
        s.begin_hide(state(app).capture_overlay.instance(), |s| s.end(token))
    }) {
        hide_capture_window(app, hide);
    }
}

fn hide_capture_window(app: &AppHandle, hide: session::Hide) {
    let handle = app.clone();
    // Show and hide must both execute on the UI thread. Returning from a worker's
    // window.hide() would only acknowledge dispatch, not the actual visibility change.
    if let Err(error) = app.run_on_main_thread(move || {
        let app = &handle;
        if !read(app, |s| {
            s.owns_hide(&hide, state(app).capture_overlay.instance())
        }) {
            return;
        }
        if let Some(window) = app.get_webview_window(CAPTURE_WINDOW) {
            let hidden = window.hide();
            #[cfg(windows)]
            super::win32::restore_tool_window(&window);
            if hidden.is_err() || window.is_visible().unwrap_or(true) {
                // Do not release another grab until the native window is gone.
                let _ = window.destroy();
                return;
            }
            #[cfg(windows)]
            state(app)
                .capture_overlay
                .needs_flush
                .store(true, Ordering::Release);
            crate::run_log::record(LogEvent::WindowHidden {
                window: WindowKind::Capture,
            });
            let _ = window_events::send(app, WindowRequest::CaptureSession);
        }
        if let Some(next) = transition(app, |s| s.hidden(&hide)) {
            spawn_grab(app, next);
        }
    }) {
        crate::run_log::warn("capture hide dispatch failed", error);
    }
}

pub(super) fn revoke(app: &AppHandle) {
    if let Some(hide) = transition(app, |s| s.revoke(state(app).capture_overlay.instance())) {
        hide_capture_window(app, hide);
    }
}

/// 离开作用域时结束自己的会话并隐藏窗口。
struct CloseOnDrop<'a>(&'a AppHandle, &'a str);

impl Drop for CloseOnDrop<'_> {
    fn drop(&mut self) {
        end(self.0, self.1);
    }
}

fn build_window(app: &AppHandle) -> Result<tauri::WebviewWindow, CommandError> {
    let started = std::time::Instant::now();
    let window = WebviewWindowBuilder::new(app, CAPTURE_WINDOW, window_pages::CAPTURE.url())
        .initialization_script(crate::shell::window_seed(app, &window_pages::CAPTURE))
        .title(crate::ui_text::text(
            crate::ui_text::Text::CaptureWindowTitle,
        ))
        .decorations(false)
        .resizable(false)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .focused(false)
        .shared_webview(app)
        .build()
        .map_err(CommandError::system)?;
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        super::win32::disable_transitions(hwnd.0 as isize);
        super::win32::make_tool_window(hwnd.0 as isize);
    }
    crate::run_log::window_created(WindowKind::Capture, started);
    Ok(window)
}

fn grab_and_show(app: &AppHandle, token: &str) -> Result<(), CommandError> {
    #[cfg(windows)]
    crate::shell::guide::before_grab(app)?;
    // The HWND can be hidden one compositor frame before the desktop pixels change.
    #[cfg(windows)]
    if read(app, |s| {
        s.preparing(token)
            && state(app)
                .capture_overlay
                .needs_flush
                .swap(false, Ordering::AcqRel)
    }) {
        super::win32::flush_desktop();
    }
    if !read(app, |s| s.preparing(token)) {
        return Err(expired());
    }
    let cursor = app.cursor_position().map_err(CommandError::system)?;
    let monitor = xcap::Monitor::from_point(cursor.x.floor() as i32, cursor.y.floor() as i32)
        .map_err(CommandError::system)?;
    let display = overlay::Display::at(app, cursor.x, cursor.y).ok_or_else(overlay::moved)?;
    let grant = crate::library::workspace_session(app).grant();
    let mut frozen = None;
    for _ in 0..5 {
        let geometry_generation = state(app)
            .capture_geometry_generation
            .load(Ordering::SeqCst);
        let metrics = main_metrics(app)?;
        let before = metrics
            .as_ref()
            .map(|m| request_main_frame(app, m))
            .transpose()?;
        if main_metrics(app)? != metrics {
            continue;
        }
        let before_surfaces = references(app, metrics.as_ref().zip(before.as_ref()))?;
        let image = monitor.capture_image().map_err(CommandError::system)?;
        super::timing("grabbed");
        let after = metrics
            .as_ref()
            .map(|m| request_main_frame(app, m))
            .transpose()?;
        if main_metrics(app)? != metrics || before != after {
            continue;
        }
        let confirmed = references(app, metrics.as_ref().zip(after.as_ref()))?;
        if state(app)
            .capture_geometry_generation
            .load(Ordering::SeqCst)
            != geometry_generation
            || !same_surfaces(&before_surfaces, &confirmed)
        {
            continue;
        }
        check_grant(crate::library::workspace_session(app), &grant)?;
        frozen = Some((image, before_surfaces));
        break;
    }
    let (image, references) = frozen.ok_or_else(|| {
        CommandError::new(ErrorKind::CaptureSourceMoving, "参考图正在移动，请重新框选")
    })?;
    let origin = (
        monitor.x().map_err(CommandError::system)?,
        monitor.y().map_err(CommandError::system)?,
    );
    let icc = monitor.name().ok().and_then(|name| display_profile(&name));
    super::timing(&format!(
        "frozen references={} covered={}",
        references.len(),
        references
            .iter()
            .map(|r| r.selection.covered.len())
            .sum::<usize>()
    ));
    let (width, height) = image.dimensions();
    if !display.matches_image(origin, (width, height)) {
        return Err(overlay::moved());
    }
    let screen = Screenshot { image, icc };
    // 冻结屏幕在这里就编好（BMP，一次拷贝），页面来取时直接交出，不在请求里现编（#147 S13-a）。
    // 页面要等会话进入 `Selecting` 才拿得到令牌，所以先编好再转换，不用等待原语。
    let prepared = match screen.to_bmp() {
        Ok(bytes) => {
            super::timing(&format!("frozen.encoded bytes={}", bytes.len()));
            Some(bytes)
        }
        Err(e) => {
            crate::run_log::warn("冻结屏幕编码失败", e);
            None
        }
    };
    let pending = Pending {
        frame: Arc::new(session::Frame::new(screen, origin, references)),
        frozen: Mutex::new(prepared),
        token: token.to_owned(),
        grant,
        display,
    };
    let workspace = crate::library::workspace_session(app);
    let current = || workspace.is_grant_current(&grant) && read(app, |s| s.preparing(token));
    // Keep ownership of window placement until this frame has been published.
    let slot = state(app).capture_overlay.claim_for(current)?;
    let window = slot.window(app, true)?;
    if !current() {
        return Err(expired());
    }
    super::timing("window.built");
    // 窗口让出显示器最下面一行，免得被当成全屏程序（#230，ADR 0011）；冻结屏幕仍是整台显示器，
    // 拖到最下面时选区补上这一行（页面的 `reachEdges`）。
    let rect = overlay_window(ScreenRect {
        x: origin.0,
        y: origin.1,
        width,
        height,
    });
    // 先移到目标显示器再定尺寸：跨越缩放比例不同的显示器时，移动会先按新比例改一次尺寸。
    window
        .set_position(PhysicalPosition::new(rect.x, rect.y))
        .map_err(CommandError::system)?;
    window
        .set_size(PhysicalSize::new(rect.width, rect.height))
        .map_err(CommandError::system)?;
    if !pending.display.fits(&window) {
        return Err(overlay::moved());
    }
    transition(app, |s| {
        s.frozen(pending, workspace.is_grant_current(&grant))
    })
    .map_err(|_| expired())?;
    // 复用的页面早已载入：通知它取这次的冻结屏幕。新建的页面载入时自己会取。
    window_events::send(app, WindowRequest::CaptureSession).map_err(CommandError::system)?;
    Ok(())
}

fn expired() -> CommandError {
    CommandError::new(
        ErrorKind::CaptureSessionExpired,
        "截图会话已失效，请重新框选",
    )
}

/// 框选途中安全模式变了：这次截图作废。
fn safe_mode_changed() -> CommandError {
    CommandError::new(
        ErrorKind::CaptureSafeModeChanged,
        "安全模式已变化，请重新框选",
    )
}

/// 锁外预检：授权已失效就尽早丢弃这次截图的工作。最终以门内的 `finish::commit_frozen` 为准。
fn check_grant(session: &WorkspaceSession, grant: &Grant) -> Result<(), CommandError> {
    if session.is_grant_current(grant) {
        Ok(())
    } else {
        Err(safe_mode_changed())
    }
}

#[cfg(windows)]
fn display_profile(device: &str) -> Option<Vec<u8>> {
    super::win32::display_profile(device)
}

#[cfg(not(windows))]
fn display_profile(_device: &str) -> Option<Vec<u8>> {
    None
}

/// 冻结屏幕的 BMP，供自定义协议使用。标记不对（已是上一次的截图）时为 `None`。
/// 平时交出抓屏时预先编好的字节；已经交过（页面重新载入）时在锁外从截图重编一份。
pub fn frozen_image<R: tauri::Runtime>(app: &AppHandle<R>, token: &str) -> Option<Vec<u8>> {
    match read(app, |s| s.take_frozen(token))? {
        FrozenImage::Prepared(bytes) => Some(bytes),
        FrozenImage::Encode(frame) => frame.screen.to_bmp().ok(),
    }
}

/// 冻结屏幕的媒体类型，与 [`frozen_image`] 一致。
pub const FROZEN_IMAGE_TYPE: &str = "image/bmp";

pub(super) fn send_screen(
    app: &AppHandle,
    token: &str,
    from_overlay: bool,
    responder: tauri::UriSchemeResponder,
) {
    let workspace = crate::library::workspace_session(app);
    let grant = read(app, |s| s.selecting(Some(token)).map(|p| p.grant));
    if from_overlay
        && let Some(grant) = grant
        && workspace.is_grant_current(&grant)
    {
        let response = super::capture_response(app, &format!("screen/{token}"), None);
        let permit = workspace.visibility();
        if permit.confirm(&grant).is_ok() && read(app, |s| s.page_ready(token)) {
            responder.respond(response);
            return;
        }
    }
    responder.respond(
        tauri::http::Response::builder()
            .status(tauri::http::StatusCode::NOT_FOUND)
            .body(Vec::new())
            .expect("valid empty response"),
    );
}

/// 开始截图（主窗口的“截图”按钮）。
#[tauri::command]
pub async fn start_capture(app: AppHandle) {
    start(&app);
}

/// 框选窗口要显示的冻结屏幕；没有进行中的截图时为 `None`。
#[tauri::command]
pub async fn frozen_screen(app: AppHandle) -> Option<FrozenScreen> {
    super::timing("frozen_screen");
    read(&app, |s| {
        let p = s.selecting(None)?;
        check_grant(crate::library::workspace_session(&app), &p.grant).ok()?;
        Some(FrozenScreen {
            width: p.frame.screen.image.width(),
            height: p.frame.screen.image.height(),
            image: format!("screen/{}", p.token),
        })
    })
}

/// 框选读数（#103）：选区（相对显示器的物理像素）得到参考视图时为结果的原始像素尺寸，
/// 普通截图为 `None`。只读冻结时的来源，与完成时的判断相同。
#[tauri::command]
pub async fn capture_readout(
    app: AppHandle,
    region: Region,
    token: String,
) -> Option<OriginalPixels> {
    let frame = read(&app, |s| s.frame(&token))?;
    frame.selection(region).original_pixels()
}

/// 冻结屏幕已经画好：显示框选窗口。
#[tauri::command]
pub async fn capture_ready(app: AppHandle, window: tauri::WebviewWindow, token: String) {
    if window.label() == CAPTURE_WINDOW {
        show_current(&app, &token, &window);
    }
}

fn show_current(app: &AppHandle, token: &str, window: &tauri::WebviewWindow) {
    let Some((grant, display)) = read(app, |s| {
        s.selecting(Some(token))
            .map(|p| (p.grant, p.display.clone()))
    }) else {
        return;
    };
    if !display.fits(window) {
        end(app, token);
        return;
    }
    let owner = token.to_owned();
    let window = window.clone();
    let shown = kinshoko_core::VisibilityPermit::commit_grant(
        crate::library::workspace_session(app),
        &grant,
        |_| safe_mode_changed(),
        |_| {
            app.run_on_main_thread(move || {
                let app = window.app_handle();
                if read(app, |s| s.page_ready(&owner))
                    && crate::library::workspace_session(app).is_grant_current(&grant)
                {
                    let shown = window.show();
                    #[cfg(windows)]
                    super::win32::restore_tool_window(&window);
                    if shown.and_then(|()| window.set_focus()).is_ok() {
                        super::timing("shown");
                    } else {
                        end(app, &owner);
                    }
                }
            })
            .map_err(CommandError::system)
        },
    );
    if shown.is_err() {
        end(app, token);
    }
}

#[tauri::command]
pub async fn cancel_capture(app: AppHandle, token: String) {
    cancel(&app, &token, false);
}
