use image::{GrayImage, Luma, codecs::jpeg::JpegEncoder, imageops::*};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u32 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.0 >> 32) as u32
    }
    fn below(&mut self, n: u32) -> u32 {
        self.next() % n
    }
}

// Outlined ellipses, panels and diagonals on a shared gradient. Every eighth
// scene deliberately leaves large empty areas. Never draw a seed or watermark.
fn scene(id: usize) -> GrayImage {
    let (w, h) = (480, 384);
    let mut rng = Rng(id as u64 + 1234);
    let mut im = GrayImage::from_fn(w, h, |x, y| Luma([(100 + x / 12 + y / 6) as u8]));
    for _ in 0..if id.is_multiple_of(8) { 12 } else { 105 } {
        let (x, y) = (rng.below(w), rng.below(h));
        let (a, b) = (6 + rng.below(64), 5 + rng.below(49));
        let fill = (35 + rng.below(215)) as u8;
        let shape = rng.below(3);
        for j in y.saturating_sub(b)..(y + b + 1).min(h) {
            for i in x.saturating_sub(a)..(x + a + 1).min(w) {
                let dx = i.abs_diff(x) as f32 / a as f32;
                let dy = j.abs_diff(y) as f32 / b as f32;
                let d = match shape {
                    0 => dx * dx + dy * dy,
                    1 => dx + dy,
                    _ => dx.max(dy),
                };
                if d <= 1.0 {
                    im.put_pixel(i, j, Luma([if d > 0.89 { 18 } else { fill }]))
                }
            }
        }
    }
    im
}

fn jpeg(im: &GrayImage, q: u8) -> GrayImage {
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, q)
        .encode_image(im)
        .unwrap();
    image::load_from_memory(&bytes).unwrap().into_luma8()
}
fn transform(im: &GrayImage, id: usize, case: &str) -> GrayImage {
    let mut rng = Rng(90113 + id as u64);
    let crop = |rng: &mut Rng, area: f32| {
        let w = (im.width() as f32 * area.sqrt()).round() as u32;
        let h = (im.height() as f32 * area.sqrt()).round() as u32;
        crop_imm(
            im,
            rng.below(im.width() - w + 1),
            rng.below(im.height() - h + 1),
            w,
            h,
        )
        .to_image()
    };
    match case {
        "original" => im.clone(),
        "crop70" => crop(&mut rng, 0.70),
        "crop40" => crop(&mut rng, 0.40),
        "crop25" => crop(&mut rng, 0.25),
        "resize" => resize(im, 216, 173, FilterType::Triangle),
        "jpeg" => jpeg(&jpeg(im, 82), 35),
        "light" => brighten(im, 18),
        "mixed25" => jpeg(
            &brighten(
                &resize(&crop(&mut rng, 0.25), 168, 134, FilterType::Triangle),
                18,
            ),
            40,
        ),
        "chat" => {
            let mut canvas = GrayImage::from_pixel(360, 384, Luma([230]));
            replace(
                &mut canvas,
                &resize(im, 288, 230, FilterType::Triangle),
                36,
                60,
            );
            for y in [17, 32, 318, 336] {
                for x in 18..18 + rng.below(200) + 80 {
                    if rng.below(3) > 0 {
                        for j in 0..8 {
                            canvas.put_pixel(x, y + j, Luma([60]))
                        }
                    }
                }
            }
            jpeg(&canvas, 55)
        }
        "absent" => scene(id + 100000),
        _ => unreachable!(),
    }
}

use super::{similar_ref::*, source_match::*};

