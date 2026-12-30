//! 一批色卡里各种颜色有多少张：选色区上远山的高低与十级黑白灰的浓淡。
//!
//! 颜色的换算、可搜的槽与面积都和分组查询是同一套；黑白灰的一级就是最窄一档点它找到的张数。

use super::super::{SLOTS, WHOLE};
use super::CompactPaletteRow;
use super::grouped::{GREY, Lch};

/// 色相分成这么多格。
pub const SPREAD_HUES: usize = 90;
/// 黑白灰分成这么多级。
pub const SPREAD_GREYS: usize = 10;

const DEGREES: f64 = 360.0 / SPREAD_HUES as f64;
/// 第一格从这个色相开始：红在最左，紫在最右。
const FIRST: f64 = 335.0;
/// 离一格的中心多远以内算这一格的颜色。
const REACH: f64 = 10.0;
/// 向上取整到 1/4095：彩色 8%，黑白灰 7%。
const LEAST_HUE: u16 = 328;
const LEAST_GREY: u16 = 287;

/// 每格的张数。色相第 `k` 格的中心是 `FIRST + (k + 0.5) × 4` 度；黑白灰从最深到最浅。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteSpread {
    pub hues: [u32; SPREAD_HUES],
    pub greys: [u32; SPREAD_GREYS],
}

impl PaletteSpread {
    pub fn count<'a>(rows: impl IntoIterator<Item = &'a CompactPaletteRow>) -> Self {
        let mut spread = Self {
            hues: [0; SPREAD_HUES],
            greys: [0; SPREAD_GREYS],
        };
        for row in rows {
            let mut hues = [0_u16; SPREAD_HUES];
            let mut greys = [0_u16; SPREAD_GREYS];
            for i in (0..SLOTS).filter(|i| row.searchable & (1 << i) != 0) {
                let on = Lch::from_rgb(row.rgb[i]);
                let area = row.area_light[i] & WHOLE;
                if on.c < GREY {
                    greys[usize::from(on.step())] += area;
                    continue;
                }
                // 只看这个色相附近的几格。
                let at = (on.h - FIRST).rem_euclid(360.0) / DEGREES - 0.5;
                let near = REACH / DEGREES;
                let first = (at - near).ceil() as i32;
                let last = (at + near).floor() as i32;
                for k in first..=last {
                    hues[k.rem_euclid(SPREAD_HUES as i32) as usize] += area;
                }
            }
            for (count, area) in spread.hues.iter_mut().zip(hues) {
                *count += u32::from(area >= LEAST_HUE);
            }
            for (count, area) in spread.greys.iter_mut().zip(greys) {
                *count += u32::from(area >= LEAST_GREY);
            }
        }
        spread
    }
}
