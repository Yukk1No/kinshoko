//! `src/library/imagePalette.test.ts`（#1348）的临界用例，加上 OKLab、点缀槽与半透明的用例。

use image::Rgba32FImage;

use super::*;
use crate::fidelity::profiles::srgb_eotf;

type Rgb = [u8; 3];
/// 左、上、宽、高、颜色。
type Block = (u32, u32, u32, u32, Rgb);

const SIDE: u32 = 60;
const WHITE: Rgb = [255; 3];
const INK: Rgb = [42, 44, 58];
const TIE: Rgb = [43, 143, 214];

/// 白发、白衣、深色裙子，勾着线，没有领带。站到图的下边。
const GIRL: [Block; 6] = [
    (15, 5, 30, 55, INK),
    (16, 6, 28, 10, [214, 218, 229]),
    (16, 16, 28, 7, [186, 187, 214]),
    (16, 24, 28, 14, WHITE),
    (16, 39, 28, 8, [51, 56, 76]),
    (16, 47, 28, 13, [134, 151, 180]),
];
/// 领带不到画面的 2%。
const GIRL_TIE: Block = (28, 24, 4, 14, TIE);
/// 白发、白衣，身子是一大片深色。
const DARK: [Block; 3] = [
    (15, 5, 30, 55, INK),
    (16, 6, 28, 8, [214, 218, 229]),
    (16, 16, 28, 6, WHITE),
];

fn sample(w: u32, h: u32, at: impl Fn(u32, u32) -> [u8; 4]) -> ColourSample {
    let average = Rgba32FImage::from_fn(w, h, |x, y| {
        let [r, g, b, a] = at(x, y).map(|v| f32::from(v) / 255.0);
        image::Rgba([srgb_eotf(r), srgb_eotf(g), srgb_eotf(b), a])
    });
    ColourSample {
        points: average.clone(),
        average,
    }
}

/// 取色，顺带核对结果存下之后读得回来：解码比类型严，取色有差错时在这里就会失败。
#[track_caller]
fn stored(sample: &ColourSample) -> ImagePalette {
    let palette = extract(sample);
    assert_eq!(ImagePalette::decode(&palette.encode()), Ok(palette));
    palette
}

/// 先铺满底色，再一块一块盖上去。
fn picture_on(ground: impl Fn(u32, u32) -> Rgb, blocks: &[Block]) -> ImagePalette {
    stored(&sample(SIDE, SIDE, |x, y| {
        let [r, g, b] = blocks
            .iter()
            .rev()
            .find(|&&(left, top, w, h, _)| {
                (left..left + w).contains(&x) && (top..top + h).contains(&y)
            })
            .map_or_else(|| ground(x, y), |block| block.4);
        [r, g, b, 255]
    }))
}

fn picture(ground: Rgb, blocks: &[Block]) -> ImagePalette {
    picture_on(|_, _| ground, blocks)
}

/// 十个一行，从上往下铺：没有哪种颜色从三边围住画面。
fn strips(runs: &[(usize, [u8; 4])]) -> ImagePalette {
    let pixels: Vec<[u8; 4]> = runs.iter().flat_map(|&(n, p)| vec![p; n]).collect();
    let height = pixels.len() as u32 / 10;
    stored(&sample(10, height, |x, y| pixels[(y * 10 + x) as usize]))
}

fn with<const N: usize>(blocks: &[Block], more: [Block; N]) -> Vec<Block> {
    blocks.iter().copied().chain(more).collect()
}

fn colours(palette: &ImagePalette) -> Vec<Rgb> {
    palette.slots().map(|slot| slot.rgb()).collect()
}

#[track_caller]
fn find(palette: &ImagePalette, rgb: Rgb) -> PaletteSlot {
    *palette
        .slots()
        .find(|slot| slot.rgb() == rgb)
        .unwrap_or_else(|| panic!("{rgb:?} 不在色卡上：{palette:#?}"))
}

#[track_caller]
fn assert_share(slot: PaletteSlot, want: f32) {
    assert!((slot.share() - want).abs() < 5e-4, "{slot:?}, want {want}");
}

