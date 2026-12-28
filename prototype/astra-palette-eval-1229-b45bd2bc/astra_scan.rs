use kinshoko_core::library::{ColorQuery, ColorTolerance::*, CompactPaletteRow, ImagePalette};
use std::{collections::BTreeSet, hint::black_box, time::Instant};

const N: usize = 200_000;
const RED: [u8; 3] = [220, 40, 60];
const BLUE: [u8; 3] = [32, 70, 200];
const SEED: u64 = 0xb45bd2bc;
fn fixture() -> Vec<ImagePalette> {
    let mut seed = SEED;
    let mut byte = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed as u8
    };
    let mut hist = [0usize; 7];
    let mut skipped = 0;
    let cards = (0..N)
        .map(|i| {
            let mut pixels = [0u8; 24];
            for (k, p) in pixels.chunks_exact_mut(4).enumerate() {
                let mut rgb = [byte(), byte(), byte()];
                if k == 0 && i % 5 == 0 {
                    rgb = RED
                }
                if k == 1 && i % 10 == 0 {
                    rgb = BLUE
                }
                p[..3].copy_from_slice(&rgb);
                p[3] = if i % 101 == 0 { 0 } else { 255 };
            }
            let card = ImagePalette::astra_fixture(&pixels, i);
            let decoded = ImagePalette::decode(&card.encode()).unwrap();
            assert_eq!(card, decoded);
            hist[card.slots().count()] += 1;
            skipped += card.slots().filter(|s| !s.is_searchable()).count();
            decoded
        })
        .collect();
    eprintln!("seed={SEED:x} slots={hist:?} unsearchable={skipped}");
    cards
}
fn main() {
    let start = Instant::now();
    let cards = fixture();
    let t = Instant::now();
    let rows: Vec<_> = cards.iter().map(CompactPaletteRow::from).collect();
    let t2 = Instant::now();
    // Dense snapshot-local ordinal is the synthetic ID. Reverse wall with gaps and missing cards.
    let wall: Vec<_> = (0..N + 1000).rev().filter(|i| i % 3 != 0).collect();
    let mut visible = vec![false; N];
    for &i in &wall {
        if i < N {
            visible[i] = true
        }
    }
    eprintln!(
        "generate_us={} compact_us={} wall_us={} row_bytes={} wall={} missing={} distinct_encoded={}",
        (t - start).as_micros(),
        (t2 - t).as_micros(),
        t2.elapsed().as_micros(),
        size_of::<CompactPaletteRow>(),
        wall.len(),
        wall.iter().filter(|&&i| i >= N).count(),
        cards
            .iter()
            .map(ImagePalette::encode)
            .collect::<BTreeSet<_>>()
            .len()
    );
    println!(
        "query,phase,iteration,hits,visible,scan_ns,filter_ns,collect_ns,total_ns,stream_ns,chunk_ns"
    );
    for (name, colors, tol) in [
        ("red", vec![RED], Medium),
        ("pair", vec![RED, BLUE], Medium),
        ("gray", vec![[128; 3]], Tight),
        ("wide", vec![RED, BLUE], Broad),
    ] {
        let q = ColorQuery::new(&colors, tol).unwrap();
        let rt = Instant::now();
        let reference: Vec<_> = cards
            .iter()
            .enumerate()
            .filter_map(|(i, c)| Some((i, q.score(c)?.to_bits())))
            .collect();
        let expected: Vec<_> = wall
            .iter()
            .filter_map(|&i| Some((i, q.score(cards.get(i)?)?.to_bits())))
            .collect();
        eprintln!(
            "{name} reference_us={} hits={} visible={} result_bytes={}",
            rt.elapsed().as_micros(),
            reference.len(),
            expected.len(),
            expected.len() * size_of::<(usize, u32)>()
        );
        for run in 0..36 {
            let a = Instant::now();
            let hits: Vec<_> = q
                .scan(black_box(&rows))
                .map(|(i, s)| (i, s.to_bits()))
                .collect();
            let b = Instant::now();
            let mut scores = vec![0u32; N];
            for &(id, s) in &hits {
                if visible[id] {
                    scores[id] = s
                }
            }
            let c = Instant::now();
            let out: Vec<_> = wall
                .iter()
                .filter_map(|&id| Some((id, *scores.get(id).filter(|&&s| s != 0)?)))
                .collect();
            black_box(&out);
            let d = Instant::now();
            let stream = q
                .scan(black_box(&rows))
                .fold((0usize, 0u64), |(n, v), (id, s)| {
                    (n + 1, v.wrapping_add(id as u64 + s.to_bits() as u64))
                });
            black_box(stream);
            let e = Instant::now();
            let cancel = std::sync::atomic::AtomicBool::new(false);
            let mut chunked = vec![];
            for (k, block) in rows.chunks(1024).enumerate() {
                if cancel.load(std::sync::atomic::Ordering::Acquire) {
                    break;
                }
                chunked.extend(q.scan(block).map(|(i, s)| (i + k * 1024, s.to_bits())));
            }
            let f = Instant::now();
            assert_eq!(hits, reference);
            assert_eq!(out, expected);
            assert_eq!(chunked, reference);
            assert_eq!(stream.0, hits.len());
            println!(
                "{name},{},{run},{},{},{},{},{},{},{},{}",
                if run < 5 { "warm" } else { "sample" },
                hits.len(),
                out.len(),
                (b - a).as_nanos(),
                (c - b).as_nanos(),
                (d - c).as_nanos(),
                (d - a).as_nanos(),
                (e - d).as_nanos(),
                (f - e).as_nanos()
            );
        }
    }
    if std::env::args().nth(1).is_some() {
        string_case(&cards, &rows, &wall);
    }
    eprintln!("elapsed_ms={}", start.elapsed().as_millis());
    for l in std::fs::read_to_string("/proc/self/status")
        .unwrap()
        .lines()
        .filter(|l| l.starts_with("VmHWM") || l.starts_with("VmRSS"))
    {
        eprintln!("{l}")
    }
}

