use super::*;
use crate::desktop::{CaptureHistory, PreparedCapture};
use image::{ExtendedColorType, ImageDecoder, ImageEncoder, RgbaImage, codecs::png::PngEncoder};

fn png(width: u32, height: u32) -> Vec<u8> {
    png_with_icc(width, height, None)
}

fn png_with_icc(width: u32, height: u32, icc: Option<Vec<u8>>) -> Vec<u8> {
    let pixels = RgbaImage::from_fn(width, height, |x, y| {
        image::Rgba([(x % 251) as u8, (y % 241) as u8, 180, 255])
    });
    let mut bytes = Vec::new();
    let mut encoder = PngEncoder::new(&mut bytes);
    if let Some(icc) = icc {
        encoder.set_icc_profile(icc).unwrap();
    }
    encoder
        .write_image(&pixels, width, height, ExtendedColorType::Rgba8)
        .unwrap();
    bytes
}

fn prepared(width: u32, height: u32) -> PreparedCapture {
    PreparedCapture::from_png(png(width, height), width, height)
}

fn request(id: &str, tier: u32, width: u32) -> CaptureThumbRequest {
    CaptureThumbRequest {
        capture_id: id.to_owned(),
        tier,
        width,
    }
}

fn thumb_query(width: u32) -> String {
    format!("v={CAPTURE_THUMB_PIPELINE}&w={width}")
}

#[test]
fn parses_only_exact_pipeline_and_width_in_tier() {
    let parsed = parse_thumb_route("shot_1/thumb/256", Some(&thumb_query(217)))
        .unwrap()
        .unwrap();
    assert_eq!(parsed, request("shot_1", 256, 217));
    let tier_only = parse_thumb_route("shot_1/thumb/256", Some("v=v2"))
        .unwrap()
        .unwrap();
    assert_eq!(tier_only, request("shot_1", 256, 256));

    for (path, query) in [
        ("shot_1/thumb/256", None),
        ("shot_1/thumb/256", Some("w=217")),
        ("shot_1/thumb/256", Some("v=v2&w=")),
        ("shot_1/thumb/256", Some("v=wrong&w=217")),
        ("shot_1/thumb/256", Some("v=v2&w=300")),
        ("shot_1/thumb/300", Some("v=v2&w=300")),
        ("shot_1/thumb/0256", Some("v=v2&w=217")),
        ("../thumb/256", Some("v=v2&w=217")),
        ("shot_1/thumb/256/extra", Some("v=v2&w=217")),
        ("shot_1/thumb/256", Some("v=v2&w=0")),
        ("shot_1/thumb/256", Some("v=v2&w=2049")),
        ("shot_1/thumb/256", Some("v=v2&w=217&w=217")),
    ] {
        let result = parse_thumb_route(path, query).expect("thumb-looking route");
        assert!(
            matches!(result, Err(CaptureThumbError::BadRequest)),
            "{path} {query:?}"
        );
    }
    assert!(parse_thumb_route("shot_1", Some("v=v2&w=217")).is_none());
    assert!(parse_thumb_route("group/g/m", None).is_none());
}

#[test]
fn derives_exact_width_without_upscaling_and_serves_the_cache() {
    let dir = tempfile::tempdir().unwrap();
    let captures = dir.path().join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let entry = history.add_prepared(prepared(640, 400)).unwrap();
    let lease = history.lease(&entry.id).unwrap();
    let cache = CaptureThumbCache::new(captures.clone());

    let thumb = cache.serve(&lease, &request(&entry.id, 256, 217)).unwrap();
    assert_eq!((thumb.width, thumb.height), (217, 136));
    assert_eq!(thumb.mime, "image/webp");
    let derivative = captures
        .join("thumbs")
        .join(&entry.id)
        .join(CAPTURE_THUMB_PIPELINE)
        .join("sdr")
        .join("256-217.webp");
    assert_eq!(std::fs::read(&derivative).unwrap(), thumb.bytes);

    let hit = cache.serve(&lease, &request(&entry.id, 256, 217)).unwrap();
    assert_eq!(hit, thumb);

    let small = history.add_prepared(prepared(100, 50)).unwrap();
    let small_lease = history.lease(&small.id).unwrap();
    let thumb = cache
        .serve(&small_lease, &request(&small.id, 256, 217))
        .unwrap();
    assert_eq!((thumb.width, thumb.height), (100, 50));
}

