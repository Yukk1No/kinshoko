//! 缩略图协议 `thumb` 与原图的内容类型。

use std::sync::atomic::{AtomicU32, Ordering};

use kinshoko_core::diagnostics::took;
use kinshoko_core::session::WorkspaceLensError;

use super::*;

/// 运行日志只记本次运行的前这么多个缩略图请求：首屏够看，滚动时不刷屏。
const LOGGED_THUMBNAILS_LIMIT: u32 = 80;
static LOGGED_THUMBNAILS: AtomicU32 = AtomicU32::new(0);

/// 允许跨域读取图片像素（WebGL2 离场动效、详情面板的色卡）的本应用前端来源精确白名单，严禁通配 `*`。
/// 缩略图协议 `thumb` 与 pixiv 图片协议 `pximg` 共用。
const ALLOWED_PIXEL_ORIGINS: &[&str] = &[
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://127.0.0.1:1420",
    "http://localhost:1420",
];

fn allowed_pixel_origin(origin: Option<&str>) -> Option<&'static str> {
    let origin = origin?;
    ALLOWED_PIXEL_ORIGINS
        .iter()
        .copied()
        .find(|&allowed| allowed == origin)
}

pub(crate) fn with_pixel_cors(
    builder: tauri::http::response::Builder,
    origin: Option<&str>,
) -> tauri::http::response::Builder {
    match allowed_pixel_origin(origin) {
        Some(allowed) => builder
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, allowed)
            .header(header::VARY, "Origin"),
        None => builder,
    }
}

pub fn thumbnail_response<R: Runtime>(
    app: &AppHandle<R>,
    path: &str,
    origin: Option<&str>,
) -> Response<Vec<u8>> {
    let not_found = || {
        with_pixel_cors(
            Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header(header::CACHE_CONTROL, "no-store"),
            origin,
        )
        .body(Vec::new())
        .expect("响应合法")
    };
    let mut parts = path.split('/');
    let (Some(library_id), Some(image_id), Some(px), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return not_found();
    };
    // 读文件前后各放行一次（#123），都由会话负责：平常按发布的快照放行，不拿全局锁、不重开
    // 资料库（#313）；读完复核视角并重新放行（#856）。本次运行的前若干个请求把分段耗时记进
    // 运行日志（#313），与浏览的耗时对照。
    let started = std::time::Instant::now();
    let logged = LOGGED_THUMBNAILS.fetch_add(1, Ordering::Relaxed) < LOGGED_THUMBNAILS_LIMIT;
    let session = &app.state::<LibraryState>().session;
    let read = session.read_image(library_id, image_id, |access| {
        if logged {
            took(
                if access.slow() {
                    "缩略图：核对（加锁路径）"
                } else {
                    "缩略图：核对（快路径）"
                },
                started,
                None,
            );
        }
        let reading = std::time::Instant::now();
        // `full`：1:1 与放大时显示的文件（Library::display，ADR-0005）。看图界面只用这条路，
        // 不直接读原文件——动图、HDR、Chromium 不能精确表示的 ICC 与 CMYK 要换成 sdr 派生图。
        // `fit-<像素>`：查看器缩小显示（适应窗口等）的精确尺寸派生图（Library::display_scaled，#47）。
        let (mime, bytes) = if px == "full" {
            access.display_bytes(None).map_err(|_| NotFound)?
        } else if let Some(fit) = px.strip_prefix("fit-") {
            let fit = fit.parse::<u32>().map_err(|_| NotFound)?;
            access.display_bytes(Some(fit)).map_err(|_| NotFound)?
        } else {
            let px = px.parse::<u32>().map_err(|_| NotFound)?;
            access.thumbnail_bytes(px).map_err(|_| NotFound)?
        };
        if logged {
            took("缩略图：取文件（含生成）", reading, None);
        }
        Ok::<_, NotFound>((mime, bytes))
    });
    let Ok((mime, bytes)) = read else {
        return not_found();
    };
    if logged {
        took("缩略图：一张", started, None);
    }
    with_pixel_cors(
        Response::builder()
            .header(header::CACHE_CONTROL, "no-store")
            .header(header::CONTENT_TYPE, mime),
        origin,
    )
    .body(bytes)
    .expect("响应合法")
}

/// 缩略图请求答不了：没放行、档位不对或文件读不到，一律回 404。
struct NotFound;

impl From<WorkspaceLensError> for NotFound {
    fn from(_: WorkspaceLensError) -> Self {
        Self
    }
}

