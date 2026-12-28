use super::*;
use crate::fidelity::gate;

fn png(w: u32, h: u32, at: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
    let image = image::RgbaImage::from_fn(w, h, |x, y| image::Rgba(at(x, y)));
    let mut out = Vec::new();
    PngEncoder::new(&mut out)
        .write_image(image.as_raw(), w, h, ExtendedColorType::Rgba8)
        .unwrap();
    out
}

fn sampled(bytes: &[u8], longest: u32) -> ColourSample {
    colour_sample(bytes, &inspect(bytes).unwrap().unwrap(), longest).unwrap()
}

#[test]
fn the_longest_edge_is_bounded_and_the_shape_is_kept() {
    for (from, to) in [
        ((384, 256), (192, 128)),
        ((256, 384), (128, 192)),
        ((60, 60), (60, 60)),
        ((192, 192), (192, 192)),
        ((2, 4000), (1, 192)),
        ((4000, 2), (192, 1)),
    ] {
        assert_eq!(fit_within(from, 192), to);
        let sample = sampled(&png(from.0, from.1, |_, _| [9, 9, 9, 255]), 192);
        assert_eq!(sample.average.dimensions(), to);
        assert_eq!(sample.points.dimensions(), to);
    }
}

#[test]
fn hidden_colour_under_transparent_pixels_does_not_bleed_in() {
    // 不透明的红与全透明的绿逐列相间：缩小后仍是纯红，只是半透明。
    let sample = sampled(
        &png(400, 40, |x, _| {
            if x % 2 == 0 {
                [255, 0, 0, 255]
            } else {
                [0, 255, 0, 0]
            }
        }),
        100,
    );
    for p in sample.average.pixels() {
        assert!(p[0] > 0.999 && p[1] < 1e-3 && p[2] < 1e-3, "{p:?}");
        assert!((p[3] - 0.5).abs() < 0.01, "{p:?}");
    }
}

#[test]
fn shrinking_averages_light_and_never_overshoots() {
    let (dark, light) = (60u8, 200u8);
    let sample = sampled(
        &png(1000, 100, |x, _| {
            let v = if x < 503 { dark } else { light };
            [v, v, v, 255]
        }),
        192,
    );
    let linear = |v: u8| profiles::srgb_eotf(f32::from(v) / 255.0);
    for p in sample.average.pixels() {
        assert!(
            p[0] >= linear(dark) - 1e-3 && p[0] <= linear(light) + 1e-3,
            "{p:?}"
        );
    }
}

/// 横线与缩小后的行对齐时也一样：取到墨色的比例就是线条占的面积。
#[test]
fn points_are_original_pixels_in_their_original_proportion() {
    let sample = sampled(
        &png(960, 960, |_, y| {
            if y % 10 < 2 {
                [0, 0, 0, 255]
            } else {
                [255, 255, 255, 255]
            }
        }),
        192,
    );
    assert!(sample.points.pixels().all(|p| p[0] == 0.0 || p[0] > 0.999));
    let ink = sample.points.pixels().filter(|p| p[0] == 0.0).count();
    let part = ink as f64 / f64::from(192 * 192);
    assert!((part - 0.2).abs() < 0.01, "{part}");
}

/// 整张 f32 放不下预算的大图走分条缩小，颜色与整张解码相同。
#[test]
fn an_image_over_the_decode_budget_is_still_sampled() {
    // 41 MP × 40 B 超过 1536 MB；行内重复，压缩后很小。
    let (w, h) = (6400u32, 6400u32);
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, w, h);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fastest);
        let mut writer = encoder.write_header().unwrap();
        let mut stream = writer.stream_writer().unwrap();
        for y in 0..h {
            let rgb: [u8; 3] = if y < h / 2 {
                [200, 40, 60]
            } else {
                [40, 60, 120]
            };
            std::io::Write::write_all(&mut stream, &rgb.repeat(w as usize)).unwrap();
        }
        stream.finish().unwrap();
    }
    let inspection = inspect(&bytes).unwrap().unwrap();
    assert!(budget::estimate(&inspection) > budget::limit());
    let sample = sampled(&bytes, 192);
    assert_eq!(sample.average.dimensions(), (192, 192));
    for (y, rgb) in [(10, [200u8, 40, 60]), (180, [40, 60, 120])] {
        for image in [&sample.average, &sample.points] {
            for (got, want) in image.get_pixel(50, y).0.iter().zip(rgb) {
                let got = profiles::srgb_oetf(*got) * 255.0;
                assert!((got - f32::from(want)).abs() < 1.0, "{got} {want}");
            }
        }
    }
}

#[test]
fn an_image_that_fits_no_path_reports_the_budget() {
    let mut bytes = png(4, 4, |_, _| [0, 0, 0, 255]);
    let mut inspection = inspect(&bytes).unwrap().unwrap();
    (inspection.width, inspection.height) = (60_000, 60_000);
    inspection.description.bit_depth = 16;
    assert!(matches!(
        colour_sample(&bytes, &inspection, 192),
        Err(budget::RenderError::MemoryBudget { .. })
    ));
    bytes.truncate(60);
    let inspection = inspect(&bytes);
    if let Ok(Some(inspection)) = inspection {
        assert!(matches!(
            colour_sample(&bytes, &inspection, 192),
            Err(budget::RenderError::Decode(_))
        ));
    }
}

/// 色块的取色结果与样本按自身色彩声明算出的 Lab 一致：ICC、cICP、gAMA、CMYK、16 位、灰度与方向。
#[test]
fn every_declared_colour_is_read_like_the_thumbnail_reads_it() {
    let mut checked = 0;
    for sample in gate::samples().iter().filter(|s| s.gated) {
        let inspection = inspect(&sample.bytes).unwrap().unwrap();
        let small = colour_sample(&sample.bytes, &inspection, 192)
            .unwrap()
            .average;
        let scale = f64::from(small.width()) / f64::from(inspection.width);
        for patch in &sample.patches {
            // sRGB 装不下的颜色会被截到边上，不在这里比。
            let centre =
                |at: u32, len: u32| ((f64::from(at) + f64::from(len) / 2.0) * scale) as u32;
            let p = small.get_pixel(centre(patch.x, patch.width), centre(patch.y, patch.height));
            if p.0[..3].iter().any(|&v| v <= 1e-4 || v >= 0.9999) || p[3] == 0.0 {
                continue;
            }
            let rgb = [p[0], p[1], p[2]].map(profiles::srgb_oetf);
            let got = gate::lab(&ColorProfile::new_srgb(), &rgb);
            let delta = crate::fidelity::pin_gate::delta_e2000(got, patch.lab);
            assert!(delta < 2.0, "{} {patch:?}: {delta}", sample.file_name);
            checked += 1;
        }
    }
    assert!(checked > 60, "{checked}");
}
