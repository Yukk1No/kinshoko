//! 分组查询用原始 OKLab 明度 L。取色与旧距离用的 L_r 会改变十格的边界。
use std::ops::Range;

use super::super::{SLOTS, WHOLE};
use super::{ColorTolerance, CompactPaletteRow};

// 分组用 f64；从取色的 f32 表转换会改变边界。
static LINEAR: std::sync::LazyLock<[f64; 256]> = std::sync::LazyLock::new(|| {
    std::array::from_fn(|i| {
        let v = i as f64 / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    })
});

pub(super) const GREY: f64 = 0.03;
const MUTED: f64 = 0.066;
const VIVID_MIN: f64 = 0.056;
const MUTED_END: f64 = 0.082;

// 批扫每槽共 12 位提示。十个灰阶，或三段色度各 80 格色相，另用面积的空余 4 位记明度。
// 色度分界与色框完全一致。只有色相、明度的边界格需要回到原色精算。
const HUES: usize = 80;
const DEGREES: f64 = 360.0 / HUES as f64;
const LIGHTS: usize = 16;
const BINS: usize = 10 + 3 * HUES;
pub(super) const UNBINNED: u8 = 255;

pub(super) fn bin(rgb: [u8; 3], area: u16) -> (u8, u16) {
    let on = Lch::from_rgb(rgb);
    if on.c < GREY {
        return (on.step(), area);
    }
    let band = usize::from(on.c >= VIVID_MIN) + usize::from(on.c >= MUTED_END);
    let hue = ((on.h / DEGREES) as usize).min(HUES - 1);
    let light = ((on.l * LIGHTS as f64) as u16).min(LIGHTS as u16 - 1);
    ((10 + band * HUES + hue) as u8, area | (light << 12))
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Lch {
    l: f64,
    pub(super) c: f64,
    pub(super) h: f64,
}

impl Lch {
    // 48 字节色卡已经是 sRGB。以原型的精度换算，不再舍入到样图的小数位。
    pub(super) fn from_rgb(rgb: [u8; 3]) -> Self {
        let [r, g, b] = rgb.map(|v| LINEAR[usize::from(v)]);
        let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
        let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
        let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
        let a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
        let b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
        Self {
            l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            c: a.hypot(b),
            h: b.atan2(a).to_degrees().rem_euclid(360.0),
        }
    }

    pub(super) fn step(self) -> u8 {
        ((116.0 * self.l - 16.0) / 10.0).floor().clamp(0.0, 9.0) as u8
    }
}

// 两个方向都完全落在框内才能直接命中。有一个方向在框外就能排除。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Coverage {
    Outside,
    Edge,
    Inside,
}