/// `thumb` 协议与订阅页的可见判断走同一条放行（#856）：未登记、被封印、档位不对都答 404，
/// 能给的带内容类型；放行从会话来，壳只拼响应。
#[cfg(test)]
mod tests {
    use kinshoko_core::library::{ContentRating, ImageEdit, ImportSource};
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::*;

    struct Fixture {
        _dir: tempfile::TempDir,
        app: tauri::App<MockRuntime>,
        library: Arc<Library>,
    }

    impl Fixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let state = LibraryState::new(dir.path().join("device"), SafeMode::from(true));
            let root = dir.path().join("a");
            let library = state
                .session
                .with_libraries(|device| device.create(&root, "a"))
                .unwrap();
            state.session.configure_library(&library);
            let app = mock_builder()
                .manage(state)
                .build(mock_context(noop_assets()))
                .unwrap();
            Self {
                _dir: dir,
                app,
                library,
            }
        }

        fn import(&self, red: u8) -> String {
            let path = self._dir.path().join(format!("{red}.png"));
            image::RgbaImage::from_pixel(4, 3, image::Rgba([red, 34, 56, 255]))
                .save(&path)
                .unwrap();
            self.library
                .import(ImportSource { paths: vec![path] })
                .wait()
                .items[0]
                .outcome
                .image_id()
                .unwrap()
                .to_owned()
        }

        fn seal(&self, image_id: &str) {
            self.library.set_safe_mode(false);
            self.library
                .edit(
                    &[image_id.to_owned()],
                    &[ImageEdit::SetRating {
                        rating: ContentRating::Explicit,
                    }],
                )
                .unwrap();
        }

        fn get(&self, image_id: &str, px: &str) -> Response<Vec<u8>> {
            self.get_with_origin(image_id, px, None)
        }

        fn get_with_origin(
            &self,
            image_id: &str,
            px: &str,
            origin: Option<&str>,
        ) -> Response<Vec<u8>> {
            let path = format!("{}/{image_id}/{px}", self.library.info().id);
            thumbnail_response(self.app.handle(), &path, origin)
        }

        fn shown(&self, image_id: &str) -> bool {
            super::super::image_shown(self.app.handle(), &self.library.info().id, image_id)
        }
    }

    fn content_type(response: &Response<Vec<u8>>) -> Option<&str> {
        response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
    }

    #[test]
    fn rating_another_copy_revokes_a_warm_grid_thumbnail() {
        let f = Fixture::new();
        let image = f.import(19);
        let session = &f.app.state::<LibraryState>().session;
        let other = session
            .with_libraries(|device| device.create(&f._dir.path().join("b"), "b"))
            .unwrap();
        session.configure_library(&other);
        let report = other
            .import(ImportSource {
                paths: vec![f._dir.path().join("19.png")],
            })
            .wait();
        let copy = report.items[0].outcome.image_id().unwrap().to_owned();
        for _ in 0..2 {
            assert_eq!(f.get(&image, "128").status(), StatusCode::OK);
        }
        other.set_safe_mode(false);
        other
            .edit(
                &[copy],
                &[ImageEdit::SetRating {
                    rating: ContentRating::Explicit,
                }],
            )
            .unwrap();
        let denied = f.get(&image, "128");
        assert_eq!(denied.status(), StatusCode::NOT_FOUND);
        assert_eq!(denied.headers()[header::CACHE_CONTROL], "no-store");
        assert!(denied.body().is_empty());
    }

    #[test]
    fn a_visible_image_is_served_with_its_content_type_on_both_paths() {
        let f = Fixture::new();
        let image = f.import(10);
        let expected = "image/png";
        // 第一次走加锁路径并发布快照，第二次按快照放行：两次答得一样。
        for _ in 0..2 {
            let response = f.get(&image, "full");
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(content_type(&response), Some(expected));
            assert!(!response.body().is_empty());
        }
        let thumbnail = f.get(&image, "64");
        assert_eq!(thumbnail.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(thumbnail.status(), StatusCode::OK);
        assert!(content_type(&thumbnail).is_some_and(|t| t.starts_with("image/")));
        assert!(f.shown(&image));
    }

    thread_local! {
        static STEPS: std::cell::RefCell<Vec<&'static str>> = const { std::cell::RefCell::new(Vec::new()) };
    }

    /// 耗时记录在请求所在的线程上同步交出，按线程收集，不串进别的测试。
    fn record(event: kinshoko_core::diagnostics::LogEvent) {
        if let kinshoko_core::diagnostics::LogEvent::Took { step, .. } = event
            && step.starts_with(THUMBNAIL_STEP)
        {
            STEPS.with(|steps| steps.borrow_mut().push(step));
        }
    }

    // 不上界面：运行日志里缩略图耗时步骤名的共同前缀
    const THUMBNAIL_STEP: &str = "缩略图：";

    #[test]
    fn the_logged_timing_steps_follow_the_path_taken() {
        kinshoko_core::diagnostics::set_timing_sink(record);
        let f = Fixture::new();
        let image = f.import(10);
        STEPS.with(|steps| steps.borrow_mut().clear());
        f.get(&image, "full");
        f.get(&image, "full");
        f.get("no-such-image", "full");
        let steps = STEPS.with(|steps| steps.take());
        let suffixes: Vec<_> = steps
            .iter()
            .map(|step| &step[THUMBNAIL_STEP.len()..])
            .collect();
        // 不上界面：断言运行日志里的步骤名
        let expected = [
            "核对（加锁路径）",
            "取文件（含生成）",
            "一张",
            "核对（快路径）",
            "取文件（含生成）",
            "一张",
        ];
        assert_eq!(suffixes, expected, "没放行的请求不记取文件与一张");
    }

    #[test]
    fn missing_sealed_and_malformed_requests_answer_not_found() {
        let f = Fixture::new();
        let shown = f.import(10);
        let sealed = f.import(20);
        f.seal(&sealed);
        assert_eq!(f.get(&shown, "full").status(), StatusCode::OK);
        for (image, px) in [
            (sealed.as_str(), "full"),
            ("no-such-image", "full"),
            (shown.as_str(), "fit-wide"),
            (shown.as_str(), "big"),
        ] {
            let response = f.get(image, px);
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{image}/{px}");
            assert!(content_type(&response).is_none());
            assert!(response.body().is_empty());
        }
        let extra = format!("{}/{shown}/full/more", f.library.info().id);
        assert_eq!(
            thumbnail_response(f.app.handle(), &extra, None).status(),
            StatusCode::NOT_FOUND
        );
        assert!(!f.shown(&sealed));
        assert!(!f.shown("no-such-image"));
    }

    #[test]
    fn cors_headers_echo_only_exact_allowlisted_origins() {
        let f = Fixture::new();
        let image = f.import(42);
        for allowed in [
            "http://tauri.localhost",
            "https://tauri.localhost",
            "tauri://localhost",
            "http://127.0.0.1:1420",
            "http://localhost:1420",
        ] {
            let ok = f.get_with_origin(&image, "64", Some(allowed));
            assert_eq!(ok.status(), StatusCode::OK, "{allowed}");
            assert_eq!(
                ok.headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .and_then(|v| v.to_str().ok()),
                Some(allowed),
                "{allowed}"
            );
            assert_eq!(
                ok.headers().get(header::VARY).and_then(|v| v.to_str().ok()),
                Some("Origin"),
                "{allowed}"
            );

            let missing = f.get_with_origin("no-such-image", "64", Some(allowed));
            assert_eq!(missing.status(), StatusCode::NOT_FOUND, "{allowed}");
            assert_eq!(
                missing
                    .headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .and_then(|v| v.to_str().ok()),
                Some(allowed),
                "{allowed}"
            );
            assert_eq!(
                missing
                    .headers()
                    .get(header::VARY)
                    .and_then(|v| v.to_str().ok()),
                Some("Origin"),
                "{allowed}"
            );
        }

        for disallowed in [
            None,
            Some(""),
            Some("*"),
            Some("null"),
            Some("http://evil.example"),
            Some("http://tauri.localhost.evil.example"),
            Some("http://tauri.localhost/"),
            Some("https://127.0.0.1:1420"),
            Some("http://localhost:1421"),
        ] {
            let ok = f.get_with_origin(&image, "64", disallowed);
            assert_eq!(ok.status(), StatusCode::OK, "{disallowed:?}");
            assert!(
                ok.headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .is_none(),
                "{disallowed:?}"
            );
            assert!(ok.headers().get(header::VARY).is_none(), "{disallowed:?}");

            let missing = f.get_with_origin("no-such-image", "64", disallowed);
            assert_eq!(missing.status(), StatusCode::NOT_FOUND, "{disallowed:?}");
            assert!(
                missing
                    .headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .is_none(),
                "{disallowed:?}"
            );
            assert!(
                missing.headers().get(header::VARY).is_none(),
                "{disallowed:?}"
            );
        }
    }
}
