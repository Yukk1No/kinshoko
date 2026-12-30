use super::super::{MAIN, PaletteSlot, SlotKind, WHOLE};
use super::*;
use ColorTolerance::{Broad, Medium, Tight};

const RED: [u8; 3] = [214, 38, 46];
const BLACK: [u8; 3] = [0; 3];
const NAVY: [u8; 3] = [16, 24, 72];
const WHITE: [u8; 3] = [255; 3];
const LEVELS: [ColorTolerance; 3] = [Tight, Medium, Broad];

/// 每种颜色一样多、权重相同的色卡。除不尽的零头归第一槽，第六种颜色是点缀色。
fn card(colors: &[[u8; 3]]) -> ImagePalette {
    let mut palette = ImagePalette::COLOURLESS;
    let part = WHOLE / colors.len() as u16;
    let rest = WHOLE % colors.len() as u16;
    for (i, (place, &rgb)) in palette.slots.iter_mut().zip(colors).enumerate() {
        let part = if i == 0 { part + rest } else { part };
        *place = Some(PaletteSlot {
            rgb,
            area: part,
            share: part,
            weight: 200,
            kind: if i == MAIN {
                SlotKind::Accent
            } else {
                SlotKind::Subject
            },
            searchable: true,
        });
    }
    palette
}

/// 经 48 字节存储往返一次。夹具不是合法色卡时在这里失败。
#[track_caller]
fn stored(palette: &ImagePalette) -> ImagePalette {
    let restored = ImagePalette::decode(&palette.encode()).unwrap();
    assert_eq!(restored, *palette);
    restored
}

fn query(colors: &[[u8; 3]], tolerance: ColorTolerance) -> ColorQuery {
    ColorQuery::new(colors, tolerance).unwrap()
}

