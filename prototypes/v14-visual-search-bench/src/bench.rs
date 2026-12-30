use super::*;
use std::hint::black_box;
use std::time::Instant;

fn timed<T>(times: &mut Vec<f64>, f: impl FnOnce() -> T) -> T {
    let t = Instant::now();
    let v = black_box(f());
    times.push(t.elapsed().as_secs_f64() * 1000.0);
    v
}
fn report(name: &str, mut times: Vec<f64>) {
    times.sort_by(f64::total_cmp);
    let n = times.len();
    println!(
        "{name} n={n} ms mean={:.3} p50={:.3} p95={:.3}",
        times.iter().sum::<f64>() / n as f64,
        times[n.div_ceil(2) - 1],
        times[(95 * n).div_ceil(100) - 1]
    );
}

pub fn run() {
    if std::env::args().nth(1).as_deref() == Some("--screens") {
        return screens();
    }
    if std::env::args().nth(1).as_deref() == Some("--scale") {
        return scale();
    }
    let mut times = Vec::new();
    let mut btimes = Vec::new();
    let mut refs = Vec::new();
    let bank: Vec<_> = (0..512)
        .map(|i| {
            let im = scene(i);
            let row = timed(&mut times, || extract(&im));
            timed(&mut btimes, || spatial(&im));
            refs.push(reference(&im, i));
            row
        })
        .collect();
    report("extract", times);
    report("spatial", btimes);
    evaluate(&bank, 100);
    let rows: Vec<_> = (0..200000)
        .map(|i| {
            let mut row = refs[i % 512].clone();
            row.colors = refs[(i / 512 + i * 97) % 512].colors;
            row.tags = refs[(i / 513 + i * 31) % 512].tags;
            row
        })
        .collect();
    println!("reference row bytes={}", size_of::<Reference>());
    let mut scans = Vec::new();
    for i in 0..105 {
        timed(&mut scans, || scan(&rows, i * 1537));
    }
    report("scan200k", scans.split_off(5));
}

fn evaluate(bank: &[Vec<Point>], n: usize) {
    let start = Instant::now();
    let index = Index::build(bank);
    let bytes = bank
        .iter()
        .map(|v| v.len() * size_of::<Point>() + 2)
        .sum::<usize>();
    println!(
        "bank={} bytes={} index={} build_s={:.3}",
        bank.len(),
        bytes,
        index.bytes(),
        start.elapsed().as_secs_f64()
    );
    let mut all = vec![];
    for case in CASES {
        let (mut top1, mut top5, mut any, mut coarse) = (0, 0, 0, 0);
        let mut times = Vec::new();
        let retry = !std::env::args().any(|arg| arg == "--single");
        let mut retries = 0;
        for i in 0..n {
            let id = if bank.len() >= BASE {
                1024 + (i * 137 + 19) % 1024
            } else {
                (i * 137 + 19) % bank.len()
            };
            let im = transform(&scene(id), id, case);
            let Search {
                shortlist,
                hits,
                retried,
            } = timed(&mut times, || index.search(bank, &im, retry));
            retries += usize::from(retried);
            if case == "absent" {
                any += (!hits.is_empty()) as usize;
                continue;
            }
            coarse += shortlist.contains(&id) as usize;
            top1 += hits.first().is_some_and(|h| h.1 == id) as usize;
            top5 += hits.iter().any(|h| h.1 == id) as usize;
            any += (!hits.is_empty()) as usize;
        }
        all.extend(&times);
        report(
            &format!(
                "{case} coarse={coarse} top1={top1} top5={top5} returned={any} retries={retries}"
            ),
            times,
        );
    }
    report("A mixed", all);
}

// Rows up to BASE are independent scenes. Beyond BASE we sample *points*
// from separate distractor scenes, preserving descriptor skew and row sizes.
// No points from the query parents or absent queries enter the expansion.
const BASE: usize = 2048;
fn scale() {
    let mut bank = Vec::with_capacity(200000);
    std::thread::scope(|scope| {
        let jobs: Vec<_> = (0..4)
            .map(|k| {
                scope.spawn(move || {
                    (k * BASE / 4..(k + 1) * BASE / 4)
                        .map(|id| extract(&scene(id)))
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        for j in jobs {
            bank.extend(j.join().unwrap());
        }
    });
    let pool: Vec<_> = bank[..1024].iter().flatten().copied().collect();
    let mut rng = Rng(346522);
    for n in [50000, 200000] {
        while bank.len() < n {
            let count = bank[rng.below(1024) as usize].len();
            bank.push(
                (0..count)
                    .map(|_| pool[rng.below(pool.len() as u32) as usize])
                    .collect(),
            );
        }
        evaluate(&bank, 100);
    }
}

// Near-duplicate stress set. Keep each screenshot's aspect ratio, and treat
// even a different state of the same dialog as a different parent.
fn screens() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/pr-assets");
    let mut paths = Vec::new();
    for dir in std::fs::read_dir(root).unwrap() {
        let dir = dir.unwrap().path();
        if !dir.is_dir() {
            continue;
        }
        for item in std::fs::read_dir(dir).unwrap() {
            let path = item.unwrap().path();
            if path.extension().is_some_and(|s| s == "jpg") {
                paths.push(path);
            }
        }
    }
    paths.sort();
    assert!(!paths.is_empty());
    let images: Vec<_> = paths
        .iter()
        .map(|p| {
            image::open(p)
                .unwrap()
                .resize(480, 480, image::imageops::FilterType::Triangle)
                .into_luma8()
        })
        .collect();
    let bank: Vec<_> = images.iter().map(extract).collect();
    let index = Index::build(&bank);
    for case in ["original", "crop70", "crop40", "crop25", "jpeg", "light"] {
        let (mut top1, mut top5, mut returned) = (0, 0, 0);
        for (id, im) in images.iter().enumerate() {
            let q = transform(im, id, case);
            let hits = index.search(&bank, &q, true).hits;
            top1 += hits.first().is_some_and(|h| h.1 == id) as usize;
            top5 += hits.iter().any(|h| h.1 == id) as usize;
            returned += (!hits.is_empty()) as usize;
        }
        println!(
            "screens {case} n={} top1={top1} top5={top5} returned={returned}",
            bank.len()
        );
    }
}