// Contrast snapshot-local offsets with 64-character keys and owned output.
fn string_case(cards: &[ImagePalette], rows: &[CompactPaletteRow], wall: &[usize]) {
    use std::collections::HashMap;
    let ids: Vec<_> = (0..N + 1000).map(|i| format!("{i:064x}")).collect();
    let q = ColorQuery::new(&[RED], Medium).unwrap();
    let expected: Vec<_> = wall
        .iter()
        .filter_map(|&i| Some((ids[i].clone(), q.score(cards.get(i)?)?.to_bits())))
        .collect();
    let mut csv = String::from("phase,iteration,visible,map_ns,scan_join_ns,collect_ns,total_ns\n");
    for run in 0..36 {
        let a = Instant::now();
        let map: HashMap<&str, usize> = wall
            .iter()
            .enumerate()
            .map(|(position, &id)| (ids[id].as_str(), position))
            .collect();
        let b = Instant::now();
        let mut scores = vec![0u32; wall.len()];
        for (i, s) in q.scan(black_box(rows)) {
            if let Some(&pos) = map.get(ids[i].as_str()) {
                scores[pos] = s.to_bits()
            }
        }
        let c = Instant::now();
        let result: Vec<_> = scores
            .into_iter()
            .zip(wall)
            .filter(|(s, _)| *s != 0)
            .map(|(s, &id)| (ids[id].clone(), s))
            .collect();
        black_box(&result);
        let d = Instant::now();
        assert_eq!(result, expected);
        csv.push_str(&format!(
            "{},{run},{},{},{},{},{}\n",
            if run < 5 { "warm" } else { "sample" },
            result.len(),
            (b - a).as_nanos(),
            (c - b).as_nanos(),
            (d - c).as_nanos(),
            (d - a).as_nanos()
        ));
    }
    std::fs::write(std::env::args().nth(1).unwrap(), csv).unwrap();
}