#[test]
fn a_matrix_icc_survives_in_the_lossless_derivative() {
    let dir = tempfile::tempdir().unwrap();
    let captures = dir.path().join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let icc = crate::fidelity::profiles::encode(&crate::fidelity::profiles::display_p3()).unwrap();
    let entry = history
        .add_prepared(PreparedCapture::from_png(
            png_with_icc(640, 400, Some(icc.clone())),
            640,
            400,
        ))
        .unwrap();
    let lease = history.lease(&entry.id).unwrap();
    let cache = CaptureThumbCache::new(captures);

    let thumb = cache.serve(&lease, &request(&entry.id, 256, 217)).unwrap();
    assert_eq!((thumb.width, thumb.height), (217, 136));
    let mut decoder =
        image::codecs::webp::WebPDecoder::new(std::io::Cursor::new(&thumb.bytes)).unwrap();
    assert_eq!(decoder.icc_profile().unwrap(), Some(icc));
}

#[test]
fn a_cache_hit_is_not_served_once_the_original_is_unreadable() {
    let dir = tempfile::tempdir().unwrap();
    let captures = dir.path().join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let entry = history.add_prepared(prepared(640, 400)).unwrap();
    let lease = history.lease(&entry.id).unwrap();
    let cache = CaptureThumbCache::new(captures);
    cache.serve(&lease, &request(&entry.id, 256, 217)).unwrap();
    std::fs::remove_file(lease.path()).unwrap();
    assert!(matches!(
        cache.serve(&lease, &request(&entry.id, 256, 217)),
        Err(CaptureThumbError::Io(_))
    ));
}

#[test]
fn newer_exact_width_prunes_the_old_width_of_the_same_tier() {
    let dir = tempfile::tempdir().unwrap();
    let captures = dir.path().join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let entry = history.add_prepared(prepared(640, 400)).unwrap();
    let lease = history.lease(&entry.id).unwrap();
    let cache = CaptureThumbCache::new(captures.clone());
    cache.serve(&lease, &request(&entry.id, 256, 256)).unwrap();
    cache.serve(&lease, &request(&entry.id, 256, 217)).unwrap();
    cache.serve(&lease, &request(&entry.id, 256, 218)).unwrap();
    let sdr = captures
        .join("thumbs")
        .join(&entry.id)
        .join(CAPTURE_THUMB_PIPELINE)
        .join("sdr");
    assert!(sdr.join("256-256.webp").exists(), "档位版留给过渡预览");
    assert!(!sdr.join("256-217.webp").exists());
    assert!(sdr.join("256-218.webp").exists());
}

#[test]
fn concurrent_misses_on_one_key_all_receive_the_derivative() {
    let dir = tempfile::tempdir().unwrap();
    let captures = dir.path().join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let entry = history.add_prepared(prepared(640, 400)).unwrap();
    let lease = history.lease(&entry.id).unwrap();
    let cache = std::sync::Arc::new(CaptureThumbCache::new(captures));
    let request = request(&entry.id, 256, 217);
    let mut threads = Vec::new();
    for _ in 0..6 {
        let cache = cache.clone();
        let lease = lease.clone();
        let request = request.clone();
        threads.push(std::thread::spawn(move || {
            cache.serve(&lease, &request).unwrap()
        }));
    }
    let thumbs: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
    assert!(thumbs.iter().all(|thumb| *thumb == thumbs[0]));
}

