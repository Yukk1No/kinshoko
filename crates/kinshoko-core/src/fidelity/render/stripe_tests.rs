use super::*;
use crate::fidelity::{gate, pin_gate::delta_e2000};

fn rgb_fixture(w: u32, h: u32) -> Vec<u8> {
    let image = image::RgbImage::from_fn(w, h, |x, y| {
        image::Rgb([
            if ((x / 13) ^ (y / 7)) & 1 == 0 {
                0
            } else {
                255
            },
            (x % 256) as u8,
            ((x + 3 * y) % 256) as u8,
        ])
    });
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, w, h);
    encoder.set_compression(png::Compression::Balanced);
    encoder.set_filter(png::Filter::Sub);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(image.as_raw())
        .unwrap();
    bytes
}

#[test]
fn every_stripe_including_its_halo_matches_the_float_reference() {
    for (w, h, widths) in [
        (351, 217, [113, 29]),
        (291, 511, [61, 49]),
        (400, 4, [91, 57]),
    ] {
        let bytes = rgb_fixture(w, h);
        let source = inspect(&bytes).unwrap().unwrap();
        let reference = render_float(&bytes, &source, &widths, DEFAULT_DOWNSCALE).unwrap();
        let fast = stripes::render(&bytes, &source, &widths, DEFAULT_DOWNSCALE)
            .unwrap()
            .outputs;
        let srgb = ColorProfile::new_srgb();
        for (fast, reference) in fast.into_iter().zip(reference) {
            let decode =
                |image: SdrDerivative| image::load_from_memory(&image.bytes).unwrap().to_rgb8();
            let fast = decode(fast.unwrap().unwrap());
            let reference = decode(reference.unwrap());
            assert_eq!(fast.dimensions(), reference.dimensions());
            for (a, b) in fast
                .pixels()
                .zip(reference.pixels())
                .filter(|(a, b)| a != b)
            {
                let lab = |rgb: &image::Rgb<u8>| gate::lab(&srgb, &rgb.0.map(|v| v as f32 / 255.));
                let delta = delta_e2000(lab(a), lab(b));
                assert!(delta < 1., "{w}x{h}: {a:?}, {b:?}: {delta}");
            }
        }
    }
}

#[test]
fn special_sources_and_extreme_ratios_use_the_float_pipeline() {
    for item in gate::samples() {
        let source = inspect(&item.bytes).unwrap().unwrap();
        let d = &source.description;
        if d.icc.is_some()
            || d.hdr.is_some()
            || d.cicp.is_some()
            || d.animated
            || d.alpha
            || d.bit_depth != 8
            || d.orientation != 1
            || d.colour_model == ColourModel::Cmyk
        {
            let outputs = stripes::render(&item.bytes, &source, &[32], DEFAULT_DOWNSCALE)
                .unwrap()
                .outputs;
            assert!(outputs[0].is_none(), "{}", item.file_name);
        }
    }
    let bytes = rgb_fixture(1024, 32);
    let source = inspect(&bytes).unwrap().unwrap();
    for (width, mode) in [
        (1, DEFAULT_DOWNSCALE),
        (512, Downscale::EncodedValue),
        (1024, DEFAULT_DOWNSCALE),
    ] {
        assert!(
            stripes::render(&bytes, &source, &[width], mode)
                .unwrap()
                .outputs[0]
                .is_none()
        );
    }
}

