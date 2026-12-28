//! 分组查询用原始 OKLab 明度 L。取色与旧距离用的 L_r 会改变十格的边界。
use std::sync::LazyLock;

use super::super::{SLOTS, WHOLE};
use super::{ColorTolerance, CompactPaletteRow};

const GREY: f64 = 0.03;
const MUTED: f64 = 0.066;
pub(super) const UNBINNED: u8 = 255;

// 0..=9 是灰阶，其余 240 格每格 1.5 度。只用来排除，不用格心判定命中。
pub(super) fn bin(rgb: [u8; 3]) -> u8 {
    let on = Lch::from_rgb(rgb);
    if on.c < GREY {
        on.step()
    } else {
        10 + (on.h / 1.5) as u8
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Lch {
    l: f64,
    c: f64,
    h: f64,
}

impl Lch {
    // 48 字节色卡已经是 sRGB。以原型的精度换算，不再舍入到样图的小数位。
    fn from_rgb(rgb: [u8; 3]) -> Self {
        static LINEAR: LazyLock<[f64; 256]> = LazyLock::new(|| {
            std::array::from_fn(|i| {
                let v = i as f64 / 255.0;
                if v <= 0.04045 {
                    v / 12.92
                } else {
                    ((v + 0.055) / 1.055).powf(2.4)
                }
            })
        });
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

    fn step(self) -> u8 {
        ((116.0 * self.l - 16.0) / 10.0).floor().clamp(0.0, 9.0) as u8
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Reach {
    centre: Lch,
    dh: f64,
    dl: f64,
    steps: u8,
    least: u16,
}

impl Reach {
    pub(super) fn new(rgb: [u8; 3], tolerance: ColorTolerance) -> Self {
        let centre = Lch::from_rgb(rgb);
        let (dh, dl, steps) = match tolerance {
            ColorTolerance::Tight => (15.0, 0.09, 0),
            ColorTolerance::Medium => (26.0, 0.17, 1),
            ColorTolerance::Broad => (38.0, 1.0, 3),
        };
        let least = if centre.c < GREY {
            287
        } else if centre.c < MUTED {
            144
        } else {
            50
        };
        let dh = if centre.c < MUTED { dh * 1.3 } else { dh };
        Self {
            centre,
            dh,
            dl,
            steps,
            least,
        }
    }

    fn possible(&self, bin: u8) -> bool {
        if bin == UNBINNED {
            return true;
        }
        if bin < 10 {
            return self.centre.c < GREY;
        }
        let d = (f64::from(bin - 10) * 1.5 + 0.75 - self.centre.h).abs();
        self.centre.c >= GREY && d.min(360.0 - d) <= self.dh + 0.75
    }

    fn contains(&self, on: Lch) -> bool {
        if self.centre.c < GREY {
            return on.c < GREY && on.step().abs_diff(self.centre.step()) <= self.steps;
        }
        if on.c < GREY
            || (self.dl < 1.0
                && if self.centre.c < MUTED {
                    on.c >= 0.082
                } else {
                    on.c < 0.056
                })
        {
            return false;
        }
        let d = (on.h - self.centre.h).abs();
        d.min(360.0 - d) <= self.dh && (on.l - self.centre.l).abs() <= self.dl
    }
}

pub(super) fn score(ranges: &[Reach], all: usize, row: &CompactPaletteRow) -> Option<f32> {
    if (row.searchable.count_ones() as usize) < all {
        return None;
    }
    let mut amounts = [0_u16; SLOTS];
    let mut best = [0_u16; 1 << SLOTS];
    best[0] = WHOLE;
    let full = (1 << all) - 1;
    for (i, &rgb) in row.rgb.iter().enumerate() {
        if row.searchable & (1 << i) == 0 {
            continue;
        }
        let mut on = None;
        let area = row.area[i];
        let mut eligible = 0_usize;
        for (j, range) in ranges.iter().enumerate() {
            if !range.possible(row.bins[i])
                || !range.contains(*on.get_or_insert_with(|| Lch::from_rgb(rgb)))
            {
                continue;
            }
            if all > 1 && j < all {
                if area >= range.least {
                    eligible |= 1 << j;
                }
            } else {
                amounts[j] += area;
            }
        }
        if eligible != 0 {
            // best[集合] 记录已处理的槽覆盖这组必选色时，最小面积的最大值。
            // 倒序更新使当前槽只能用一次。保留所有可行子集，后来的槽仍能改变分法。
            for used in (0..full).rev() {
                if best[used] == 0 {
                    continue;
                }
                let mut free = eligible & !used;
                while free != 0 {
                    let next = used | (1 << free.trailing_zeros());
                    best[next] = best[next].max(best[used].min(area));
                    free &= free - 1;
                }
            }
        }
    }
    let amount = |i: usize| (amounts[i] >= ranges[i].least).then_some(amounts[i]);
    let must = match all {
        0 => WHOLE,
        1 => amount(0)?,
        _ if best[full] == 0 => return None,
        _ => best[full],
    };
    let either = if all == ranges.len() {
        WHOLE
    } else {
        (all..ranges.len()).filter_map(amount).max()?
    };
    Some(((f64::from(must) * f64::from(either)).sqrt() / f64::from(WHOLE)) as f32)
}
