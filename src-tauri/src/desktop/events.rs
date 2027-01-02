//! 资料库事件、截图协议的响应，以及要主窗口打开图或收藏截图的请求。

use super::*;
use kinshoko_core::library::LibraryEvent;

#[derive(Debug, PartialEq, Eq)]
enum PinRefresh {
    References,
    All,
}

/// Mode and settings commits arrive while visibility_commit is held. Update reveal
/// authority immediately so rapid off/on transitions cannot preserve a stale reveal.
fn pin_refresh(veils: &Mutex<PinVeils>, notice: &AppNotice) -> Option<PinRefresh> {
    match notice {
        AppNotice::SafeModeCommitted(mode) => {
            let mut veils = lock(veils);
            veils.set_safe_mode(mode.on);
            veils.set_scope(mode.scope);
            Some(PinRefresh::References)
        }
        AppNotice::ApplicationSettingsRestored(mode) => {
            let mut restored = PinVeils::new(mode.on);
            restored.set_scope(mode.scope);
            *lock(veils) = restored;
            Some(PinRefresh::All)
        }
        AppNotice::RegistryChanged
        | AppNotice::Library(
            LibraryEvent::SafeModeChanged { .. }
            | LibraryEvent::ListStale { .. }
            | LibraryEvent::ImagesChanged { .. },
        ) => Some(PinRefresh::References),
        _ => None,
    }
}

pub(crate) fn on_notice(app: &AppHandle, notice: &AppNotice) {
    let Some(state) = app.try_state::<DesktopState>() else {
        return;
    };
    if matches!(notice, AppNotice::DeskChanged) {
        let app = app.clone();
        std::thread::spawn(move || desk_commands::apply(&app, None));
    }
    if let Some(refresh) = pin_refresh(&state.veils, notice) {
        if refresh == PinRefresh::All {
            clear_viewer_reference(app);
            capture::reset(app);
            if let Some(window) = app.get_webview_window(capture::CAPTURE_WINDOW) {
                let _ = window.destroy();
            }
        }
        let app = app.clone();
        std::thread::spawn(move || match refresh {
            PinRefresh::References => pins::references_changed(&app),
            PinRefresh::All => pins::refresh_all(&app),
        });
    }
}

/// 冻结屏幕交出抓屏时预先编好的 BMP；历史中的截图与参考组自带的截图直接读文件，是 PNG。
/// 两种都内嵌截取时的显示器配置文件。
pub(super) fn capture_response<R: tauri::Runtime>(
    app: &AppHandle<R>,
    path: &str,
    query: Option<&str>,
) -> Response<Vec<u8>> {
    if let Some(request) = kinshoko_core::desktop::parse_thumb_route(path, query) {
        return capture_thumb_response(app, request);
    }
    let mut content_type = "image/png";
    let body = if let Some(token) = path.strip_prefix("screen/") {
        // 阶段名沿用 png.begin / png.end（scripts/perf/capture-timing.mjs 按名取）；
        // 预编之后这一段只是交出字节，编码耗时见 frozen.encoded 之前的一段。
        timing("png.begin");
        let image = capture::frozen_image(app, token);
        timing(&format!(
            "png.end bytes={}",
            image.as_ref().map_or(0, Vec::len)
        ));
        content_type = capture::FROZEN_IMAGE_TYPE;
        image
    } else if let Some((group, member)) =
        path.strip_prefix("group/").and_then(|p| p.split_once('/'))
    {
        // 参考组自带的截图（#270），参考组面板的缩略图用。
        let file = lock(&state(app).groups).capture_path(group, member);
        file.and_then(|f| std::fs::read(f).ok())
    } else {
        // 短锁取租约，锁外读文件：读的途中条目被删也不会删掉文件。
        let lease = lock(&state(app).history).lease(path);
        lease.and_then(|lease| std::fs::read(lease.path()).ok())
    };
    match body {
        Some(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CACHE_CONTROL, "no-store")
            .body(bytes),
        None => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new()),
    }
    .expect("响应合法")
}

