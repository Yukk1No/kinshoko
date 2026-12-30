use crate::fidelity::{DEFAULT_DOWNSCALE, gate, profiles, render, render_sdr};
use std::time::Instant;

fn ms<T>(f: impl FnOnce() -> T) -> (T, f64) {
    let start = Instant::now();
    let value = f();
    (value, start.elapsed().as_secs_f64() * 1000.0)
}

fn contrast(name: &str, pairs: &[(ImagePalette, ImagePalette)]) {
    let mut exact = 0;
    let mut changed_accent = 0;
    let mut unpaired = 0;
    let mut deltas = Vec::new();
    let mut probes = vec![[0; 3], [128; 3], [255; 3], [43, 143, 214], [214, 38, 46]];
    for (a, b) in pairs {
        exact += usize::from(a.encode() == b.encode());
        changed_accent += usize::from(a.accent().is_some() != b.accent().is_some());
        for (left, right) in a.slots.iter().zip(b.slots.iter()) {
            match (left, right) {
                (Some(x), Some(y)) => {
                    let x = Oklab::from_rgb(x.rgb);
                    let y = Oklab::from_rgb(y.rgb);
                    deltas.push((x.l - y.l).hypot((x.a - y.a).hypot(x.b - y.b)));
                }
                (None, None) => (),
                _ => unpaired += 1,
            }
        }
        probes.extend(a.slots().filter(|s| s.is_searchable()).map(|s| s.rgb()));
    }
    deltas.sort_by(f32::total_cmp);
    probes.sort();
    probes.dedup();
    let rows = |side: bool| {
        pairs
            .iter()
            .map(|(a, b)| CompactPaletteRow::from(if side { b } else { a }))
            .collect::<Vec<_>>()
    };
    let (original, candidate) = (rows(false), rows(true));
    let mut counts = [0usize; 8];
    for tolerance in [
        ColorTolerance::Tight,
        ColorTolerance::Medium,
        ColorTolerance::Broad,
    ] {
        for (i, rgb) in probes.iter().enumerate() {
            let next = probes[(i + 1) % probes.len()];
            for query in [
                ColorQuery::grouped(&[*rgb], &[], tolerance).unwrap(),
                ColorQuery::grouped(&[*rgb, next], &[], tolerance).unwrap(),
                ColorQuery::grouped(&[], &[*rgb, next], tolerance).unwrap(),
            ] {
                let rank = |rows: &[CompactPaletteRow]| {
                    let mut hits = query.scan(rows).collect::<Vec<_>>();
                    hits.sort_by(|a, b| b.1.total_cmp(&a.1));
                    hits.into_iter().map(|(i, _)| i).collect::<Vec<_>>()
                };
                let a = rank(&original);
                let b = rank(&candidate);
                counts[0] += a.len();
                counts[1] += a.iter().filter(|x| !b.contains(x)).count();
                counts[2] += b.iter().filter(|x| !a.contains(x)).count();
                if !a.is_empty() {
                    counts[3] += 1;
                    counts[4] += usize::from(a.first() == b.first());
                    counts[5] += a.len().min(5);
                    counts[6] += a
                        .iter()
                        .take(5)
                        .filter(|x| b.iter().take(5).any(|y| y == *x))
                        .count();
                    counts[7] += usize::from(a.iter().take(5).eq(b.iter().take(5)));
                }
            }
        }
    }
    println!(
        "QUALITY {name} n={} exact={exact} accent={changed_accent} unpaired={unpaired} paired={} p50={:.5} p95={:.5} max={:.5} queries={} hits_fn_fp_nonempty_top1_slots_overlap_order={counts:?}",
        pairs.len(),
        deltas.len(),
        deltas[deltas.len() / 2],
        deltas[deltas.len() * 95 / 100],
        deltas.last().unwrap(),
        9 * probes.len()
    );
}

pub fn compare(root: &std::path::Path) {
    let mut inputs: Vec<_> = gate::samples()
        .into_iter()
        .map(|s| (s.file_name, s.bytes))
        .collect();
    for i in 0..64 {
        let ext = if i % 5 == 0 { "png" } else { "jpg" };
        let name = format!("wall{i}.{ext}");
        inputs.push((name.clone(), std::fs::read(root.join(name)).unwrap()));
    }
    for ext in ["jpg", "png"] {
        for i in 0..8 {
            let name = format!("large{i}.{ext}");
            inputs.push((name.clone(), std::fs::read(root.join(name)).unwrap()));
        }
    }
    let mut results = std::collections::BTreeMap::<&str, Vec<_>>::new();
    let scratch = tempfile::tempdir().unwrap();
    for (name, bytes) in inputs {
        let inspection = inspect(&bytes).unwrap().unwrap();
        crate::meter::reset();
        let (reference, full) = ms(|| extract_palette(&bytes).unwrap());
        let stages = crate::meter::reset();
        let working = profiles::linear_of(&moxcms::ColorProfile::new_srgb());
        let frame = render::decode_upright(&bytes, &inspection, &working, None).unwrap();
        let mut record = |variant, card: ImagePalette| {
            assert_eq!(ImagePalette::decode(&card.encode()), Ok(card));
            results.entry(variant).or_default().push((reference, card));
        };
        let sample = |long| {
            render::from_frame(&frame, render::fit_within(frame.dimensions(), long)).unwrap()
        };
        let (pair, shrink) = ms(|| sample(192));
        let (vanilla, kernel) = ms(|| extract::extract(&pair));
        assert_eq!(vanilla, reference);
        let (quick, fast_ms) = ms(|| fast::extract(&pair));
        record("reuse", quick);
        assert_eq!(quick, reference, "{name}");
        let (small, tiny) = ms(|| sample(48));
        let (card, tiny_kernel) = ms(|| fast::extract(&small));
        record("grid48", card);
        let mut thumbs = vec![];
        for width in [192, 384] {
            let derivative = render_sdr(&bytes, width, DEFAULT_DOWNSCALE).unwrap();
            let file = scratch.path().join("grid");
            std::fs::write(&file, &derivative.bytes).unwrap();
            crate::meter::reset();
            let (card, time) = ms(|| extract_palette(&std::fs::read(&file).unwrap()).unwrap());
            println!("THUMB {name} {width} {time:.4} {}", crate::meter::reset());
            record(if width == 192 { "thumb192" } else { "thumb384" }, card);
            thumbs.push(time);
        }
        if name.starts_with("large") && name.ends_with(".jpg") {
            let draft = std::fs::read(root.join(name.replace(".jpg", ".draft.png"))).unwrap();
            record("draft", extract_palette(&draft).unwrap());
        }
        println!(
            "IMAGE {name} bytes={} full={full:.4} shrink={shrink:.4} kernel_ref={kernel:.4} fast={fast_ms:.4} grid_resize={tiny:.4} grid_kernel={tiny_kernel:.4} t192={:.4} t384={:.4} {stages}",
            bytes.len(),
            thumbs[0],
            thumbs[1]
        );
    }
    for (name, pairs) in results {
        contrast(name, &pairs);
    }
}