#[test]
fn colours_are_ordered_by_area_and_add_up_to_the_whole() {
    let palette = strips(&[
        (50, [240, 230, 210, 255]),
        (40, [40, 60, 120, 255]),
        (10, [200, 40, 60, 255]),
    ]);
    assert_eq!(
        colours(&palette),
        [[240, 230, 210], [40, 60, 120], [200, 40, 60]]
    );
    for (slot, want) in palette.slots().zip([0.5, 0.4, 0.1]) {
        assert_share(*slot, want);
        assert_eq!(slot.area(), slot.share());
    }
}

#[test]
fn close_colours_share_a_slot() {
    let palette = strips(&[(50, [100, 100, 100, 255]), (50, [118, 118, 118, 255])]);
    assert_eq!(palette.slots().count(), 1);
}

#[test]
fn transparent_pixels_do_not_count() {
    let palette = strips(&[(90, [0, 0, 0, 0]), (10, [200, 40, 60, 255])]);
    assert_eq!(colours(&palette), [[200, 40, 60]]);
    assert_eq!(find(&palette, [200, 40, 60]).area(), 1.0);
}

#[test]
fn a_fully_transparent_image_is_computed_and_colourless() {
    let palette = strips(&[(10, [255, 0, 0, 0])]);
    assert!(palette.is_colourless());
    assert_eq!(palette.slots().count(), 0);
}

#[test]
fn translucent_pixels_count_by_their_opacity() {
    let palette = strips(&[(50, [200, 40, 60, 51]), (50, [40, 60, 120, 255])]);
    // 0.2 份红对 1 份蓝。
    assert_share(find(&palette, [200, 40, 60]), 1.0 / 6.0);
    // 整张都是淡淡一层时也有颜色。
    assert_eq!(
        colours(&strips(&[(50, [200, 40, 60, 51])])),
        [[200, 40, 60]]
    );
}

#[test]
fn a_white_ground_leaves_room_for_white_hair_and_the_blue_tie() {
    let palette = picture(WHITE, &with(&GIRL, [GIRL_TIE]));
    let white = find(&palette, WHITE);
    assert!((0.15..0.35).contains(&white.share()), "{white:?}");
    // 面积照实记，不折算。
    assert!(white.area() > 0.6, "{white:?}");
    // 白衣是画里的白，这种白不只是底色。
    assert!(!white.is_backdrop());
    let tie = find(&palette, TIE);
    assert!(tie.is_accent() && tie.is_searchable());
    assert!((tie.area() - 56.0 / 3600.0).abs() < 5e-4, "{tie:?}");
}

#[test]
fn black_and_pink_grounds_behave_like_white_ones() {
    for ground in [[0, 0, 0], [244, 169, 189]] {
        let palette = picture(ground, &with(&GIRL, [GIRL_TIE]));
        let slot = find(&palette, ground);
        assert!(slot.is_backdrop(), "{slot:?}");
        assert!(slot.share() > 0.1);
        let largest = palette
            .slots()
            .filter(|s| s.rgb() != ground)
            .map(PaletteSlot::share)
            .fold(0.0, f32::max);
        assert!(slot.share() <= largest + 5e-4, "{slot:?} {largest}");
        find(&palette, WHITE);
        find(&palette, TIE);
        // 同样大小时，画里的颜色比底色要紧。
        assert!(slot.weight() < 0.5 * find(&palette, WHITE).weight());
    }
}

/// 1.5% 的分母是底色以外的像素加上补回的底色，不是全图：
/// 白发白衣这张约 1700，深色主体那张 2740，全图是 3600。
#[test]
fn the_tie_is_listed_from_the_same_size_as_in_the_detail_panel() {
    for (name, subject, top, height, listed) in [
        ("白发白衣", &GIRL[..], 24, 6, false),
        ("白发白衣", &GIRL[..], 24, 7, true),
        ("白发白衣", &GIRL[..], 24, 12, true),
        ("白发白衣", &GIRL[..], 24, 14, true),
        ("深色主体", &DARK[..], 30, 10, false),
        ("深色主体", &DARK[..], 30, 11, true),
        ("深色主体", &DARK[..], 30, 14, true),
    ] {
        let palette = picture(WHITE, &with(subject, [(28, top, 4, height, TIE)]));
        assert_eq!(
            colours(&palette).contains(&TIE),
            listed,
            "{name} {height}: {palette:#?}"
        );
    }
}

