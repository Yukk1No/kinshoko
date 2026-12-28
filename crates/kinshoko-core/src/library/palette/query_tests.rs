use super::super::{MAIN, SlotKind, WHOLE};
use super::*;
use ColorTolerance::{Broad, Medium, Tight};

const RED: [u8; 3] = [214, 38, 46];
const BLACK: [u8; 3] = [0; 3];
const NAVY: [u8; 3] = [16, 24, 72];
const WHITE: [u8; 3] = [255; 3];
const LEVELS: [ColorTolerance; 3] = [Tight, Medium, Broad];

/// 每种颜色一样多、权重相同的色卡。
fn card(colors: &[[u8; 3]]) -> ImagePalette {
    let mut palette = ImagePalette::COLOURLESS;
    let part = WHOLE / colors.len() as u16;
    for (place, &rgb) in palette.slots.iter_mut().zip(colors) {
        *place = Some(PaletteSlot {
            rgb,
            area: part,
            share: part,
            weight: 200,
            kind: SlotKind::Subject,
            searchable: true,
        });
    }
    palette
}

fn query(colors: &[[u8; 3]], tolerance: ColorTolerance) -> ColorQuery {
    ColorQuery::new(colors, tolerance).unwrap()
}

/// 单张评分，顺带核对成批扫描给出同样的结果。
#[track_caller]
fn score(query: &ColorQuery, palette: &ImagePalette) -> Option<f32> {
    let single = query.score(palette);
    let scanned = query.scan(&[palette.into()]).next().map(|(_, s)| s);
    assert_eq!(
        single.map(f32::to_bits),
        scanned.map(f32::to_bits),
        "{query:?} {palette:?}"
    );
    single
}

#[track_caller]
fn finds(colors: &[[u8; 3]], tolerance: ColorTolerance, on: &[[u8; 3]]) -> bool {
    score(&query(colors, tolerance), &card(on)).is_some()
}

#[test]
fn a_query_needs_a_colour_and_at_most_as_many_as_a_card_holds() {
    assert_eq!(ColorQuery::new(&[], Medium), Err(ColorQueryError::Empty));
    let seven = [
        RED,
        BLACK,
        WHITE,
        [30, 160, 60],
        [40, 70, 210],
        [240, 190, 30],
        [20, 190, 200],
    ];
    assert_eq!(
        ColorQuery::new(&seven, Medium),
        Err(ColorQueryError::TooMany { given: 7, limit: 6 })
    );
    assert!(ColorQuery::new(&seven[..6], Medium).is_ok());
}

#[test]
fn repeated_and_indistinguishable_colours_count_once() {
    let once = query(&[RED, BLACK], Medium);
    assert_eq!(query(&[BLACK, RED, RED, BLACK], Medium), once);
    assert_eq!(query(&[RED, [1, 1, 1], BLACK], Medium).colors().len(), 2);
    assert_eq!(query(&[RED; 9], Tight).colors(), [RED]);
    assert_eq!(once.tolerance(), Medium);
}

#[test]
fn the_exact_colour_scores_its_weight_and_farther_ones_score_less() {
    let query = query(&[RED], Broad);
    let exact = score(&query, &card(&[RED])).unwrap();
    assert_eq!(exact, 200.0 / 255.0);
    let near = score(&query, &card(&[[226, 60, 60]])).unwrap();
    assert!(near < exact && near > 0.0);
    assert_eq!(score(&query, &card(&[[40, 70, 210]])), None);
    assert_eq!(score(&query, &ImagePalette::COLOURLESS), None);
}

#[test]
fn every_colour_finds_itself_at_every_tolerance() {
    let near_grey = [
        [120, 128, 140],
        [140, 128, 120],
        [200, 204, 210],
        [30, 34, 40],
    ];
    let spread =
        (0..32 * 32 * 32).map(|n: u32| [n >> 10, n >> 5 & 31, n & 31].map(|v| (v * 8) as u8));
    for rgb in near_grey.into_iter().chain(spread) {
        for level in LEVELS {
            assert_eq!(
                score(&query(&[rgb], level), &card(&[rgb])),
                Some(200.0 / 255.0),
                "{rgb:?} {level:?}"
            );
        }
    }
}