#[test]
fn recovers_parent_and_rejects_unrelated_queries() {
    let bank: Vec<_> = (0..8).map(|i| Fingerprint::extract(&scene(i))).collect();
    let index = Index::build(&bank).unwrap();
    let mut counts = [0; 7];
    for id in 0..bank.len() {
        for (i, case) in [
            "original", "crop70", "crop40", "crop25", "resize", "jpeg", "chat",
        ]
        .into_iter()
        .enumerate()
        {
            let hits = index.search(&transform(&scene(id), id, case));
            assert!(
                hits.iter().all(|h| h.row == id && h.inliers >= 8),
                "{case} {id} {hits:?}"
            );
            counts[i] += usize::from(!hits.is_empty());
        }
    }
    eprintln!("original, 70%, 40%, 25%, resize, jpeg, chat out of 8: {counts:?}");
    // A sparse crop may legitimately have insufficient evidence.
    for (actual, min) in counts.into_iter().zip([8, 8, 7, 6, 8, 8, 6]) {
        assert!(actual >= min, "{counts:?}");
    }
    for id in 0..10 {
        assert!(index.search(&scene(100000 + id)).is_empty());
    }
    for im in [GrayImage::new(1, 1), GrayImage::new(200, 200)] {
        assert!(index.search(&im).is_empty());
    }
}

#[test]
fn cache_round_trip_and_corruption() {
    let im = scene(2);
    let key = [7; 32];
    let mut bytes = Fingerprint::extract(&im).encode(&key);
    assert!(bytes.len() <= 3202 + 32);
    assert_eq!(
        Fingerprint::decode(&key, &bytes).unwrap().encode(&key),
        bytes
    );
    assert!(Fingerprint::decode(&key, &bytes[..bytes.len() - 1]).is_none());
    assert!(Fingerprint::decode(&[0; 32], &bytes).is_none());
    bytes[10] ^= 1;
    assert!(Fingerprint::decode(&key, &bytes).is_none());
    let mut grid = Spatial::extract(&im).unwrap().encode(&key);
    assert_eq!(grid.len(), 80 + 32);
    assert_eq!(Spatial::decode(&key, &grid).unwrap().encode(&key), grid);
    assert!(Spatial::decode(&[0; 32], &grid).is_none());
    grid[0] ^= 1;
    assert!(Spatial::decode(&key, &grid).is_none());
    assert!(Spatial::extract(&GrayImage::new(7, 8)).is_none());
}

fn reference(gray: u8, rgb: [u8; 3], tags: u64) -> Reference {
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::RgbImage::from_pixel(64, 64, image::Rgb(rgb))
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let card = crate::library::extract_palette(bytes.get_ref()).unwrap();
    let grid = Spatial::extract(&GrayImage::from_fn(64, 64, |x, _| {
        Luma([if x < 32 { gray } else { 255 - gray }])
    }))
    .unwrap();
    Reference::new(grid, &card, tags).unwrap()
}

#[test]
fn visual_signals_and_missing_tags() {
    let a = reference(20, [200, 30, 10], 1);
    let near = reference(22, [198, 30, 10], 0);
    let other_tags = reference(20, [200, 30, 10], 2);
    assert!((score(&a, &other_tags) - 0.70).abs() < 1e-5);
    let far = reference(230, [0, 80, 220], 2);
    assert!(score(&a, &near) > 0.95);
    assert!(score(&a, &far) < 0.2);
    assert_eq!(scan(&[a, far, near], 0)[0].row, 2);
    assert!(scan(&[], 0).is_empty());
}

#[test]
fn stable_top_fifty_across_200k_rows() {
    let mut rows = vec![reference(10, [20, 30, 40], 1); 200000];
    rows[199999] = reference(230, [210, 180, 60], 2);
    rows[3] = rows[199999].clone();
    let hits = scan(&rows, 3);
    assert_eq!(hits, scan(&rows, 3));
    assert_eq!(
        hits.iter().map(|h| h.row).collect::<Vec<_>>(),
        std::iter::once(199999)
            .chain((0..50).filter(|&i| i != 3))
            .collect::<Vec<_>>()
    );
}

#[test]
fn rejects_invalid_and_transparent_input() {
    assert!(super::sample(b"broken").is_none());
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::RgbaImage::new(64, 64)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    assert!(super::sample(bytes.get_ref()).is_none());
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, 90)
        .encode_image(&scene(2))
        .unwrap();
    assert!(super::sample(&jpeg[..20]).is_none());
    let decoded = super::sample(&jpeg).unwrap();
    let bank = [Fingerprint::extract(&decoded)];
    assert_eq!(Index::build(&bank).unwrap().search(&scene(2))[0].row, 0);
}

