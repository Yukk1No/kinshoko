//! 从原图字节到评分：色彩声明、方向、动图与损坏的文件，以及画出来的线稿和小点缀。

use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
use moxcms::{ColorProfile, Layout, TransformOptions};

use super::*;
use crate::fidelity::{gate, profiles};

type Rgb = [u8; 3];

fn png_with(
    w: u32,
    h: u32,
    colour: ExtendedColorType,
    icc: Option<Vec<u8>>,
    data: &[u8],
) -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = PngEncoder::new(&mut out);
    if let Some(icc) = icc {
        encoder.set_icc_profile(icc).unwrap();
    }
    encoder.write_image(data, w, h, colour).unwrap();
    out
}

fn png(w: u32, h: u32, at: impl Fn(u32, u32) -> [u8; 4]) -> Vec<u8> {
    let image = image::RgbaImage::from_fn(w, h, |x, y| image::Rgba(at(x, y)));
    png_with(w, h, ExtendedColorType::Rgba8, None, image.as_raw())
}

/// 三条横带，每条一种颜色，按声明的色彩空间写成 16 位 PNG。
fn bands16(colours: &[[f32; 3]; 3], icc: Option<Vec<u8>>) -> Vec<u8> {
    let data: Vec<u8> = (0..90)
        .flat_map(|y| [colours[y / 30]; 60])
        .flat_map(|rgb| rgb.map(|v| (v * 65535.0).round() as u16))
        .flat_map(u16::to_ne_bytes)
        .collect();
    png_with(60, 90, ExtendedColorType::Rgb16, icc, &data)
}

fn score(palette: &ImagePalette, colours: &[Rgb], tolerance: ColorTolerance) -> Option<f32> {
    ColorQuery::new(colours, tolerance).unwrap().score(palette)
}

fn near(a: Rgb, b: Rgb) -> bool {
    a.iter().zip(b).all(|(&a, b)| a.abs_diff(b) <= 1)
}

#[test]
fn the_same_colour_gives_the_same_card_in_srgb_and_display_p3() {
    let srgb: [Rgb; 3] = [[200, 90, 70], [60, 120, 190], [240, 230, 210]];
    let encoded = srgb.map(|rgb| rgb.map(|v| f32::from(v) / 255.0));
    let to_p3 = ColorProfile::new_srgb()
        .create_transform_f32(
            Layout::Rgb,
            &profiles::display_p3(),
            Layout::Rgb,
            TransformOptions::default(),
        )
        .unwrap();
    let p3 = encoded.map(|rgb| {
        let mut out = [0f32; 3];
        to_p3.transform(&rgb, &mut out).unwrap();
        out
    });
    let plain = extract_palette(&bands16(&encoded, None)).unwrap();
    let tagged = extract_palette(&bands16(&p3, Some(profiles::display_p3_icc()))).unwrap();
    // 同样的数值不带声明时是另一种颜色：声明确实起了作用。
    let untagged = extract_palette(&bands16(&p3, None)).unwrap();
    for rgb in srgb {
        assert!(plain.slots().any(|slot| near(slot.rgb(), rgb)), "{rgb:?}");
        assert!(tagged.slots().any(|slot| near(slot.rgb(), rgb)), "{rgb:?}");
    }
    assert!(!untagged.slots().any(|slot| near(slot.rgb(), srgb[0])));
}

#[test]
fn colours_outside_srgb_are_clipped_to_its_edge() {
    let red = extract_palette(&bands16(
        &[[1.0, 0.0, 0.0]; 3],
        Some(profiles::display_p3_icc()),
    ))
    .unwrap();
    assert!(near(red.slots().next().unwrap().rgb(), [255, 0, 0]));
}

#[test]
fn a_rotated_original_gives_the_card_of_the_upright_picture() {
    let samples = gate::samples();
    let card = |name: &str| {
        let sample = samples.iter().find(|s| s.file_name == name).unwrap();
        extract_palette(&sample.bytes).unwrap()
    };
    let upright = card("orientation-1.jpg");
    for name in [
        "orientation-3.jpg",
        "orientation-6.jpg",
        "orientation-8.jpg",
    ] {
        let turned = card(name);
        assert_eq!(turned.slots().count(), upright.slots().count(), "{name}");
        for slot in upright.slots() {
            assert!(
                turned.slots().any(|t| separation(
                    Oklab::from_rgb(t.rgb()),
                    Oklab::from_rgb(slot.rgb())
                ) < 0.02),
                "{name}: {slot:?}"
            );
        }
    }
}