#[test]
fn a_small_tie_in_three_shades_is_one_accent() {
    // 合起来只占全图 1.2%。
    let shades = [[53, 165, 218], [39, 104, 182], [31, 70, 150]];
    let palette = picture(
        WHITE,
        &with(
            &GIRL,
            [
                (27, 24, 7, 2, shades[0]),
                (27, 26, 7, 2, shades[1]),
                (27, 28, 7, 2, shades[2]),
            ],
        ),
    );
    let accent = palette.accent().expect("领带占点缀槽");
    assert!(shades.contains(&accent.rgb()), "{accent:?}");
    assert!((accent.area() - 42.0 / 3600.0).abs() < 5e-4, "{accent:?}");
    assert!(accent.share() > 0.02, "{accent:?}");
    assert!(accent.weight() >= 0.5);
    find(&palette, WHITE);
}

#[test]
fn scattered_specks_are_not_an_accent() {
    let clean = colours(&picture(WHITE, &GIRL));
    let at = |i: u32| (17 + i % 6 * 4, 7 + i / 6 * 8);
    let hues: [[f32; 3]; 12] = [
        [1.0, 0.0, 0.0],
        [1.0, 0.5, 0.0],
        [1.0, 1.0, 0.0],
        [0.5, 1.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.0, 1.0, 0.5],
        [0.0, 1.0, 1.0],
        [0.0, 0.5, 1.0],
        [0.0, 0.0, 1.0],
        [0.5, 0.0, 1.0],
        [1.0, 0.0, 1.0],
        [1.0, 0.0, 0.5],
    ];
    let specks: Vec<Block> = (0..36)
        .map(|i| {
            let (x, y) = at(i);
            let light = [255.0, 190.0, 130.0][i as usize / 12];
            let rgb = hues[i as usize % 12].map(|v| (v * light) as u8);
            (x, y, 1, 1, rgb)
        })
        .collect();
    let dots: Vec<Block> = (0..12)
        .map(|i| {
            let (x, y) = at(i * 3);
            (x, y, 1, 1, TIE)
        })
        .collect();
    for noise in [specks, dots] {
        let noisy = picture(WHITE, &[&GIRL[..], &noise].concat());
        assert_eq!(colours(&noisy), clean);
        assert!(noisy.accent().is_none());
    }
}

#[test]
fn a_few_vivid_specks_do_not_displace_the_real_accent() {
    let palette = picture(
        WHITE,
        &[
            (15, 5, 30, 20, [150; 3]),
            (15, 25, 30, 13, [80; 3]),
            (15, 38, 30, 7, [10; 3]),
            (20, 8, 10, 1, [0, 60, 180]),
            (20, 9, 10, 1, [16, 76, 196]),
            (20, 10, 10, 1, [0, 36, 164]),
            (20, 20, 11, 1, [255, 0, 0]),
        ],
    );
    let accent = palette.accent().expect("蓝色占点缀槽").rgb();
    assert!(accent[2] > 150 && accent[0] < 30, "{accent:?}");
    let mut main = colours(&palette);
    main.pop();
    main.sort();
    assert_eq!(main, [[10; 3], [80; 3], [150; 3], WHITE]);
}

/// #1348 要从主色里换掉一种才放得下点缀色；这里主色一种不少。
#[test]
fn an_accent_costs_no_main_colour() {
    let greys = [
        [120; 3],
        [150; 3],
        [70, 76, 84],
        [20, 22, 30],
        [230, 40, 50],
    ];
    let palette = picture(
        WHITE,
        &[
            (15, 5, 30, 26, greys[0]),
            (15, 31, 30, 7, greys[1]),
            (15, 38, 30, 11, greys[2]),
            (15, 49, 30, 11, greys[3]),
            (28, 8, 5, 10, greys[4]),
        ],
    );
    for rgb in greys.into_iter().chain([WHITE]) {
        find(&palette, rgb);
    }
    assert_eq!(palette.slots().count(), 6);
}