use super::{Cache, Cancel, Key};
use sha2::{Digest, Sha256};

fn key(id: usize, data: &[u8]) -> Key {
    Key {
        image_id: id.to_string(),
        sha: Sha256::digest(data).into(),
    }
}

fn png(id: u8) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    GrayImage::from_fn(64, 64, |x, y| Luma([(x * y + x + id as u32) as u8]))
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    out.into_inner()
}

#[test]
fn incremental_index() {
    let dir = tempfile::tempdir().unwrap();
    let mut cache = Cache::open(dir.path()).unwrap();
    let a = png(1);
    let keys = [key(1, &a), key(2, &a), key(3, b"bad")];
    let token = Cancel::default();
    let calls = std::sync::atomic::AtomicUsize::default();
    let p = cache
        .index(
            &keys,
            2,
            &token,
            |k| {
                if k.image_id == "3" {
                    return Some(b"bad".to_vec());
                }
                calls.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                Some(a.clone())
            },
            |_| {},
        )
        .unwrap();
    assert_eq!((p.total, p.ready, p.pending, p.failed), (3, 2, 0, 1));
    assert_eq!(calls.into_inner(), 1);
    let b = png(2);
    let changed = [key(1, &b)];
    assert_eq!(
        cache
            .index(&changed, 1, &token, |_| Some(b.clone()), |_| {})
            .unwrap()
            .ready,
        1
    );
    assert_eq!(cache.read(&keys).unwrap().len(), 1);
    cache.prune(&changed).unwrap();
    assert!(cache.read(&keys).unwrap().is_empty());
    assert_eq!(cache.read(&changed).unwrap().len(), 1);
}

#[test]
fn cancellation_discards_batch() {
    let dir = tempfile::tempdir().unwrap();
    let mut cache = Cache::open(dir.path()).unwrap();
    let token = Cancel::default();
    let keys = [key(0, &png(0)), key(1, &png(1))];
    let p = cache
        .index(
            &keys,
            1,
            &token,
            |k| {
                if k.image_id == "1" {
                    token.cancel();
                }
                Some(png(k.image_id.parse().unwrap()))
            },
            |_| {},
        )
        .unwrap();
    assert_eq!(p.pending, 2);
    assert!(cache.read(&keys).unwrap().is_empty());
}