fn capture_thumb_response<R: tauri::Runtime>(
    app: &AppHandle<R>,
    request: Result<
        kinshoko_core::desktop::CaptureThumbRequest,
        kinshoko_core::desktop::CaptureThumbError,
    >,
) -> Response<Vec<u8>> {
    let response = |status, bytes: Vec<u8>, content_type: Option<&str>| {
        let mut builder = Response::builder()
            .status(status)
            .header(header::CACHE_CONTROL, "no-store");
        if let Some(content_type) = content_type {
            builder = builder.header(header::CONTENT_TYPE, content_type);
        }
        builder.body(bytes).expect("响应合法")
    };
    let request = match request {
        Ok(request) => request,
        Err(kinshoko_core::desktop::CaptureThumbError::BadRequest) => {
            return response(StatusCode::BAD_REQUEST, Vec::new(), None);
        }
        Err(_) => return response(StatusCode::INTERNAL_SERVER_ERROR, Vec::new(), None),
    };
    let lease = {
        let mut history = lock(&state(app).history);
        if history.visible_entry(&request.capture_id).is_none() {
            None
        } else {
            history.lease(&request.capture_id)
        }
    };
    let Some(lease) = lease else {
        return response(StatusCode::NOT_FOUND, Vec::new(), None);
    };
    match state(app).thumb_cache.serve(&lease, &request) {
        Ok(thumb) => response(StatusCode::OK, thumb.bytes, Some(thumb.mime)),
        Err(kinshoko_core::desktop::CaptureThumbError::BadRequest) => {
            response(StatusCode::BAD_REQUEST, Vec::new(), None)
        }
        Err(e) => {
            crate::run_log::warn("生成截图缩略图失败", e);
            response(StatusCode::INTERNAL_SERVER_ERROR, Vec::new(), None)
        }
    }
}

/// 截图历史变了：通知各窗口失效重读（列表按资料库事实对账，通知不带内容）。不持历史锁调用，
/// 也不在这里读任何东西。
pub(super) fn history_changed(app: &AppHandle) {
    publish(app, AppNotice::CaptureHistoryChanged);
}

/// 钉图菜单（#106）和托盘：请主窗口显示参考图、截图历史或订阅页。
/// 主窗口可能还没建好，请求先留着，由它用 `take_open_request` 取走。
pub(super) fn request_open(app: &AppHandle, request: OpenInKinshoko) {
    *lock(&state(app).pending_open) = Some(request);
    shell::open_main_window(app);
    publish(app, AppNotice::OpenInKinshokoRequested);
}

