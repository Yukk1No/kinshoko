//! Offline visual retrieval measurements. Set RUST_TEST_NOCAPTURE=1 to see the counters.
//! With autotests disabled, register this as a standalone [[test]] in the lab
//! copy of kinshoko-core/Cargo.toml (name and file stem both swarm_visual_accuracy_lab).
use std::{
    io::Cursor,
    time::{Duration, Instant},
};

use image::{GrayImage, ImageFormat, Rgb, RgbImage, imageops};
use kinshoko_core::{
    library::extract_palette,
    visual_search::{
        Cache, Cancel, Key, sample,
        similar_ref::{Reference, Spatial, scan},
        source_match::{Fingerprint, Index},
    },
};
use sha2::{Digest, Sha256};

const GRID: u32 = 4;
const N: usize = (GRID * GRID) as usize;
const W: u32 = 320;
const H: u32 = 240;

// Layer outlined shapes over a two-tone background. No ID is drawn on the image.
fn scene(id: usize) -> RgbImage {
    let mut state = id as u64 + 901;
    let mut pick = |limit| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state as u32 % limit
    };
    let mut color = || Rgb(std::array::from_fn(|_| (60 + pick(176)) as u8));
    let (sky, ground) = (color(), color());
    let horizon = 50 + pick(140);
    let mut im = RgbImage::from_fn(W, H, |_, y| if y < horizon { sky } else { ground });
    for _ in 0..if id.is_multiple_of(8) { 16 } else { 85 } {
        let (x, y) = (pick(W), pick(H));
        let (w, h) = (8 + pick(35), 6 + pick(32));
        let shape = pick(3);
        let fill = Rgb(std::array::from_fn(|_| (30 + pick(220)) as u8));
        for j in y.saturating_sub(h)..(y + h + 1).min(H) {
            for i in x.saturating_sub(w)..(x + w + 1).min(W) {
                let dx = i.abs_diff(x) * 100 / w;
                let dy = j.abs_diff(y) * 100 / h;
                let radius = match shape {
                    0 => dx.max(dy),
                    1 => dx + dy,
                    _ => (dx * dx + dy * dy).isqrt(),
                };
                if radius <= 100 {
                    im.put_pixel(i, j, if radius > 87 { Rgb([14; 3]) } else { fill });
                }
            }
        }
    }
    im
}

fn png(im: &RgbImage) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    im.write_to(&mut bytes, ImageFormat::Png).unwrap();
    bytes.into_inner()
}

fn luma(im: &RgbImage) -> GrayImage {
    sample(&png(im)).unwrap()
}

fn border(im: &RgbImage) -> RgbImage {
    let mut screen = RgbImage::from_pixel(im.width() + 24, im.height() + 56, Rgb([32; 3]));
    imageops::replace(&mut screen, im, 12, 40);
    screen
}

fn framed(im: &RgbImage) -> RgbImage {
    let mut screen = border(im);
    // The same high-contrast toolbar is present on every screenshot.
    for (i, width) in [12, 17, 8, 21, 11, 14, 18, 9, 16, 13]
        .into_iter()
        .enumerate()
    {
        let x = 14 + i as u32 * 32;
        if x + width > screen.width() {
            break;
        }
        for j in 8..22 + i as u32 % 5 {
            for k in x..x + width {
                if j < 12 || k < x + 4 || k + 4 >= x + width {
                    screen.put_pixel(k, j, Rgb([245; 3]));
                }
            }
        }
    }
    screen
}

#[test]
#[ignore = "FINDING: toolbar icons alone produce 20-22 inliers on unrelated screenshots"]
fn unrelated_art_with_the_same_toolbar_is_not_a_source() {
    let bank = [Fingerprint::extract(&luma(&framed(&scene(1))))];
    let index = Index::build(&bank).unwrap();
    let mut false_alarms = Vec::new();
    for id in 101..101 + N {
        let im = scene(id);
        assert!(index.search(&luma(&border(&im))).is_empty());
        if let Some(hit) = index.search(&luma(&framed(&im))).first() {
            false_alarms.push((id, hit.inliers));
        }
    }
    assert!(false_alarms.is_empty(), "{false_alarms:?}");
}

#[derive(Clone, Copy, Debug)]
enum Case {
    Original,
    Crop(u32),
    Scale(u32),
    Tint,
    Brighter,
    Frame,
    Watermark,
    Screenshot,
    Thumbnail(u32),
}