#[test]
fn a_width_left_to_the_float_pipeline_reuses_the_streamed_rows_byte_for_byte() {
    // An import of a 96x96 PNG asks for a 32 px placeholder and a 384 px grid image.
    // The stripes render the placeholder; the grid image is not an upscale, so the
    // float pipeline renders it from the rows the stripes already decoded.
    let bytes = rgb_fixture(96, 96);
    let source = inspect(&bytes).unwrap().unwrap();
    let streamed = stripes::render(&bytes, &source, &[32, 384], DEFAULT_DOWNSCALE).unwrap();
    assert!(streamed.outputs[0].is_some() && streamed.outputs[1].is_none());
    assert!(streamed.rows.is_some());
    let all_planned = stripes::render(&bytes, &source, &[32, 48], DEFAULT_DOWNSCALE).unwrap();
    assert!(
        all_planned.rows.is_none(),
        "rows are kept only for a fallback"
    );

    let permit = budget::reserve_decode(&source, None).unwrap();
    let both = render_sdr_widths(&permit, &bytes, &source, &[32, 384], DEFAULT_DOWNSCALE).unwrap();
    let alone = |width| {
        render_sdr_widths(&permit, &bytes, &source, &[width], DEFAULT_DOWNSCALE)
            .unwrap()
            .pop()
            .unwrap()
            .unwrap()
            .bytes
    };
    let decoded_again = render_float(&bytes, &source, &[384], DEFAULT_DOWNSCALE)
        .unwrap()
        .pop()
        .unwrap()
        .unwrap();
    assert_eq!(both[1].as_ref().unwrap().bytes, decoded_again.bytes);
    assert_eq!(both[1].as_ref().unwrap().width, 96);
    assert_eq!(both[0].as_ref().unwrap().bytes, alone(32));
    assert_eq!(both[1].as_ref().unwrap().bytes, alone(384));
}

// Compare isolated high-water marks, including input, decoding, convolution and encoding.
// Each child starts without the fixture generator's memory or an idle resizer.
#[cfg(windows)]
#[test]
fn cold_png_peak_working_set_and_time() {
    use std::{fs, io::Write, process::Command, time::Instant};
    const MODE: &str = "KINSHOKO_STRIPE_BENCH_MODE";
    const INPUT: &str = "KINSHOKO_STRIPE_BENCH_INPUT";
    if let Ok(mode) = std::env::var(MODE) {
        let peak = || {
            let script = format!("(Get-Process -Id {}).PeakWorkingSet64", std::process::id());
            let out = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .output()
                .unwrap();
            assert!(out.status.success());
            String::from_utf8(out.stdout)
                .unwrap()
                .trim()
                .parse::<u64>()
                .unwrap()
        };
        let before = peak();
        let started = Instant::now();
        let bytes = fs::read(std::env::var_os(INPUT).unwrap()).unwrap();
        let source = inspect(&bytes).unwrap().unwrap();
        let _permit = budget::reserve_decode(&source, None).unwrap();
        let image = if mode == "u16" {
            assert!(
                stripes::plain_rgb_png(&bytes, &source, DEFAULT_DOWNSCALE),
                "fixture did not enter the fast path: {} compressed bytes, {:?}",
                bytes.len(),
                source.description
            );
            stripes::render(&bytes, &source, &[384], DEFAULT_DOWNSCALE)
                .unwrap()
                .outputs
                .pop()
                .unwrap()
                .unwrap()
                .unwrap()
        } else {
            render_float(&bytes, &source, &[384], DEFAULT_DOWNSCALE)
                .unwrap()
                .pop()
                .unwrap()
                .unwrap()
        };
        assert_eq!(image.width, 384);
        let elapsed = started.elapsed();
        let increase = peak().saturating_sub(before);
        let report = format!(
            "cold RGB8 PNG 6000x4000 to 384: {mode} {elapsed:?}, peak working set increase {increase} bytes"
        );
        println!("{report}");
        if let Some(path) = std::env::var_os("GITHUB_STEP_SUMMARY") {
            writeln!(
                fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(path)
                    .unwrap(),
                "- {report}"
            )
            .unwrap();
        }
        if mode == "u16" {
            assert!(increase < 32 * 1024 * 1024, "{increase} bytes");
        }
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("input.png");
    fs::write(&path, rgb_fixture(6000, 4000)).unwrap();
    let test = std::thread::current().name().unwrap().to_owned();
    for mode in ["u16", "f32"] {
        let output = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &test, "--nocapture"])
            .env(MODE, mode)
            .env(INPUT, &path)
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        eprint!("{stdout}");
        assert!(
            output.status.success() && stdout.contains("peak working set increase"),
            "{stdout}\n{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}