#[test]
fn an_animated_original_is_judged_by_its_first_frame() {
    let mut bytes = Vec::new();
    {
        let mut encoder = image::codecs::gif::GifEncoder::new(&mut bytes);
        for rgb in [[200, 40, 60], [40, 60, 120]] {
            let [r, g, b] = rgb;
            let frame = image::RgbaImage::from_pixel(40, 40, image::Rgba([r, g, b, 255]));
            encoder.encode_frame(image::Frame::new(frame)).unwrap();
        }
    }
    let palette = extract_palette(&bytes).unwrap();
    assert_eq!(palette.slots().count(), 1);
    assert!(near(palette.slots().next().unwrap().rgb(), [200, 40, 60]));
}

#[test]
fn a_transparent_original_is_colourless_but_a_broken_one_is_an_error() {
    let clear = extract_palette(&png(300, 200, |_, _| [255, 0, 0, 0])).unwrap();
    assert!(clear.is_colourless());
    assert_eq!(ImagePalette::decode(&clear.encode()), Ok(clear));

    assert_eq!(
        extract_palette(b"not an image"),
        Err(PaletteError::Unsupported)
    );
    let mut broken = png(300, 200, |x, y| [x as u8, y as u8, (x * y) as u8, 255]);
    broken.truncate(broken.len() / 2);
    assert!(matches!(
        extract_palette(&broken),
        Err(PaletteError::Undecodable(_))
    ));
}

/// 2000 像素的线稿：白纸上每隔 `gap` 一圈墨线，线边有一像素的过渡。5 像素宽的线缩小后不到半个像素。
fn line_art(ink: Rgb, width: f32, gap: f32) -> Vec<u8> {
    png(2000, 2000, |x, y| {
        let r = (x as f32 - 1000.0).hypot(y as f32 - 1000.0);
        let off = (r % gap - gap / 2.0).abs() - width / 2.0;
        let paper = if r < 840.0 {
            (off + 0.5).clamp(0.0, 1.0)
        } else {
            1.0
        };
        let [r, g, b] = ink.map(|v| (f32::from(v) + (255.0 - f32::from(v)) * paper) as u8);
        [r, g, b, 255]
    })
}

#[test]
fn line_art_is_found_by_its_ink_and_never_by_grey_or_a_colour() {
    use ColorTolerance::{Broad, Medium, Tight};
    for width in [5.0, 12.0] {
        let palette = extract_palette(&line_art([20; 3], width, 60.0)).unwrap();
        assert!(palette.accent().is_none(), "{palette:#?}");
        assert!(score(&palette, &[[255; 3]], Medium).is_some());
        assert!(
            score(&palette, &[[255; 3], [0; 3]], Medium).is_some(),
            "{palette:#?}"
        );
        for tolerance in [Tight, Medium, Broad] {
            for grey in [[128; 3], [160; 3]] {
                assert_eq!(score(&palette, &[grey], tolerance), None, "{palette:#?}");
            }
            for colour in [[214, 38, 46], [16, 24, 72], [43, 143, 214], [250, 220, 200]] {
                assert_eq!(score(&palette, &[colour], tolerance), None, "{colour:?}");
            }
        }
        let blue = extract_palette(&line_art([16, 24, 72], width, 60.0)).unwrap();
        assert_eq!(score(&blue, &[[0; 3]], Broad), None);
        assert!(score(&blue, &[[16, 24, 72]], Medium).is_some(), "{blue:#?}");
    }
}

/// 只有寥寥几根细线：墨色不到 3%，按墨色仍找得到。
#[test]
fn sparse_line_art_is_still_found_by_its_ink() {
    for ink in [[20; 3], [16, 24, 72], [50, 40, 36]] {
        let palette = extract_palette(&line_art(ink, 2.5, 95.0)).unwrap();
        let slot = palette
            .slots()
            .nth(1)
            .unwrap_or_else(|| panic!("{palette:#?}"));
        assert!(slot.share() < 0.03, "{slot:?}");
        assert!(
            score(&palette, &[ink], ColorTolerance::Medium).is_some(),
            "{palette:#?}"
        );
    }
}