#[test]
fn a_wider_tolerance_finds_everything_a_narrower_one_does() {
    let levels = [0u8, 48, 96, 144, 192, 255];
    let all: Vec<[u8; 3]> = levels
        .iter()
        .flat_map(|&r| levels.iter().flat_map(move |&g| levels.map(|b| [r, g, b])))
        .collect();
    let mut found = [0; 3];
    for &wanted in &all {
        for &on in &all {
            let hits = LEVELS.map(|level| finds(&[wanted], level, &[on]));
            assert!(hits.is_sorted(), "{wanted:?} {on:?} {hits:?}");
            for (n, hit) in found.iter_mut().zip(hits) {
                *n += usize::from(hit);
            }
        }
    }
    assert!(found[0] < found[1] && found[1] < found[2], "{found:?}");
}

#[test]
fn greys_never_stand_in_for_a_colour() {
    // 黑白灰、偏冷的灰底、旧纸。
    let line_art = [
        WHITE,
        BLACK,
        [128; 3],
        [200, 204, 210],
        [120, 124, 132],
        [242, 238, 228],
    ];
    for wanted in [
        RED,
        NAVY,
        [134, 151, 200],
        [244, 169, 189],
        [90, 110, 90],
        [250, 220, 200],
        [60, 30, 20],
    ] {
        for level in LEVELS {
            for grey in line_art {
                assert!(
                    !finds(&[wanted], level, &[grey]),
                    "{wanted:?} {grey:?} {level:?}"
                );
            }
        }
    }
}

#[test]
fn a_tinted_ground_is_not_grey() {
    for level in LEVELS {
        assert!(finds(&[[128; 3]], level, &[[130, 130, 132]]));
        for tinted in [[110, 125, 160], [170, 128, 95], [244, 225, 180]] {
            assert!(!finds(&[[128; 3]], level, &[tinted]), "{tinted:?}");
            assert!(!finds(&[WHITE], level, &[tinted]), "{tinted:?}");
        }
        // 略微偏色的灰只有最宽的一档才算灰。
        for slight in [[120, 128, 150], [150, 128, 110]] {
            assert!(level == Broad || !finds(&[[128; 3]], level, &[slight]));
        }
        assert!(!finds(&[WHITE], level, &[[200; 3]]));
        assert!(!finds(&[BLACK], level, &[[90; 3]]));
    }
}

#[test]
fn dark_blue_and_pure_black_are_told_apart() {
    for level in LEVELS {
        assert!(!finds(&[NAVY], level, &[BLACK]));
        assert!(!finds(&[NAVY], level, &[[24; 3]]));
        assert!(!finds(&[BLACK], level, &[NAVY]));
        // 暗蓝、暗红、暗绿也互不相混。
        for (wanted, on) in [(NAVY, [72, 16, 24]), (NAVY, [14, 50, 24])] {
            assert!(!finds(&[wanted], level, &[on]), "{wanted:?} {on:?}");
            assert!(!finds(&[on], level, &[wanted]), "{wanted:?} {on:?}");
        }
    }
    assert!(finds(&[NAVY], Medium, &[[20, 28, 80]]));
    // 找黑色时，墨线的近黑也算。
    assert!(finds(&[BLACK], Medium, &[[26, 26, 30]]));
}

#[test]
fn colours_the_artist_calls_the_same_are_found_and_others_are_not() {
    for (wanted, on) in [
        (RED, [190, 30, 45]),
        ([43, 143, 214], [60, 150, 205]),
        ([240, 200, 60], [245, 210, 90]),
        ([244, 169, 189], [240, 180, 195]),
        ([30, 160, 60], [50, 170, 80]),
    ] {
        assert!(finds(&[wanted], Medium, &[on]), "{wanted:?} {on:?}");
    }
    for (wanted, on) in [
        (RED, [240, 140, 40]),
        (RED, [244, 169, 189]),
        ([43, 143, 214], [130, 80, 200]),
        ([43, 143, 214], [30, 160, 60]),
        ([240, 200, 60], [240, 140, 40]),
        ([244, 169, 189], [250, 220, 200]),
    ] {
        assert!(!finds(&[wanted], Medium, &[on]), "{wanted:?} {on:?}");
    }
}

#[test]
fn every_colour_needs_a_slot_of_its_own() {
    for level in LEVELS {
        assert!(finds(&[RED, BLACK], level, &[WHITE, RED, BLACK]));
        assert!(!finds(&[RED, BLACK], level, &[WHITE, RED]));
        assert!(!finds(&[RED, BLACK], level, &[WHITE, BLACK]));
        assert!(finds(&[RED, BLACK, WHITE], level, &[WHITE, RED, BLACK]));
        assert!(!finds(&[RED, BLACK, NAVY], level, &[WHITE, RED, BLACK]));
    }
}