fn transform(im: &RgbImage, id: usize, case: Case) -> RgbImage {
    match case {
        Case::Original => im.clone(),
        Case::Crop(percent) => {
            // Retained area, with the same relative anchor across the three crops.
            let ratio = (percent as f64 / 100.0).sqrt();
            let w = (f64::from(W) * ratio).round() as u32;
            let h = (f64::from(H) * ratio).round() as u32;
            let x = (W - w) * (id as u32 % GRID) / (GRID - 1);
            let y = (H - h) * (id as u32 / GRID) / (GRID - 1);
            imageops::crop_imm(im, x, y, w, h).to_image()
        }
        // Scale is relative to the original canvas, also for the cropped thumbnail.
        Case::Scale(percent) => imageops::resize(
            im,
            W * percent / 100,
            H * percent / 100,
            imageops::FilterType::Triangle,
        ),
        Case::Tint => RgbImage::from_fn(W, H, |x, y| {
            let [r, g, b] = im.get_pixel(x, y).0;
            Rgb([r.saturating_add(14), g, b.saturating_sub(12)])
        }),
        Case::Brighter => imageops::brighten(im, 16),
        Case::Frame => framed(im),
        Case::Watermark => {
            let mut marked = im.clone();
            for (x, y, pixel) in marked.enumerate_pixels_mut() {
                if x >= im.width() * 5 / 8 && y >= im.height() * 49 / 60 && (x + y) % 18 < 7 {
                    pixel.0 = pixel.0.map(|v| v / 2 + 128);
                }
            }
            marked
        }
        Case::Screenshot => framed(&transform(im, id, Case::Watermark)),
        Case::Thumbnail(percent) => {
            let crop = transform(im, id, Case::Crop(30));
            let small = transform(&crop, id, Case::Scale(percent));
            transform(&small, id, Case::Screenshot)
        }
    }
}

#[test]
fn source_recall_and_absent_query_false_positives() {
    let images: Vec<_> = (0..2 * N).map(scene).collect();
    let bank: Vec<_> = images[..N]
        .iter()
        .map(|im| Fingerprint::extract(&luma(im)))
        .collect();
    let index = Index::build(&bank).unwrap();
    for case in [
        Case::Original,
        Case::Crop(30),
        Case::Crop(50),
        Case::Crop(70),
        Case::Scale(60),
        Case::Scale(125),
        Case::Tint,
        Case::Brighter,
        Case::Frame,
        Case::Watermark,
        Case::Screenshot,
        Case::Thumbnail(40),
        Case::Thumbnail(25),
    ] {
        let (mut correct, mut wrong, mut false_alarms) = (0, 0, 0);
        let mut present = Duration::ZERO;
        let mut absent = Duration::ZERO;
        let mut misses = Vec::new();
        for (id, im) in images.iter().enumerate() {
            let query = luma(&transform(im, id % N, case));
            let start = Instant::now();
            let hits = index.search(&query);
            if id >= N {
                absent += start.elapsed();
                false_alarms += usize::from(!hits.is_empty());
            } else {
                present += start.elapsed();
                match hits.first() {
                    Some(top) if top.row == id => correct += 1,
                    Some(_) => wrong += 1,
                    None => misses.push(id),
                }
            }
        }
        eprintln!(
            "{case:?}: top1={correct}/{N} wrong={wrong} misses={misses:?} \
             absent_hits={false_alarms}/{N} present={present:?} absent={absent:?}"
        );
        assert_eq!((wrong, false_alarms), (0, 0), "{case:?}");
        // Sparse transformed scenes may not contain enough distinct corners.
        assert!(
            misses.is_empty()
                || (!matches!(case, Case::Original)
                    && misses.iter().all(|id| id.is_multiple_of(8))),
            "{case:?} {misses:?}"
        );
    }
}

fn reference(im: &RgbImage) -> Reference {
    let bytes = png(im);
    let grid = Spatial::extract(&sample(&bytes).unwrap()).unwrap();
    Reference::new(grid, &extract_palette(&bytes).unwrap(), 0).unwrap()
}