/// 粉底上一个墨色的人形和一个小红结，边缘不对齐像素，缩小后有过渡色。
/// 线和网点正好与缩小的格子同步时，每一格的平均都一样，看上去是一片平整的颜色。
#[test]
fn detail_in_step_with_the_shrink_keeps_its_own_colours() {
    const RED: Rgb = [214, 38, 46];
    const BLUE: Rgb = [40, 70, 210];
    let opaque = |[r, g, b]: Rgb| [r, g, b, 255];
    let is_line = |v: u32| v.is_multiple_of(5);
    let pictures = [
        (
            png(960, 960, |_, y| {
                opaque(if is_line(y) { [0; 3] } else { [255; 3] })
            }),
            [0; 3],
            [255; 3],
            0.2,
        ),
        (
            png(960, 960, |x, _| {
                opaque(if is_line(x) { [0; 3] } else { [255; 3] })
            }),
            [0; 3],
            [255; 3],
            0.2,
        ),
        (
            png(768, 768, |x, y| {
                opaque(if (x + y).is_multiple_of(2) { RED } else { BLUE })
            }),
            RED,
            BLUE,
            0.5,
        ),
    ];
    for (bytes, first, second, part) in pictures {
        let palette = extract_palette(&bytes).unwrap();
        let shown: Vec<Rgb> = palette.slots().map(|slot| slot.rgb()).collect();
        assert_eq!(shown.len(), 2, "{palette:#?}");
        for (rgb, part) in [(first, part), (second, 1.0 - part)] {
            let slot = palette
                .slots()
                .find(|slot| near(slot.rgb(), rgb))
                .unwrap_or_else(|| panic!("{rgb:?} {palette:#?}"));
            assert!((slot.area() - part).abs() < 0.03, "{slot:?}");
        }
        assert!(score(&palette, &[first, second], ColorTolerance::Tight).is_some());
    }
}

/// 颗粒感是一种颜色的起伏，不是几种颜色。
#[test]
fn grain_on_a_flat_colour_stays_one_colour() {
    let bytes = png(960, 960, |x, y| {
        let noise = (x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77))
            .wrapping_mul(0xC2B2_AE3D)
            >> 16;
        let v = |base: u32| (base + noise % 25 - 12) as u8;
        [v(150), v(140), v(120), 255]
    });
    let palette = extract_palette(&bytes).unwrap();
    assert_eq!(palette.slots().count(), 1, "{palette:#?}");
}

#[test]
fn a_small_bow_on_a_coloured_ground_survives_the_shrink() {
    let (ground, ink, bow) = ([244, 169, 189], [42, 44, 58], [30, 110, 210]);
    let bytes = png(1200, 1600, |x, y| {
        let (x, y) = (x as f32, y as f32);
        let body = ((x - 600.0) / 330.0).hypot((y - 900.0) / 560.0) < 1.0;
        let [r, g, b] = if (x - 600.0).hypot(y - 640.0) < 86.0 {
            bow
        } else if body {
            ink
        } else {
            ground
        };
        [r, g, b, 255]
    });
    let palette = extract_palette(&bytes).unwrap();
    let accent = palette.accent().unwrap_or_else(|| panic!("{palette:#?}"));
    assert!(near(accent.rgb(), bow), "{accent:?}");
    assert!((0.011..0.013).contains(&accent.area()), "{accent:?}");
    assert!(
        palette
            .slots()
            .any(|slot| slot.is_backdrop() && near(slot.rgb(), ground))
    );

    let bow_found = score(&palette, &[bow], ColorTolerance::Medium).unwrap();
    let ground_found = score(&palette, &[ground], ColorTolerance::Medium).unwrap();
    assert!(bow_found > ground_found, "{bow_found} {ground_found}");
    assert!(score(&palette, &[bow, ink], ColorTolerance::Medium).is_some());
    assert_eq!(
        score(&palette, &[bow, [214, 38, 46]], ColorTolerance::Broad),
        None
    );
}

/// 每一种来源的样本都算得出，存下再读回来是同一张色卡。
#[test]
fn every_gate_sample_round_trips_through_storage() {
    for sample in gate::samples() {
        let palette = extract_palette(&sample.bytes).unwrap();
        assert!(!palette.is_colourless(), "{}", sample.file_name);
        assert_eq!(
            ImagePalette::decode(&palette.encode()),
            Ok(palette),
            "{}",
            sample.file_name
        );
    }
}

