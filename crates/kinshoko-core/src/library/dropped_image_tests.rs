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

#[test]
fn escapes_windows_device_names_before_spaced_inner_extensions() {
    let dir = tempfile::tempdir().unwrap();
    let path = stage_dropped_image(dir.path(), "CoM1 .photo.JPG", &png()).unwrap();
    assert_eq!(path.file_name().unwrap(), "_CoM1 .photo.png");
}