#[test]
#[ignore = "FINDING: brightening scene 13 by 16 swaps references 60 and 18"]
fn brightness_preserves_the_preferred_reference() {
    let mut refs = [13, 60, 18].map(|id| reference(&scene(id)));
    let before = scan(&refs, 0);
    refs[0] = reference(&imageops::brighten(&scene(13), 16));
    let after = scan(&refs, 0);
    assert_eq!(before[0].row, after[0].row, "{before:?} -> {after:?}");
}

#[test]
fn similar_reference_order_under_replay_and_brightness_change() {
    // More candidates than the 50-row heap. Change only the query, keeping
    // the candidate set (including the exclusion of the query row) fixed.
    let mut refs: Vec<_> = (0..64).map(|id| reference(&scene(id))).collect();
    let mut stable_first = 0;
    let mut parent_first = 0;
    let mut retained = 0;
    let mut elapsed = Duration::ZERO;
    for id in 0..N {
        let bright = reference(&transform(&scene(id), id, Case::Brighter));
        let start = Instant::now();
        let baseline = scan(&refs, id);
        let replay = scan(&refs, id);
        let original = std::mem::replace(&mut refs[id], bright);
        let changed = scan(&refs, id);
        // Separate control: include the original among the candidates.
        let parent = refs.len();
        refs.push(original);
        let with_parent = scan(&refs, id);
        elapsed += start.elapsed();
        refs[id] = refs.pop().unwrap();
        parent_first += usize::from(with_parent[0].row == parent);

        assert_eq!(baseline, replay);
        for results in [&baseline, &changed] {
            assert_eq!(results.len(), 50);
            assert!(
                results
                    .iter()
                    .all(|m| m.row != id && (0.0..=1.0).contains(&m.score))
            );
            assert!(
                results.windows(2).all(|p| p[0].score > p[1].score
                    || (p[0].score == p[1].score && p[0].row < p[1].row))
            );
        }
        stable_first += usize::from(baseline[0].row == changed[0].row);
        retained += baseline[..5]
            .iter()
            .filter(|m| changed[..5].iter().any(|other| other.row == m.row))
            .count();
    }
    eprintln!(
        "similar: replay={N}/{N} stable_first={stable_first}/{N} top5_overlap={retained}/{} \
         parent_first={parent_first}/{N} scans={} elapsed={elapsed:?}",
        N * 5,
        4 * N
    );
    assert!(parent_first >= N - 2);
    assert!(retained >= 2 * N);
}

#[test]
fn warm_cache_reads_restore_both_descriptors() {
    let dir = tempfile::tempdir().unwrap();
    let mut cache = Cache::open(dir.path()).unwrap();
    let images: Vec<_> = (0..N).map(|id| png(&scene(id))).collect();
    let keys: Vec<_> = images
        .iter()
        .enumerate()
        .map(|(id, bytes)| Key {
            image_id: id.to_string(),
            sha: Sha256::digest(bytes).into(),
        })
        .collect();
    let progress = cache
        .index(
            &keys,
            2,
            &Cancel::default(),
            |key| Some(images[key.image_id.parse::<usize>().unwrap()].clone()),
            |_| {},
        )
        .unwrap();
    assert_eq!(progress.ready, N);
    drop(cache);
    let cache = Cache::open(dir.path()).unwrap();
    let warm = cache.read(&keys).unwrap();
    for (key, bytes) in keys.iter().zip(images) {
        let gray = sample(&bytes).unwrap();
        assert_eq!(
            warm[key].source.encode(&key.sha),
            Fingerprint::extract(&gray).encode(&key.sha)
        );
        assert_eq!(
            warm[key].similar.encode(&key.sha),
            Spatial::extract(&gray).unwrap().encode(&key.sha)
        );
    }

    let mut batches = [Duration::ZERO; 64];
    for duration in &mut batches {
        let start = Instant::now();
        let rows = cache.read(&keys).unwrap();
        *duration = start.elapsed();
        assert_eq!(rows.len(), N);
    }
    let elapsed: Duration = batches.iter().sum();
    batches.sort_unstable();
    let hits = batches.len() * N;
    let percentile = |p: usize| batches[(batches.len() * p).div_ceil(100) - 1];
    eprintln!(
        "cache: {hits} rows in {elapsed:?}, {:.0} rows/s, batch p50={:?} p95={:?}",
        hits as f64 / elapsed.as_secs_f64(),
        percentile(50),
        percentile(95)
    );
}