/// 两种蓝各自不到 1.5%，浅的一种离灰蓝更近；合起来才够，不能让灰蓝分走。
#[test]
fn shades_beside_a_grey_blue_are_not_lost_to_it() {
    let palette = picture(
        WHITE,
        &[
            (15, 5, 30, 16, [55, 85, 115]),
            (15, 21, 30, 14, [120; 3]),
            (15, 35, 30, 13, [185; 3]),
            (15, 48, 30, 12, [20, 22, 30]),
            (28, 6, 5, 4, [20, 80, 150]),
            (28, 11, 5, 4, [0, 30, 150]),
        ],
    );
    // #1348 只有挑浅的 #145096 才留得住；这里同一种颜色的深浅总归在一起，挑哪种都行。
    let accent = palette.accent().unwrap();
    assert!((accent.area() - 40.0 / 3600.0).abs() < 5e-4, "{accent:?}");
    assert_eq!(accent.rgb(), [0, 30, 150]);
}

#[test]
fn several_shades_are_gathered_into_one_accent() {
    let palette = picture(
        WHITE,
        &[
            (15, 5, 30, 16, [185; 3]),
            (15, 21, 30, 14, [120; 3]),
            (15, 35, 30, 13, [70, 76, 84]),
            (15, 48, 30, 12, [20, 22, 30]),
            (28, 6, 7, 2, [0, 32, 160]),
            (28, 9, 4, 4, [16, 48, 176]),
            (28, 14, 5, 3, [0, 0, 112]),
        ],
    );
    // 14 + 16 + 15 个像素全在它名下。#1348 按 RGB 距离挑中间的 #0020a0，这里 #1030b0 也够得着另两种。
    let accent = palette.accent().unwrap();
    assert!((accent.area() - 45.0 / 3600.0).abs() < 5e-4, "{accent:?}");
    assert_eq!(accent.rgb(), [16, 48, 176]);
}

#[test]
fn a_large_light_grey_beside_a_white_ground_keeps_its_own_slot() {
    let palette = picture(
        WHITE,
        &[
            (15, 5, 30, 22, [225; 3]),
            (15, 27, 30, 12, [120; 3]),
            (15, 39, 30, 11, [70, 76, 84]),
            (15, 50, 30, 10, [20, 22, 30]),
            (28, 8, 5, 10, [230, 40, 50]),
        ],
    );
    for rgb in [WHITE, [225; 3], [230, 40, 50]] {
        find(&palette, rgb);
    }
}

#[test]
fn an_accent_is_kept_beside_a_different_vivid_main_colour() {
    let blocks = [
        (15, 5, 30, 40, [200, 40, 50]),
        (15, 45, 30, 15, INK),
        (28, 10, 5, 10, [240, 200, 40]),
    ];
    let palette = picture(WHITE, &blocks);
    find(&palette, [240, 200, 40]);
    // 同一种红的深浅不是点缀色。
    let mut shades = blocks;
    shades[2].4 = [235, 60, 70];
    assert!(picture(WHITE, &shades).accent().is_none());
}

#[test]
fn an_antialiased_rim_does_not_hide_the_flat_ground() {
    let palette = picture(WHITE, &[(16, 4, 28, 56, [240; 3]), (17, 5, 26, 55, INK)]);
    assert_share(find(&palette, INK), 0.5);
    assert!(find(&palette, WHITE).is_backdrop());
}

#[test]
fn the_ground_is_found_when_something_else_covers_more_of_the_border() {
    let palette = picture(
        WHITE,
        &[
            (15, 0, 29, 10, INK),
            (0, 31, 20, 29, INK),
            (40, 31, 20, 29, INK),
            (0, 59, 60, 1, INK),
        ],
    );
    for slot in palette.slots() {
        assert_share(*slot, 0.5);
    }
}

#[test]
fn the_ground_stays_when_everything_else_is_vivid() {
    let stripes = [
        [220, 30, 40],
        [30, 160, 60],
        [40, 70, 210],
        [240, 190, 30],
        [190, 40, 200],
        [20, 190, 200],
    ];
    let blocks: Vec<Block> = (0..)
        .zip(stripes)
        .map(|(i, rgb)| (15, 6 + i * 8, 30, 8, rgb))
        .collect();
    let palette = picture(WHITE, &blocks);
    find(&palette, WHITE);
    assert_eq!(palette.slots().count(), 6);
}