/// Native pin menus request a visible destination in the main window before saving.
pub(super) fn request_collection(app: &AppHandle, id: &str) {
    *lock(&state(app).pending_collection) = Some(id.into());
    shell::open_main_window(app);
    publish(app, AppNotice::CaptureCollectionRequested);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_notice::AppNotices;
    use kinshoko_core::desktop::{PinContent, Placement, SavedPin};
    use kinshoko_core::library::SafeMode;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    #[derive(Default)]
    struct Refreshes(Mutex<Vec<PinRefresh>>);

    fn record_pin_refresh(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
        if let Some(refresh) = pin_refresh(&app.state::<Mutex<PinVeils>>(), notice) {
            lock(&app.state::<Refreshes>().0).push(refresh);
        }
    }

    #[test]
    fn safe_mode_commit_rechecks_pins_and_revokes_a_reveal_before_delivery_returns() {
        let mut veils = PinVeils::new(true);
        let pin = SavedPin {
            id: "pin".into(),
            content: PinContent::Reference {
                library_id: "library".into(),
                image_id: "image".into(),
                source_width: 10,
                source_height: 10,
            },
            crop: None,
            width: 10,
            height: 10,
            placement: Placement::default(),
            opacity: 1.0,
            locked: false,
            member: None,
        };
        veils.reveal(&pin.id);
        assert!(!veils.veiled(&pin, Some(true)));
        let app = mock_builder()
            .manage(Mutex::new(veils))
            .manage(Refreshes::default())
            .manage(AppNotices::<MockRuntime>::new(vec![record_pin_refresh]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let app = app.handle();
        let state = app.state::<Mutex<PinVeils>>();
        let on = SafeMode::new(true, Default::default());
        publish(
            app,
            AppNotice::SafeModeCommitted(SafeMode { on: false, ..on }),
        );
        publish(app, AppNotice::SafeModeCommitted(on));
        assert!(lock(&state).veiled(&pin, Some(true)));
        assert_eq!(
            *lock(&app.state::<Refreshes>().0),
            [PinRefresh::References, PinRefresh::References]
        );

        lock(&state).reveal(&pin.id);
        publish(app, AppNotice::ApplicationSettingsRestored(on));
        assert!(lock(&state).veiled(&pin, Some(true)));
        assert_eq!(
            lock(&app.state::<Refreshes>().0).last(),
            Some(&PinRefresh::All)
        );
    }
    use image::RgbaImage;
    use kinshoko_core::desktop::{CaptureEntry, CaptureHistory, Screenshot};
    use kinshoko_core::reference_groups::{Desk, ReferenceGroups};

    #[test]
    fn refreshing_the_tray_badge_preserves_a_pending_open_request() {
        let (_dir, app, _) = capture_fixture(4, 4);
        let desktop = state(app.handle());
        *lock(&desktop.pending_open) = Some(OpenInKinshoko::Subscriptions);
        crate::desktop::set_tray_badge(app.handle(), 7, true);
        assert_eq!(*lock(&desktop.tray_news), (7, true));
        assert_eq!(
            lock(&desktop.pending_open).take(),
            Some(OpenInKinshoko::Subscriptions)
        );
    }

    fn capture_fixture(
        width: u32,
        height: u32,
    ) -> (tempfile::TempDir, tauri::App<MockRuntime>, CaptureEntry) {
        let dir = tempfile::tempdir().unwrap();
        let captures = dir.path().join("captures");
        let mut history = CaptureHistory::open(&captures).unwrap();
        let shot = Screenshot {
            image: RgbaImage::from_pixel(width, height, image::Rgba([20, 80, 160, 255])),
            icc: None,
        };
        let prepared = CaptureHistory::prepare(&shot).unwrap();
        let entry = history.add_prepared(prepared).unwrap();
        let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
        let desk = Desk::open(dir.path(), groups.clone(), &mut history).unwrap();
        let app = mock_builder()
            .manage(crate::desktop::DesktopState::new(
                history, desk, groups, captures,
            ))
            .build(mock_context(noop_assets()))
            .unwrap();
        (dir, app, entry)
    }

    fn no_store(response: &Response<Vec<u8>>) {
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL).unwrap(),
            "no-store"
        );
    }

    #[test]
    fn capture_thumb_protocol_serves_derivatives_and_rejects_bad_or_invisible_requests() {
        let (_dir, app, entry) = capture_fixture(640, 400);
        let app = app.handle();
        let path = format!("{}/thumb/256", entry.id);
        let query = format!("v={}&w=217", kinshoko_core::desktop::CAPTURE_THUMB_PIPELINE);
        let response = capture_response(app, &path, Some(&query));
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).unwrap(),
            "image/webp"
        );
        assert!(!response.body().is_empty());
        no_store(&response);

        for (path, query) in [
            (path.as_str(), None),
            (path.as_str(), Some("v=wrong&w=217")),
            (path.as_str(), Some("v=v2&w=300")),
            ("../thumb/256", Some(query.as_str())),
        ] {
            let response = capture_response(app, path, query);
            assert_eq!(
                response.status(),
                StatusCode::BAD_REQUEST,
                "{path} {query:?}"
            );
            no_store(&response);
        }

        let missing = "missing/thumb/256";
        let response = capture_response(app, missing, Some(&query));
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        no_store(&response);

        lock(&state(app).history).delete(&entry.id).unwrap();
        let response = capture_response(app, &path, Some(&query));
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        no_store(&response);
    }

    #[test]
    fn old_capture_id_route_still_serves_the_original_png() {
        let (_dir, app, entry) = capture_fixture(640, 400);
        let app = app.handle();
        let response = capture_response(app, &entry.id, None);
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).unwrap(),
            "image/png"
        );
        assert!(response.body().starts_with(b"\x89PNG\r\n\x1a\n"));
        no_store(&response);
    }
    #[test]
    fn group_capture_route_still_serves_the_members_own_png() {
        let dir = tempfile::tempdir().unwrap();
        let captures = dir.path().join("captures");
        let mut history = CaptureHistory::open(&captures).unwrap();
        let shot = Screenshot {
            image: RgbaImage::from_pixel(12, 8, image::Rgba([20, 80, 160, 255])),
            icc: None,
        };
        let entry = history
            .add_prepared(CaptureHistory::prepare(&shot).unwrap())
            .unwrap();
        let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
        let mut desk = Desk::open(dir.path(), groups.clone(), &mut history).unwrap();
        let pin = SavedPin {
            id: "pin".into(),
            content: PinContent::Capture {
                capture_id: entry.id.clone(),
            },
            crop: None,
            width: 12,
            height: 8,
            placement: Placement::default(),
            opacity: 1.0,
            locked: false,
            member: None,
        };
        let pinned = desk.pin(pin, &mut history).unwrap();
        desk.flush().unwrap();
        let member = pinned.pin.member.unwrap();
        let app = mock_builder()
            .manage(crate::desktop::DesktopState::new(
                history, desk, groups, captures,
            ))
            .build(mock_context(noop_assets()))
            .unwrap();
        let app = app.handle();

        let path = format!("group/{}/{}", member.group_id, member.member_id);
        let response = capture_response(app, &path, None);
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).unwrap(),
            "image/png"
        );
        assert!(response.body().starts_with(b"\x89PNG\r\n\x1a\n"));
        no_store(&response);
    }

    #[test]
    fn registry_changes_recheck_references_even_without_an_active_library_event() {
        assert_eq!(
            pin_refresh(
                &Mutex::new(PinVeils::new(false)),
                &AppNotice::RegistryChanged
            ),
            Some(PinRefresh::References)
        );
    }
}
