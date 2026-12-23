use super::stage_dropped_image;
use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
use serde_json::json;

fn png() -> Vec<u8> {
    let mut bytes = Vec::new();
    PngEncoder::new(&mut bytes)
        .write_image(&[10, 20, 30, 255], 1, 1, ExtendedColorType::Rgba8)
        .unwrap();
    bytes
}

#[test]
fn stages_png_with_detected_extension_and_original_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = png();
    let path = stage_dropped_image(dir.path(), "参考.jpg", &bytes).unwrap();
    assert_eq!(path.file_name().unwrap(), "参考.png");
    assert_eq!(std::fs::read(path).unwrap(), bytes);
}

#[test]
fn rejects_non_images_empty_and_corrupt_images_without_writing() {
    let dir = tempfile::tempdir().unwrap();
    for bytes in [b"not an image".as_slice(), b"", b"\x89PNG\r\n\x1a\n"] {
        assert!(stage_dropped_image(dir.path(), "image.png", bytes).is_err());
    }
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn reports_an_empty_dropped_file_before_sniffing() {
    let dir = tempfile::tempdir().unwrap();
    let error = stage_dropped_image(dir.path(), "empty.jpg", &[]).unwrap_err();
    assert_eq!(
        crate::error_projection::ErrorKind::from(error),
        crate::error_projection::ErrorKind::ImportEmptyFile
    );
}

#[test]
fn reports_an_unwritable_staging_location() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("not-a-directory");
    std::fs::write(&file, b"keep").unwrap();
    assert!(stage_dropped_image(&file, "image.png", &png()).is_err());
    assert_eq!(std::fs::read(file).unwrap(), b"keep");
}

#[test]
fn sanitizes_names_and_never_overwrites_collisions() {
    let dir = tempfile::tempdir().unwrap();
    for name in [
        "../../CON.jpg",
        "..\\..\\bad:<name>?.exe",
        "",
        ".",
        "NUL.png",
        &"雪".repeat(300),
    ] {
        let first = stage_dropped_image(dir.path(), name, &png()).unwrap();
        let second = stage_dropped_image(dir.path(), name, &png()).unwrap();
        assert_ne!(first, second);
        assert_eq!(first.parent(), Some(dir.path()));
        assert_eq!(first.extension().unwrap(), "png");
        assert!(
            !first
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .contains(['<', '>', ':', '"', '/', '\\', '|', '?', '*'])
        );
        assert_eq!(std::fs::read(first).unwrap(), png());
    }
}

/// 交给界面的错误代码 JSON 与写进日志的原文（#878）。
fn rejected(dir: &std::path::Path, bytes: &[u8]) -> (serde_json::Value, String) {
    let error = stage_dropped_image(dir, "image.png", bytes).unwrap_err();
    let text = error.to_string();
    let kind = crate::error_projection::ErrorKind::from(error);
    (serde_json::to_value(kind).unwrap(), text)
}

#[test]
fn each_rejection_keeps_its_code_and_text() {
    let dir = tempfile::tempdir().unwrap();
    let text = |s: &str| s.to_owned();
    assert_eq!(
        rejected(dir.path(), b""),
        (json!({"code": "importEmptyFile"}), text("Empty file"))
    );
    assert_eq!(
        rejected(dir.path(), b"not an image"),
        (
            json!({"code": "droppedImageUnsupported"}),
            text("Unsupported dropped image format")
        )
    );
    // 只有文件头：读格式时就失败。
    assert_eq!(
        rejected(dir.path(), b"\x89PNG\r\n\x1a\n"),
        (
            json!({"code": "imageDecode", "detail": "unexpected end of file"}),
            text("unexpected end of file")
        )
    );
    // 文件头完好、像素数据坏了：解码时失败。
    let mut corrupt = png();
    let idat = corrupt.windows(4).position(|w| w == b"IDAT").unwrap();
    corrupt[idat + 6] ^= 0xff;
    let detail = "Format error decoding Png: Corrupt deflate stream. InvalidBlockType";
    assert_eq!(
        rejected(dir.path(), &corrupt),
        (
            json!({"code": "imageDecode", "detail": detail}),
            text(detail)
        )
    );
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn a_staging_write_failure_reports_the_system_text() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("not-a-directory");
    std::fs::write(&file, b"keep").unwrap();
    let (json, text) = rejected(&file, &png());
    // 系统原文随系统语言变，只固定形状：代码是 system，参数与日志原文相同。
    assert_eq!(json, json!({"code": "system", "detail": text}));
    assert!(!text.is_empty());
}

fn spawn_http_once(response: Vec<u8>) -> String {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let _ = stream.write_all(&response);
            let _ = stream.flush();
        }
    });
    format!("http://127.0.0.1:{}", addr.port())
}

#[test]
fn stages_source_url_sidecar_only_for_valid_http_urls() {
    let dir = tempfile::tempdir().unwrap();
    let path = super::stage_dropped_image_with_source(
        dir.path(),
        "art.png",
        &png(),
        Some("https://example.com/work/1"),
    )
    .unwrap();
    assert_eq!(
        super::dropped_image::read_source_url_sidecar(&path).as_deref(),
        Some("https://example.com/work/1")
    );

    for bad in [
        "file:///etc/passwd",
        "javascript:alert(1)",
        "data:image/png;base64,AA==",
        "",
    ] {
        let staged =
            super::stage_dropped_image_with_source(dir.path(), "no-sidecar.png", &png(), Some(bad))
                .unwrap();
        assert_eq!(super::dropped_image::read_source_url_sidecar(&staged), None);
        assert!(!super::dropped_image::source_url_sidecar_path(&staged).exists());
    }
}