#[test]
fn a_subject_that_shares_the_ground_colour_without_an_outline_keeps_it() {
    let palette = picture(
        WHITE,
        &[(20, 20, 20, 12, INK), (25, 40, 10, 6, [200, 90, 110])],
    );
    assert!(find(&palette, WHITE).share() > 0.3);
    find(&palette, INK);
    find(&palette, [200, 90, 110]);
}

#[test]
fn a_nearly_solid_image_goes_by_area() {
    let solid = picture(WHITE, &[]);
    assert_eq!(colours(&solid), [WHITE]);
    // 整张图就是这种颜色，查找时它是主角，不是底色。
    assert!(!find(&solid, WHITE).is_backdrop());
    assert_eq!(find(&solid, WHITE).weight(), 1.0);

    let marked = picture(WHITE, &[(50, 52, 9, 7, INK)]);
    assert_share(find(&marked, INK), 63.0 / 3600.0);
    assert_share(find(&marked, WHITE), 1.0 - 63.0 / 3600.0);
    assert!(find(&marked, WHITE).is_backdrop());
}

#[test]
fn gradients_and_glows_are_not_flat_grounds() {
    let sky = |_: u32, y: u32| [255 - y as u8 * 2, 220 - y as u8, 180 + y as u8];
    let palette = picture_on(sky, &[(20, 30, 20, 30, INK)]);
    assert_share(find(&palette, INK), 600.0 / 3600.0);

    let glow = |x: u32, y: u32| {
        let r = (x as f32 - 29.5).hypot(y as f32 - 29.5);
        [(255.0 - (28.0 - r) * 8.0).clamp(60.0, 255.0) as u8; 3]
    };
    let palette = picture_on(glow, &[(26, 26, 8, 8, [200, 30, 40])]);
    assert_share(find(&palette, [200, 30, 40]), 64.0 / 3600.0);
}

#[test]
fn a_sky_over_the_top_half_is_not_a_ground() {
    let palette = picture([120, 180, 230], &[(0, 30, 60, 30, [70, 110, 60])]);
    for slot in palette.slots() {
        assert_share(*slot, 0.5);
        assert!(!slot.is_backdrop());
    }
}

#[test]
fn dark_blue_and_black_are_two_colours() {
    let palette = strips(&[(50, [0, 0, 0, 255]), (50, [16, 24, 72, 255])]);
    assert_eq!(palette.slots().count(), 2);
    let noise = strips(&[(50, [0, 0, 0, 255]), (50, [10, 10, 10, 255])]);
    assert_eq!(noise.slots().count(), 1);
}

#[test]
fn a_sliver_of_grey_stays_on_the_card_but_is_not_searched() {
    let palette = strips(&[
        (960, [255; 4]),
        (20, [120, 120, 120, 255]),
        (20, [200, 30, 40, 255]),
    ]);
    assert!(!find(&palette, [120; 3]).is_searchable());
    assert!(find(&palette, [200, 30, 40]).is_searchable());
}

#[test]
fn a_full_noise_image_and_a_single_pixel_are_handled() {
    let mut seed = 7u32;
    let pixels: Vec<[u8; 4]> = (0..192 * 192)
        .map(|_| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let [_, r, g, b] = seed.to_be_bytes();
            [r, g, b, 255]
        })
        .collect();
    let palette = stored(&sample(192, 192, |x, y| pixels[(y * 192 + x) as usize]));
    assert!(palette.slots().count() >= 5);
    let one = stored(&sample(1, 1, |_, _| [9, 99, 199, 255]));
    assert_eq!(colours(&one), [[9, 99, 199]]);
}

#[test]
fn fixed_point_parts_always_add_up() {
    for counts in [
        vec![1.0],
        vec![1.0, 1.0, 1.0],
        vec![1e9, 1.0, 1.0],
        vec![0.3, 7.7, 2.9, 100.0, 41.0, 6.5],
    ] {
        let units = units(&counts);
        assert_eq!(units.iter().sum::<u16>(), WHOLE, "{counts:?}");
        assert!(units.iter().all(|&u| u > 0));
    }
}