/// 色卡先经存储往返，再单张评分，顺带核对成批扫描给出同样的结果。
#[track_caller]
fn score(query: &ColorQuery, palette: &ImagePalette) -> Option<f32> {
    let palette = &stored(palette);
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
fn a_row_takes_80_bytes() {
    assert_eq!(size_of::<CompactPaletteRow>(), 80);
}

#[test]
fn grouped_validates_the_two_trays_together() {
    assert_eq!(
        ColorQuery::grouped(&[], &[], Medium),
        Err(ColorQueryError::Empty)
    );
    let all = [RED, BLACK, WHITE];
    let any = [NAVY, [30, 160, 60], [240, 190, 30], [20, 190, 200]];
    assert_eq!(
        ColorQuery::grouped(&all, &any, Medium),
        Err(ColorQueryError::TooMany { given: 7, limit: 6 })
    );
    let six = ColorQuery::grouped(&all, &any[..3], Medium).unwrap();
    assert_eq!(six.colors().len(), 6);
    assert_eq!(six.tolerance(), Medium);
    assert_eq!(
        ColorQuery::grouped(&[WHITE, BLACK, RED], &[any[2], NAVY, any[1]], Medium),
        Ok(six.clone())
    );
    assert_ne!(ColorQuery::grouped(&all, &any[..3], Tight), Ok(six));
    assert_ne!(
        ColorQuery::grouped(&[RED], &[], Medium),
        ColorQuery::grouped(&[], &[RED], Medium)
    );
    assert_eq!(
        ColorQuery::grouped(&[RED; 6], &[RED], Medium),
        Err(ColorQueryError::TooMany { given: 7, limit: 6 })
    );
    assert_eq!(
        ColorQuery::grouped(&[RED; 2], &[RED], Medium)
            .unwrap()
            .colors(),
        [RED; 3]
    );
}

fn grouped(all: &[[u8; 3]], any: &[[u8; 3]], tolerance: ColorTolerance) -> ColorQuery {
    ColorQuery::grouped(all, any, tolerance).unwrap()
}

// 固定配色比例和原评分权重，只改变画面上的面积。
fn areas(parts: &[([u8; 3], u16)]) -> ImagePalette {
    let mut on = card(&parts.iter().map(|p| p.0).collect::<Vec<_>>());
    for (slot, &(_, area)) in on.slots.iter_mut().flatten().zip(parts) {
        slot.area = area;
    }
    on
}

#[test]
fn grouped_single_uses_searchable_area_and_the_vivid_cutoff() {
    let q = grouped(&[RED], &[], Tight);
    let mut on = areas(&[(RED, 49), (WHITE, 4046)]);
    assert_eq!(score(&q, &on), None);
    on = areas(&[(RED, 50), (WHITE, 4045)]);
    assert_eq!(score(&q, &on), Some((50.0_f32 / 4095.0).sqrt()));
    on.slots[0].as_mut().unwrap().searchable = false;
    assert_eq!(score(&q, &on), None);
    assert_eq!(score(&q, &ImagePalette::COLOURLESS), None);
    assert_eq!(
        score(&q, &areas(&[(RED, 30), ([190, 30, 45], 20), (WHITE, 4045)])),
        Some((50.0_f32 / 4095.0).sqrt())
    );
}

const MUTED_PINK: [u8; 3] = [201, 163, 167];

#[test]
fn grouped_band_of_the_query_sets_the_minimum_area() {
    for (rgb, first) in [
        ([206, 180, 180], 287), // C = .0299957
        ([216, 190, 194], 144), // C = .0300304
        ([220, 166, 180], 144), // C = .0659971
        ([230, 176, 192], 50),  // C = .0660034
        (BLACK, 287),
        (MUTED_PINK, 144),
        (RED, 50),
    ] {
        let q = grouped(&[rgb], &[], Tight);
        let hit = |area| score(&q, &areas(&[(rgb, area), (WHITE, WHOLE - area)]));
        assert_eq!(hit(first - 1), None, "{rgb:?}");
        assert_eq!(
            hit(first),
            Some((f64::from(first) / 4095.0).sqrt() as f32),
            "{rgb:?}"
        );
    }
}

fn reaches(wanted: [u8; 3], on: [u8; 3], tolerance: ColorTolerance) -> bool {
    let query = grouped(&[wanted], &[], tolerance);
    let palette = card(&[on]);
    let expected = score(&query, &palette).is_some();
    assert_eq!(
        query.indexed_count(&[(&palette).into()], &Default::default()),
        usize::from(expected)
    );
    expected
}

#[test]
fn grouped_greys_use_ten_lightness_steps_and_exclude_tints() {
    for (level, last, next) in [(Tight, 27, 28), (Medium, 40, 50), (Broad, 90, 96)] {
        assert!(reaches(BLACK, [last; 3], level));
        assert!(!reaches(BLACK, [next; 3], level));
        assert!(!reaches(WHITE, MUTED_PINK, level));
    }
    assert!(reaches(WHITE, [230; 3], Tight));
    assert!(!reaches(WHITE, [220; 3], Tight));
    assert!(reaches(WHITE, [146; 3], Broad));
    assert!(!reaches(WHITE, [140; 3], Broad));
    assert!(reaches([190; 3], [206, 180, 180], Tight));
    assert!(!reaches([190; 3], [216, 190, 194], Broad));
}

#[test]
fn grouped_rectangles_wrap_hue_and_keep_the_lightness_corners() {
    // 每对 RGB 分别紧挨原型色相或明度框的内外两侧。
    for (level, inside, outside) in [
        (Tight, [170, 88, 102], [212, 18, 86]),
        (Medium, [182, 88, 8], [236, 72, 140]),
        (Broad, [196, 30, 138], [184, 10, 128]),
        (Tight, [210, 114, 98], [176, 0, 26]),
        (Medium, [132, 14, 44], [116, 46, 26]),
    ] {
        assert!(reaches(RED, inside, level), "{inside:?}");
        assert!(!reaches(RED, outside, level), "{outside:?}");
    }
    assert!(reaches([230, 62, 120], [230, 62, 136], Tight));
    assert!(reaches(RED, [168, 124, 118], Tight));
    assert!(!reaches(RED, [158, 114, 118], Medium));
    assert!(reaches(RED, MUTED_PINK, Broad));
    assert!(!reaches(RED, [206, 180, 180], Broad));
}

#[test]
fn grouped_hue_edges_need_the_full_channel_precision() {
    // 两色色相差 15.0000018 度，刚过 Tight 的 15 度。降低换算的中间精度就会误命中。
    let (a, b) = ([170, 88, 102], [176, 92, 86]);
    assert!(!reaches(a, b, Tight));
    assert!(!reaches(b, a, Tight));
    // 14.9999945 度，仍在框内。
    assert!(reaches(a, RED, Tight));
    assert!(reaches(RED, a, Tight));
}

#[test]
fn grouped_muted_ranges_expand_hue_but_keep_chroma_limits() {
    for (level, inside, outside) in [
        (Tight, [210, 156, 146], [190, 156, 170]),
        (Medium, [202, 162, 190], [224, 174, 152]),
        (Broad, [176, 146, 122], [178, 148, 124]),
        (Tight, [200, 134, 144], [248, 178, 180]),
    ] {
        assert!(reaches(MUTED_PINK, inside, level), "{inside:?}");
        assert!(!reaches(MUTED_PINK, outside, level), "{outside:?}");
    }
    assert!(reaches(MUTED_PINK, RED, Broad));
    assert!(!reaches(MUTED_PINK, [206, 180, 180], Broad));
    assert!(!reaches(MUTED_PINK, [148, 133, 159], Medium));
}

#[test]
fn grouped_any_uses_the_best_sum_and_can_share_with_all() {
    let on = areas(&[(RED, 30), ([190, 30, 45], 20), (NAVY, 400), (WHITE, 3645)]);
    let any = grouped(&[], &[RED, NAVY, BLACK], Tight);
    assert_eq!(score(&any, &on), Some((400.0_f32 / 4095.0).sqrt()));
    assert_eq!(
        score(&grouped(&[WHITE], &[BLACK, RED], Tight), &on),
        Some(((3645.0_f64 / 4095.0).sqrt() * (50.0_f64 / 4095.0).sqrt()) as f32)
    );
    assert_eq!(
        score(&grouped(&[RED], &[RED], Tight), &on),
        Some(50.0 / 4095.0)
    );
    assert_eq!(score(&grouped(&[WHITE], &[BLACK], Tight), &on), None);
    assert_eq!(score(&grouped(&[BLACK], &[WHITE, NAVY], Tight), &on), None);
}

#[test]
fn grouped_all_needs_distinct_slots_above_each_colours_minimum() {
    let q = grouped(&[RED, RED], &[], Tight);
    assert_eq!(score(&q, &card(&[RED, WHITE])), None);
    let near = [190, 30, 45];
    for units in [41, 49, 50] {
        let on = areas(&[(RED, 1638), (near, units), (WHITE, 2457 - units)]);
        let expected = (units == 50).then_some((50.0_f64 / 4095.0).sqrt() as f32);
        assert_eq!(score(&q, &on), expected);
    }
}

#[test]
fn grouped_all_reassigns_a_shared_slot_and_scores_the_best_feasible_minimum() {
    let a = [170, 88, 102]; // h=10.340245，红色 25.340240 刚好在框内。
    let only_a = [192, 60, 117]; // h=357.873
    let q = grouped(&[a, RED], &[], Tight);
    for units in [41, 49, 50, 700] {
        let on = areas(&[(RED, 1638), (only_a, units), (WHITE, 2457 - units)]);
        let expected = (units >= 50).then(|| (f64::from(units) / 4095.0).sqrt() as f32);
        assert_eq!(score(&q, &on), expected, "{units}");
    }
    let better = areas(&[(only_a, 60), (RED, 1638), (a, 800), (WHITE, 1597)]);
    assert_eq!(score(&q, &better), Some((800.0_f64 / 4095.0).sqrt() as f32));
    let both = grouped(&[RED, a], &[WHITE, RED], Tight);
    assert_eq!(
        score(&both, &better),
        Some(((800.0_f64 / 4095.0).sqrt() * (2438.0_f64 / 4095.0).sqrt()) as f32)
    );
}

#[test]
fn grouped_scores_match_every_assignment_on_small_grey_cards() {
    // 手算过的明度格。按查找颜色逐项枚举不同槽，不使用生产的位集或色带判断。
    const GREYS: [(u8, u8); 4] = [(86, 3), (110, 4), (128, 5), (180, 7)];
    fn enumerate(wanted: &[u8], free: &[(u8, u16)], width: u8) -> Option<u16> {
        let Some((&step, rest)) = wanted.split_first() else {
            return Some(4095);
        };
        let mut best = None;
        for (i, &(on, area)) in free.iter().enumerate() {
            if step.abs_diff(on) > width || area < 287 {
                continue;
            }
            let mut other = free.to_vec();
            other.remove(i);
            if let Some(next) = enumerate(rest, &other, width) {
                best = best.max(Some(next.min(area)));
            }
        }
        best
    }
    for units in [
        [286, 287, 1000, 2522],
        [1200, 700, 1700, 495],
        [800, 595, 200, 2500],
    ] {
        let parts = std::array::from_fn::<_, 4, _>(|i| ([GREYS[i].0; 3], units[i]));
        let on = areas(&parts);
        let slots = std::array::from_fn::<_, 4, _>(|i| (GREYS[i].1, units[i]));
        for n in 2..=4 {
            for mut pattern in 0..4_usize.pow(n) {
                let picks: Vec<_> = (0..n)
                    .map(|_| {
                        let choice = GREYS[pattern % 4];
                        pattern /= 4;
                        choice
                    })
                    .collect();
                let rgb: Vec<_> = picks.iter().map(|&(v, _)| [v; 3]).collect();
                let steps: Vec<_> = picks.iter().map(|&(_, s)| s).collect();
                for (level, width) in [(Tight, 0), (Medium, 1), (Broad, 3)] {
                    let expected = enumerate(&steps, &slots, width)
                        .map(|u| (f64::from(u) / 4095.0).sqrt() as f32);
                    assert_eq!(
                        score(&grouped(&rgb, &[], level), &on),
                        expected,
                        "{steps:?} {units:?} {level:?}"
                    );
                }
            }
        }
    }
}

#[test]
fn grouped_scan_keeps_page_identity_and_stable_ties() {
    let q = grouped(&[RED, NAVY], &[], Medium);
    let tied = areas(&[(RED, 700), (NAVY, 500), (WHITE, 2895)]);
    let cards = [
        card(&[RED]),
        tied,
        card(&[NAVY]),
        card(&[RED, NAVY]),
        areas(&[(NAVY, 500), (RED, 1200), (WHITE, 2395)]),
    ]
    .map(|on| stored(&on));
    let rows = cards.each_ref().map(CompactPaletteRow::from);
    let mut hits: Vec<_> = q.scan(&rows).collect();
    assert_eq!(hits.iter().map(|p| p.0).collect::<Vec<_>>(), [1, 3, 4]);
    assert_eq!(hits[0].1.to_bits(), hits[2].1.to_bits());
    assert_eq!(hits, q.scan(&rows).collect::<Vec<_>>());
    hits.sort_by(|a, b| b.1.total_cmp(&a.1));
    assert_eq!(hits.iter().map(|p| p.0).collect::<Vec<_>>(), [3, 1, 4]);
}

#[test]
fn grouped_uses_the_sixth_accent_only_if_it_meets_its_own_floor() {
    let rgb = [BLACK, WHITE, [128; 3], NAVY, [30, 160, 60], RED];
    let q = grouped(&rgb, &[], Tight);
    for accent in [49, 50] {
        let on = areas(&[
            (BLACK, 1645 - accent),
            (WHITE, 900),
            ([128; 3], 700),
            (NAVY, 500),
            ([30, 160, 60], 350),
            (RED, accent),
        ]);
        assert_eq!(
            score(&q, &on),
            (accent == 50).then_some((50.0_f64 / 4095.0).sqrt() as f32)
        );
    }
}

#[test]
fn grouped_scan_agrees_with_exact_scores_across_rgb_and_area_boundaries() {
    let mut random = Random(0xe531_648f);
    let mut rgb = || std::array::from_fn(|_| random.next(256) as u8);
    let cards: Vec<_> = (0..600)
        .map(|i| {
            let mut on = areas(&[(rgb(), 50), (rgb(), 144), (rgb(), 287), (rgb(), 3614)]);
            on.slots[i % 4].as_mut().unwrap().searchable = false;
            stored(&on)
        })
        .collect();
    let rows: Vec<_> = cards.iter().map(CompactPaletteRow::from).collect();
    for level in LEVELS {
        for wanted in [
            RED,
            MUTED_PINK,
            [128; 3],
            NAVY,
            [230, 62, 136],
            rgb(),
            rgb(),
        ] {
            let q = grouped(&[wanted], &[], level);
            let expected: Vec<_> = cards
                .iter()
                .enumerate()
                .filter_map(|(i, on)| Some((i, q.score(on)?.to_bits())))
                .collect();
            let got: Vec<_> = q.scan(&rows).map(|(i, s)| (i, s.to_bits())).collect();
            assert_eq!(got, expected);
        }
    }
}

#[test]
fn grouped_family_keeps_each_query_floor_when_bands_overlap() {
    // 同色系的两槽都在两个框里，灰调那一项依然要独占至少 144。
    let q = grouped(&[RED, MUTED_PINK], &[], Broad);
    for amount in [143, 144] {
        let on = areas(&[
            (RED, amount),
            (MUTED_PINK, 50),
            (WHITE, WHOLE - amount - 50),
        ]);
        assert_eq!(
            score(&q, &on),
            (amount == 144).then_some((50.0_f64 / 4095.0).sqrt() as f32)
        );
        assert_eq!(
            score(&grouped(&[], &[MUTED_PINK], Broad), &on),
            Some((f64::from(amount + 50) / 4095.0).sqrt() as f32)
        );
    }
}

#[test]
fn legacy_exact_match_keeps_the_original_channel_precision() {
    // 直接把同表的 f64 线性值转成 f32 时，这个蓝色的定点 a 会从 -113 变成 -112。
    let blue = [0, 8, 65];
    let on = card(&[blue]);
    for level in LEVELS {
        assert_eq!(score(&query(&[blue], level), &on), Some(200.0 / 255.0));
    }
}

#[test]
fn indexed_colors_match_every_scan_hit_and_score() {
    let rows: Vec<_> = (0..4096u32)
        .map(|i| {
            let rgb = |n: u32| {
                [
                    (n % 16 * 17) as u8,
                    (n / 16 % 16 * 17) as u8,
                    (n / 256 % 16 * 17) as u8,
                ]
            };
            CompactPaletteRow::from(&card(&[rgb(i), rgb(i * 37), rgb(i * 101)]))
        })
        .collect();
    let index = std::sync::OnceLock::new();
    let mut scored = 0;
    let mut full = 0;
    for level in LEVELS {
        for target in [
            RED,
            NAVY,
            WHITE,
            BLACK,
            [255, 0, 135],
            [137, 105, 107],
            [121, 123, 143],
        ] {
            for (all, any) in [
                (vec![target], vec![]),
                (vec![], vec![target, RED]),
                (vec![target, RED], vec![NAVY]),
                (vec![target, target], vec![]),
            ] {
                let q = ColorQuery::grouped(&all, &any, level).unwrap();
                let candidates = q.candidates(&rows, &index);
                if level == Broad || [WHITE, BLACK].contains(&target) {
                    assert!(candidates.is_none());
                }
                let actual: Vec<_> = rows
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| {
                        candidates
                            .as_ref()
                            .is_none_or(|bits| bits[i / 64] & (1 << (i % 64)) != 0)
                    })
                    .filter_map(|(i, row)| {
                        scored += 1;
                        Some((i, q.plan.score(row)?))
                    })
                    .collect();
                assert_eq!(actual, q.scan(&rows).collect::<Vec<_>>());
                assert_eq!(q.indexed_count(&rows, &index), actual.len());
                full += rows.len();
            }
        }
    }
    eprintln!("colors scored {scored}/{full}");
    assert!(scored < full);
}

#[test]
fn single_target_uses_best_searchable_weight_and_keeps_input_ties() {
    let mut palette = card(&[RED, RED, RED]);
    let [first, second, third, ..] = &mut palette.slots;
    first.as_mut().unwrap().searchable = false;
    second.as_mut().unwrap().weight = 50;
    third.as_mut().unwrap().weight = 151;
    let query = query(&[RED], Tight);
    let best = score(&query, &palette).unwrap();
    assert_eq!(best, 151.0 / 255.0);
    let rows = [
        (&palette).into(),
        (&card(&[BLACK])).into(),
        (&palette).into(),
    ];
    assert_eq!(
        query.scan(&rows).collect::<Vec<_>>(),
        [(0, best), (2, best)]
    );
}