#[test]
fn two_wanted_colours_cannot_share_one_slot() {
    // 夹在中间的灰对两种查找颜色都够近。
    let wanted = [[110; 3], [146; 3]];
    let between = [128; 3];
    for one in wanted {
        assert!(finds(&[one], Broad, &[between]));
    }
    assert!(!finds(&wanted, Broad, &[between, RED]));
    assert!(finds(&wanted, Broad, &[between, [150; 3]]));
}

#[test]
fn slots_are_shared_out_so_that_every_colour_finds_one() {
    // 128 对两种都行而且离 110 最近，100 只对 110 行：先到先得会让 146 落空。
    let wanted = [[110; 3], [146; 3]];
    let on = card(&[[116; 3], [86; 3]]);
    let query = query(&wanted, Broad);
    let first = Target::new(wanted[0], Broad);
    let second = Target::new(wanted[1], Broad);
    let lab = |v: u8| Oklab::from_rgb([v; 3]);
    assert!(first.fit(lab(116)) > first.fit(lab(86)));
    assert!(first.fit(lab(86)) > 0.0 && second.fit(lab(116)) > 0.0);
    assert_eq!(second.fit(lab(86)), 0.0);
    assert!(score(&query, &on).is_some());
}

#[test]
fn slots_left_out_of_the_search_are_never_matched() {
    let mut palette = card(&[WHITE, [128; 3]]);
    if let Some(slot) = &mut palette.slots[1] {
        slot.searchable = false;
    }
    assert_eq!(score(&query(&[[128; 3]], Broad), &palette), None);
    assert_eq!(score(&query(&[[128; 3], WHITE], Broad), &palette), None);
}

struct Random(u32);

impl Random {
    fn next(&mut self, below: u32) -> u32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 12) % below
    }

    /// 集中在少数几种颜色附近，几种查找颜色才常常争同一槽。
    fn rgb(&mut self) -> [u8; 3] {
        let base = [RED, BLACK, NAVY, WHITE, [128; 3], [150; 3], [110; 3]][self.next(7) as usize];
        base.map(|v| {
            v.saturating_add(self.next(40) as u8)
                .saturating_sub(self.next(40) as u8)
        })
    }

    fn palette(&mut self) -> ImagePalette {
        let mut palette = ImagePalette::COLOURLESS;
        let filled = self.next(MAIN as u32 + 1) as usize;
        for i in (0..filled).chain((self.next(2) == 1).then_some(MAIN)) {
            palette.slots[i] = Some(PaletteSlot {
                rgb: self.rgb(),
                area: 1,
                share: 1,
                weight: 1 + self.next(255) as u8,
                kind: SlotKind::Subject,
                searchable: self.next(8) != 0,
            });
        }
        palette
    }
}

#[test]
fn scanning_rows_gives_exactly_the_single_image_scores() {
    let mut random = Random(20_261_228);
    let palettes: Vec<ImagePalette> = (0..1000).map(|_| random.palette()).collect();
    let rows: Vec<CompactPaletteRow> = palettes.iter().map(CompactPaletteRow::from).collect();
    let mut found = [0; SLOTS];
    for _ in 0..120 {
        let wanted: Vec<[u8; 3]> = (0..=random.next(4)).map(|_| random.rgb()).collect();
        for level in LEVELS {
            let query = query(&wanted, level);
            let single: Vec<(usize, u32)> = palettes
                .iter()
                .enumerate()
                .filter_map(|(i, p)| Some((i, query.score(p)?.to_bits())))
                .collect();
            let scanned: Vec<(usize, u32)> =
                query.scan(&rows).map(|(i, s)| (i, s.to_bits())).collect();
            assert_eq!(single, scanned, "{query:?}");
            found[query.colors().len() - 1] += single.len();
        }
    }
    // 一到四种颜色都确实有找到的，比较才有意义。
    assert!(found[..4].iter().all(|&n| n > 50), "{found:?}");
}

/// 取色之后每一对 8 位颜色都从同一个定点值评分：正好落在门槛两侧的也不会一处找到、一处找不到。
#[test]
fn colours_around_the_edge_of_the_reach_agree_too() {
    let mut edges = 0;
    for level in LEVELS {
        for wanted in [RED, BLACK, NAVY, [128; 3]] {
            let query = query(&[wanted], level);
            let mut last = None;
            for step in 0..=255u8 {
                let on = card(&[wanted.map(|v| v.saturating_add(step))]);
                let hit = score(&query, &on).is_some();
                edges += usize::from(last.is_some_and(|last| last != hit));
                last = Some(hit);
            }
        }
    }
    assert!(edges >= 12, "{edges}");
}

#[test]
fn a_row_takes_44_bytes() {
    assert_eq!(size_of::<CompactPaletteRow>(), 44);
}