fn coverage(gap: f64, limit: f64, half_bin: f64) -> Coverage {
    if gap > limit + half_bin {
        Coverage::Outside
    } else if gap + half_bin <= limit {
        Coverage::Inside
    } else {
        Coverage::Edge
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Reach {
    centre: Lch,
    dh: f64,
    dl: f64,
    chroma: Range<f64>,
    least: u16,
    colours: [Coverage; BINS],
    lights: [Coverage; LIGHTS],
}

impl Reach {
    pub(super) fn new(rgb: [u8; 3], tolerance: ColorTolerance) -> Self {
        let centre = Lch::from_rgb(rgb);
        let (dh, dl, steps) = match tolerance {
            ColorTolerance::Tight => (15.0, 0.09, 0),
            ColorTolerance::Medium => (26.0, 0.17, 1),
            ColorTolerance::Broad => (38.0, 1.0, 3),
        };
        // 各自向上取整到 1/4095，不能先把一槽的占比四舍五入成百分数。
        let (least, dh) = if centre.c < GREY {
            (287, 0.0) // 7%
        } else if centre.c < MUTED {
            (144, dh * 1.3) // 3.5%
        } else {
            (50, dh) // 1.2%
        };
        let chroma = if tolerance == ColorTolerance::Broad {
            GREY..f64::INFINITY
        } else if centre.c < MUTED {
            GREY..MUTED_END
        } else {
            VIVID_MIN..f64::INFINITY
        };
        let mut reach = Self {
            centre,
            dh,
            dl,
            least,
            chroma,
            colours: [Coverage::Outside; BINS],
            lights: [Coverage::Inside; LIGHTS],
        };
        if centre.c < GREY {
            for step in 0..10_u8 {
                if centre.step().abs_diff(step) <= steps {
                    reach.colours[usize::from(step)] = Coverage::Inside;
                }
            }
        } else {
            for (band, c) in [GREY, VIVID_MIN, MUTED_END].into_iter().enumerate() {
                for i in 0..HUES {
                    let h = (i as f64 + 0.5) * DEGREES;
                    reach.colours[10 + band * HUES + i] = reach.hue(h, c, DEGREES / 2.0);
                }
            }
            reach.lights = std::array::from_fn(|i| {
                let mid = (i as f64 + 0.5) / LIGHTS as f64;
                reach.light(mid, 0.5 / LIGHTS as f64)
            });
        }
        reach
    }

    fn light(&self, l: f64, half_bin: f64) -> Coverage {
        coverage((self.centre.l - l).abs(), self.dl, half_bin)
    }

    fn hue(&self, h: f64, c: f64, half_bin: f64) -> Coverage {
        if !self.chroma.contains(&c) {
            return Coverage::Outside;
        }
        let d = (h - self.centre.h).abs();
        coverage(d.min(360.0 - d), self.dh, half_bin)
    }

    fn matches(&self, bin: u8, light: usize, exact: impl FnOnce() -> Lch) -> bool {
        if bin != UNBINNED {
            match self.colours[usize::from(bin)].min(self.lights[light]) {
                Coverage::Outside => return false,
                Coverage::Inside => return true,
                Coverage::Edge => (),
            }
        }
        let on = exact();
        if on.c < GREY {
            return self.colours[usize::from(on.step())] == Coverage::Inside;
        }
        self.centre.c >= GREY
            && self.light(on.l, 0.0) == Coverage::Inside
            && self.hue(on.h, on.c, 0.0) == Coverage::Inside
    }
}

pub(super) fn score(ranges: &[Reach], all: usize, row: &CompactPaletteRow) -> Option<f32> {
    if (row.searchable.count_ones() as usize) < all {
        return None;
    }
    let mut amounts = [0_u16; SLOTS];
    // 第 i 槽能占的必选色。只在必选色多于一项时使用。
    let mut eligible = [0_u8; SLOTS];
    for i in row.indices() {
        let rgb = row.rgb[i];
        let mut on = None;
        let area = row.area(i);
        let light = usize::from(row.area_light[i] >> 12);
        for (j, range) in ranges.iter().enumerate() {
            if !range.matches(row.bins[i], light, || {
                *on.get_or_insert_with(|| Lch::from_rgb(rgb))
            }) {
                continue;
            }
            if all > 1 && j < all {
                if area >= range.least {
                    eligible[i] |= 1 << j;
                }
            } else {
                amounts[j] += area;
            }
        }
    }
    let amount = |i: usize| (amounts[i] >= ranges[i].least).then_some(amounts[i]);
    let must = match all {
        0 => WHOLE,
        1 => amount(0)?,
        _ => assign(&eligible, all, row)?,
    };
    let either = if all == ranges.len() {
        WHOLE
    } else {
        (all..ranges.len()).filter_map(amount).max()?
    };
    // 两个开方因子的乘积。按整数面积算到最后，保证相同的量不受累加顺序影响。
    Some(((f64::from(must) * f64::from(either)).sqrt() / f64::from(WHOLE)) as f32)
}

/// 每项必选色各占一槽，返回所有完整分配中最大的最小面积。
fn assign(eligible: &[u8; SLOTS], all: usize, row: &CompactPaletteRow) -> Option<u16> {
    let full = (1_usize << all) - 1;
    // 大多数页有一项必选色在哪一槽都不达标，不必试分法。
    if usize::from(eligible.iter().fold(0, |any, on| any | on)) != full {
        return None;
    }
    // best[集合] 记录已处理的槽覆盖这组必选色时，最小面积的最大值。
    let mut best = [0_u16; 1 << SLOTS];
    best[0] = WHOLE;
    for (i, on) in eligible.iter().enumerate().filter(|(_, on)| **on != 0) {
        let area = row.area(i);
        // 倒序更新使当前槽只能用一次。保留所有可行子集，后来的槽仍能改变分法。
        for used in (0..full).rev() {
            if best[used] == 0 {
                continue;
            }
            let mut free = usize::from(*on) & !used;
            while free != 0 {
                let next = used | (1 << free.trailing_zeros());
                best[next] = best[next].max(best[used].min(area));
                free &= free - 1;
            }
        }
    }
    (best[full] != 0).then_some(best[full])
}

// One bit per ready row per bin. The pool owns both arrays for the same version.
type BinIndex = std::sync::OnceLock<Vec<Vec<u64>>>;

impl super::ColorQuery {
    pub(crate) fn indexed_count(&self, rows: &[CompactPaletteRow], index: &BinIndex) -> usize {
        let Some(words) = self.candidates(rows, index) else {
            return self.scan(rows).count();
        };
        let mut hits = 0;
        for (word, mut bits) in words.into_iter().enumerate() {
            while bits != 0 {
                let row = word * 64 + bits.trailing_zeros() as usize;
                hits += usize::from(self.plan.score(&rows[row]).is_some());
                bits &= bits - 1;
            }
        }
        hits
    }

    pub(super) fn candidates(
        &self,
        rows: &[CompactPaletteRow],
        index: &BinIndex,
    ) -> Option<Vec<u64>> {
        let super::Plan::Grouped { all, ranges } = &self.plan else {
            return None;
        };
        if self.tolerance == ColorTolerance::Broad || ranges.iter().any(|r| r.centre.c < GREY) {
            return None;
        }
        let words = rows.len().div_ceil(64);
        let bins = index.get_or_init(|| {
            let mut bins = vec![vec![0; words]; BINS + 1];
            for (i, row) in rows.iter().enumerate() {
                for slot in row.indices() {
                    let bin = usize::from(row.bins[slot]).min(BINS);
                    bins[bin][i / 64] |= 1 << (i % 64);
                }
            }
            bins
        });
        // Keep every edge and unbinned slot. Only score can check light, area
        // and whether overlapping required colours can occupy distinct slots.
        let mut result = vec![u64::MAX; words];
        let mut union = bins[BINS].clone();
        for (i, range) in ranges.iter().enumerate() {
            for (coverage, bin) in range.colours.iter().zip(bins) {
                if *coverage != Coverage::Outside {
                    for (word, mask) in union.iter_mut().zip(bin) {
                        *word |= mask;
                    }
                }
            }
            if i < *all || i + 1 == ranges.len() {
                for (word, mask) in result.iter_mut().zip(&union) {
                    *word &= mask;
                }
                union.copy_from_slice(&bins[BINS]);
            }
        }
        Some(result)
    }
}