#[test]
fn rebuilds_damaged_and_old_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("visual-search.sqlite");
    std::fs::write(&path, b"broken database").unwrap();
    let keys = [key(0, &png(0))];
    let mut cache = Cache::open(dir.path()).unwrap();
    assert_eq!(
        cache
            .index(&keys, 1, &Cancel::default(), |_| Some(png(0)), |_| {})
            .unwrap()
            .ready,
        1
    );
    drop(cache);
    rusqlite::Connection::open(path)
        .unwrap()
        .execute("UPDATE versions SET source_algo_version=0", [])
        .unwrap();
    assert!(
        Cache::open(dir.path())
            .unwrap()
            .read(&keys)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn throughput_200() {
    use std::time::Instant;
    let dir = tempfile::tempdir().unwrap();
    let images: Vec<_> = (0..200).map(png).collect();
    let keys: Vec<_> = images
        .iter()
        .enumerate()
        .map(|(i, data)| key(i, data))
        .collect();
    let token = Cancel::default();
    let start = Instant::now();
    let mut cache = Cache::open(dir.path()).unwrap();
    let p = cache
        .index(
            &keys,
            4,
            &token,
            |k| Some(images[k.image_id.parse::<usize>().unwrap()].clone()),
            |_| {},
        )
        .unwrap();
    assert_eq!(p.ready, 200);
    drop(cache);
    let cold = start.elapsed();
    let start = Instant::now();
    let mut cache = Cache::open(dir.path()).unwrap();
    let rows = cache.read(&keys).unwrap();
    assert_eq!(rows.len(), 200);
    let read = start.elapsed();
    let start = Instant::now();
    cache.upsert(&rows).unwrap();
    let write = start.elapsed();
    let start = Instant::now();
    assert_eq!(
        cache
            .index(&keys, 4, &token, |_| panic!(), |_| {})
            .unwrap()
            .ready,
        200
    );
    eprintln!(
        "200 PNG cold={cold:?} reopen+read={read:?} rewrite={write:?} skip={:?}",
        start.elapsed()
    );
}

#[test]
fn corrupt_record_and_changed_file_are_misses() {
    let dir = tempfile::tempdir().unwrap();
    let keys = [key(0, &png(0))];
    let mut cache = Cache::open(dir.path()).unwrap();
    let token = Cancel::default();
    cache
        .index(&keys, 1, &token, |_| Some(png(0)), |_| {})
        .unwrap();
    drop(cache);
    let db = rusqlite::Connection::open(dir.path().join("visual-search.sqlite")).unwrap();
    db.execute("UPDATE features SET similar=x'00'", []).unwrap();
    drop(db);
    let mut cache = Cache::open(dir.path()).unwrap();
    assert!(cache.read(&keys).unwrap().is_empty());
    assert_eq!(
        cache
            .index(&keys, 1, &token, |_| Some(png(1)), |_| {})
            .unwrap()
            .failed,
        1
    );
    assert_eq!(
        cache
            .index(&keys, 1, &token, |_| None, |_| {})
            .unwrap()
            .failed,
        1
    );
    assert_eq!(
        cache
            .index(&keys, 1, &token, |_| Some(png(0)), |_| {})
            .unwrap()
            .ready,
        1
    );
}

#[test]
fn repeated_inputs_count_as_ready_on_cold_and_warm_index() {
    let dir = tempfile::tempdir().unwrap();
    let mut cache = Cache::open(dir.path()).unwrap();
    let bytes = png(1);
    let keys = vec![key(1, &bytes); 257];
    let token = Cancel::default();
    for _ in 0..2 {
        let p = cache
            .index(&keys, 2, &token, |_| Some(bytes.clone()), |_| {})
            .unwrap();
        assert_eq!((p.ready, p.failed, p.pending), (keys.len(), 0, 0));
    }
}

#[test]
fn changed_digest_does_not_mask_a_matching_cache_key() {
    let dir = tempfile::tempdir().unwrap();
    let mut cache = Cache::open(dir.path()).unwrap();
    let bytes = png(1);
    let keys = [key(1, &bytes), key(1, b"other")];
    cache
        .index(
            &keys[..1],
            1,
            &Cancel::default(),
            |_| Some(bytes.clone()),
            |_| {},
        )
        .unwrap();
    let rows = cache.read(&keys).unwrap();
    assert!(rows.contains_key(&keys[0]));
    assert!(!rows.contains_key(&keys[1]));
}

#[test]
fn concurrent_recovery_keeps_all_writers_on_one_database() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("visual-search.sqlite"), b"broken database").unwrap();
    let barrier = std::sync::Barrier::new(8);
    let bytes = png(2);
    let keys: Vec<_> = (0..8).map(|i| key(i, &bytes)).collect();
    std::thread::scope(|scope| {
        for k in &keys {
            scope.spawn(|| {
                barrier.wait();
                let mut cache = Cache::open(dir.path()).unwrap();
                cache
                    .index(
                        std::slice::from_ref(k),
                        1,
                        &Cancel::default(),
                        |_| Some(bytes.clone()),
                        |_| {},
                    )
                    .unwrap();
            });
        }
    });
    let cache = Cache::open(dir.path()).unwrap();
    assert_eq!(cache.read(&keys).unwrap().len(), keys.len());
}

#[test]
fn narrow_query_samples_stay_bounded_and_have_no_matches() {
    let bank = [Fingerprint::extract(&scene(1))];
    let index = Index::build(&bank).unwrap();
    for (width, height) in [(1, 65535), (65535, 1)] {
        let mut bytes = std::io::Cursor::new(Vec::new());
        GrayImage::new(width, height)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let sample = super::sample(bytes.get_ref()).unwrap();
        assert_eq!(sample.width().max(sample.height()), 480);
        assert_eq!(sample.width().min(sample.height()), 1);
        assert!(Spatial::extract(&sample).is_none());
        assert!(index.search(&sample).is_empty());
    }
}