#[test]
fn import_frame_matches_original_bytes_and_skips_non_srgb_and_stripes() {
    use crate::fidelity::{DEFAULT_DOWNSCALE, budget, render::render_with_sample};
    let capture = |bytes: &[u8], widths: &[u32]| {
        let input = inspect(bytes).unwrap().unwrap();
        let permit = budget::reserve_decode(&input, None).unwrap();
        let mut sample = None;
        render_with_sample(
            &permit,
            bytes,
            &input,
            widths,
            DEFAULT_DOWNSCALE,
            Some((SAMPLE, &mut sample)),
        )
        .unwrap();
        sample.map(|pair| from_sample(&pair).encode())
    };
    let mut reused = 0;
    for fixture in gate::samples().into_iter().filter(|s| s.gated) {
        if let Some(card) = capture(&fixture.bytes, &[32, 384]) {
            assert_eq!(
                card,
                extract_palette(&fixture.bytes).unwrap().encode(),
                "{}",
                fixture.file_name
            );
            reused += 1;
        }
    }
    assert!(reused > 0);
    let p3 = bands16(&[[0.2, 0.4, 0.6]; 3], Some(profiles::display_p3_icc()));
    assert!(capture(&p3, &[32, 384]).is_none());
    let stripes = png_with(
        512,
        256,
        ExtendedColorType::Rgb8,
        None,
        &vec![123; 512 * 256 * 3],
    );
    assert!(capture(&stripes, &[32, 384]).is_none());
    for bytes in [
        png(1, 1, |_, _| [255, 0, 1, 0]),
        png(253, 211, |x, y| [x as u8, y as u8, 10, (x * y) as u8]),
        stripes,
    ] {
        let card = capture(&bytes, &[32, 768]).unwrap();
        assert_eq!(card, extract_palette(&bytes).unwrap().encode());
    }
}

#[test]
fn palette_baseline_bytes() {
    // c110f1bf, including flags, fixed-point remainders and CRC.
    let expected = [
        [
            1, 1, 186, 153, 153, 185, 20, 180, 170, 24, 132, 65, 236, 155, 74, 247, 243, 50, 47,
            200, 133, 185, 6, 121, 146, 39, 183, 216, 213, 22, 8, 130, 32, 166, 120, 235, 10, 255,
            240, 15, 116, 81, 27, 160, 116, 67, 55, 216,
        ],
        [
            1, 1, 160, 153, 153, 185, 247, 245, 241, 61, 249, 104, 255, 152, 56, 166, 211, 34, 63,
            231, 35, 216, 67, 41, 66, 48, 202, 38, 19, 211, 238, 192, 20, 133, 23, 250, 15, 74,
            128, 6, 74, 231, 71, 247, 142, 96, 12, 128,
        ],
        [
            1, 1, 76, 153, 153, 185, 0, 21, 87, 92, 196, 69, 243, 176, 8, 38, 129, 19, 56, 218,
            208, 57, 42, 233, 145, 30, 161, 192, 40, 121, 125, 209, 23, 142, 240, 40, 108, 35, 49,
            18, 124, 112, 4, 103, 153, 147, 57, 221,
        ],
        [
            1, 1, 222, 153, 153, 185, 6, 120, 3, 189, 211, 59, 225, 6, 216, 3, 234, 161, 30, 161,
            6, 168, 3, 211, 49, 29, 157, 118, 168, 3, 187, 177, 27, 153, 134, 216, 3, 245, 80, 15,
            114, 134, 72, 3, 213, 85, 93, 255,
        ],
    ];
    for seed in 0u32..4 {
        let input = png(33 + seed % 31, 39, |x, y| {
            let v = (x + 91 * y + seed * 65536).wrapping_mul(2654435761);
            let [r, g, b, a] = (v ^ v.rotate_left(13)).to_le_bytes();
            match seed % 4 {
                0 => [r, g, b, a],
                1 if !(5..=27).contains(&x) || !(5..=33).contains(&y) => [247, 245, 241, 255],
                2 => [r / 16 * 16, g / 4, b / 2, 255],
                3 => [x as u8 * 4, y as u8 * 6, seed as u8, 255],
                _ => [r, g, b, 255],
            }
        });
        assert_eq!(
            extract_palette(&input).unwrap().encode(),
            expected[seed as usize]
        );
    }
}

#[test]
fn neutral_single_pixels_and_long_strips_have_identical_cards() {
    for grey in [0, 128, 255] {
        let pixel = |_, _| [grey, grey, grey, 255];
        let card = extract_palette(&png(1, 1, pixel)).unwrap();
        let slot = card.slots().next().unwrap();
        assert_eq!(slot.rgb(), [grey; 3]);
        assert_eq!((slot.area(), slot.share(), slot.weight()), (1.0, 1.0, 1.0));
        assert!(slot.is_searchable());
        for (w, h) in [(1, 16384), (16384, 1)] {
            let strip = extract_palette(&png(w, h, pixel)).unwrap();
            assert_eq!(strip.encode(), card.encode());
            assert_eq!(ImagePalette::decode(&strip.encode()), Ok(card));
        }
    }
}