#[test]
fn rejects_non_http_schemes_and_private_or_loopback_addresses() {
    let dir = tempfile::tempdir().unwrap();
    for url in [
        "file:///etc/passwd",
        "data:image/png;base64,AAAA",
        "javascript:alert(1)",
        "ftp://example.com/a.png",
        "http://127.0.0.1/a.png",
        "http://localhost/a.png",
        "http://[::1]/a.png",
        "http://[::ffff:127.0.0.1]/a.png",
        "http://10.0.0.1/a.png",
        "http://169.254.169.254/latest/meta-data/",
        "http://172.16.0.1/a.png",
        "http://192.168.1.1/a.png",
        "http://100.64.0.1/a.png",
        "http://[fc00::1]/a.png",
        "http://[fe80::1]/a.png",
    ] {
        let error = super::stage_dropped_url(dir.path(), url, None).unwrap_err();
        let kind = crate::error_projection::ErrorKind::from(error);
        assert!(
            matches!(
                kind,
                crate::error_projection::ErrorKind::DownloadFailed { .. }
            ),
            "expected DownloadFailed for {url}, got {kind:?}"
        );
    }
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn blocks_redirects_to_private_ips_and_non_http_schemes() {
    let dir = tempfile::tempdir().unwrap();
    for location in [
        "http://169.254.169.254/secret.png",
        "http://10.0.0.1/secret.png",
        "file:///etc/passwd",
    ] {
        let base = spawn_http_once(
            format!("HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\n\r\n")
                .into_bytes(),
        );
        let error = super::dropped_image::stage_dropped_url_with(
            dir.path(),
            &format!("{base}/start.png"),
            None,
            1024 * 1024,
            |ip| ip == std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST),
        )
        .unwrap_err();
        assert!(
            matches!(error, super::DroppedImageError::InvalidUrl(_)),
            "expected InvalidUrl for redirect to {location}, got {error:?}"
        );
    }
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn rejects_oversized_and_non_image_url_responses() {
    let dir = tempfile::tempdir().unwrap();
    // Oversized via Content-Length / body cap
    let body = vec![0u8; 2048];
    let mut oversized = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\n\r\n",
        body.len()
    )
    .into_bytes();
    oversized.extend_from_slice(&body);
    let base = spawn_http_once(oversized);
    let error = super::dropped_image::stage_dropped_url_with(
        dir.path(),
        &format!("{base}/huge.png"),
        None,
        1024,
        |_| true,
    )
    .unwrap_err();
    assert!(matches!(error, super::DroppedImageError::TooLarge));

    // Non-image HTML page
    let html = b"<html><body>not an image</body></html>";
    let mut html_resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\n\r\n",
        html.len()
    )
    .into_bytes();
    html_resp.extend_from_slice(html);
    let base = spawn_http_once(html_resp);
    let error = super::dropped_image::stage_dropped_url_with(
        dir.path(),
        &format!("{base}/page.html"),
        None,
        1024 * 1024,
        |_| true,
    )
    .unwrap_err();
    assert_eq!(
        crate::error_projection::ErrorKind::from(error),
        crate::error_projection::ErrorKind::DroppedImageUnsupported
    );

    // HTTP 404
    let base = spawn_http_once(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".to_vec());
    let error = super::dropped_image::stage_dropped_url_with(
        dir.path(),
        &format!("{base}/missing.png"),
        None,
        1024 * 1024,
        |_| true,
    )
    .unwrap_err();
    assert_eq!(
        crate::error_projection::ErrorKind::from(error),
        crate::error_projection::ErrorKind::DownloadRefused { status: 404 }
    );
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

#[test]
fn stages_downloaded_url_cleans_stale_sidecar_and_persists_image_source_url() {
    let dir = tempfile::tempdir().unwrap();
    let staging = dir.path().join("staging");
    let bytes = png();
    let mut resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\n\r\n",
        bytes.len()
    )
    .into_bytes();
    resp.extend_from_slice(&bytes);
    let base = spawn_http_once(resp);
    let staged = super::dropped_image::stage_dropped_url_with(
        &staging,
        &format!("{base}/gallery/sample.jpg?size=orig"),
        Some("https://gallery.example/post/77"),
        1024 * 1024,
        |_| true,
    )
    .unwrap();
    assert_eq!(staged.file_name().unwrap(), "sample.png");
    let sidecar = super::dropped_image::source_url_sidecar_path(&staged);
    assert_eq!(
        std::fs::read_to_string(&sidecar).unwrap(),
        "https://gallery.example/post/77"
    );

    // Import into a real library and verify image_source.url -> ImageDetail.source_links.
    let lib_root = dir.path().join("library");
    let library = super::Library::create(&lib_root, "dropped").unwrap();
    let report = library
        .import(super::ImportSource {
            paths: vec![staged.clone()],
        })
        .wait();
    assert_eq!(report.items.len(), 1);
    let image_id = report
        .items
        .into_iter()
        .find_map(|item| item.outcome.image_id().map(str::to_owned))
        .unwrap();
    let detail = library.image(&image_id).unwrap();
    assert_eq!(
        detail.source_links,
        vec!["https://gallery.example/post/77".to_owned()]
    );

    // Verify forget_staged_clipboard_images removes stale sidecars along with staged images.
    let stale = std::time::SystemTime::now() - std::time::Duration::from_secs(25 * 60 * 60);
    std::fs::File::options()
        .write(true)
        .open(&staged)
        .unwrap()
        .set_modified(stale)
        .unwrap();
    std::fs::File::options()
        .write(true)
        .open(&sidecar)
        .unwrap()
        .set_modified(stale)
        .unwrap();
    super::forget_staged_clipboard_images(&staging);
    assert!(!staged.exists());
    assert!(!sidecar.exists());
}