#[test]
fn deleting_a_capture_releases_original_and_derivatives_with_the_last_lease() {
    let dir = tempfile::tempdir().unwrap();
    let captures = dir.path().join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let entry = history.add_prepared(prepared(640, 400)).unwrap();
    let lease = history.lease(&entry.id).unwrap();
    let cache = CaptureThumbCache::new(captures.clone());
    cache.serve(&lease, &request(&entry.id, 256, 217)).unwrap();
    let original = lease.path().to_path_buf();
    let thumbs = captures.join("thumbs").join(&entry.id);
    assert!(original.exists());
    assert!(thumbs.exists());

    history.delete(&entry.id).unwrap();
    assert!(
        original.exists(),
        "lease keeps the original until the last write finishes"
    );
    assert!(thumbs.exists());
    drop(lease);
    assert!(!original.exists());
    assert!(!thumbs.exists());
}

#[test]
fn startup_sweeps_only_thumb_strays_and_outdated_pipelines() {
    let dir = tempfile::tempdir().unwrap();
    let captures = dir.path().join("captures");
    let valid = captures
        .join("thumbs/live")
        .join(CAPTURE_THUMB_PIPELINE)
        .join("sdr");
    std::fs::create_dir_all(&valid).unwrap();
    std::fs::write(valid.join("256-256.webp"), b"tier").unwrap();
    std::fs::write(valid.join("256-217.webp"), b"old exact").unwrap();
    std::fs::write(valid.join("256-218.webp"), b"new exact").unwrap();
    std::fs::write(valid.join("junk"), b"x").unwrap();
    std::fs::write(valid.join(".256-219.webp.999999999.0.tmp"), b"stale").unwrap();
    let active_temp = valid.join(".256-219.webp.1.0.tmp");
    std::fs::write(&active_temp, b"active").unwrap();
    let _active = ActiveTemp::new(active_temp.clone());
    let old = captures.join("thumbs/live/old-pipeline");
    std::fs::create_dir_all(&old).unwrap();
    std::fs::write(old.join("stale"), b"x").unwrap();
    let orphan = captures.join("thumbs/gone").join(CAPTURE_THUMB_PIPELINE);
    std::fs::create_dir_all(&orphan).unwrap();
    let stray = captures.join("thumbs/stray.txt");
    std::fs::write(&stray, b"x").unwrap();

    remove_thumb_strays(&captures, |id| id == "live");
    assert!(valid.join("256-256.webp").exists());
    assert_eq!(
        valid.join("256-217.webp").exists() as u8 + valid.join("256-218.webp").exists() as u8,
        1,
        "同一档位只留一个精确宽；启动清扫不依赖这里造文件的时序分辨率"
    );
    assert!(!valid.join("junk").exists());
    assert!(!valid.join(".256-219.webp.999999999.0.tmp").exists());
    assert!(
        active_temp.exists(),
        "启动清扫不能删掉本次运行还在写的临时文件"
    );
    assert!(!old.exists());
    assert!(!captures.join("thumbs/gone").exists());
    assert!(!stray.exists());
}

#[test]
fn pruning_leaves_temporary_files_for_startup_cleanup() {
    let dir = tempfile::tempdir().unwrap();
    let sdr = dir.path().join("sdr");
    std::fs::create_dir_all(&sdr).unwrap();
    std::fs::write(sdr.join("256-217.webp"), b"current").unwrap();
    std::fs::write(sdr.join("256-218.webp"), b"new exact").unwrap();
    std::fs::write(sdr.join(".256-219.webp.1.0.tmp"), b"active temp").unwrap();

    prune_exact_widths(&sdr, 256, "256-218.webp");
    assert!(!sdr.join("256-217.webp").exists());
    assert!(sdr.join("256-218.webp").exists());
    assert!(
        sdr.join(".256-219.webp.1.0.tmp").exists(),
        "另一个派生请求的临时文件不能被这次清扫删掉"
    );
}
