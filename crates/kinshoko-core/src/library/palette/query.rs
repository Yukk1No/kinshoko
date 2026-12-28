//! 按颜色给色卡评分。
//!
//! 每种查找颜色要在同一张图上找到自己的一槽，几种颜色不能共用一槽；少一种就不算找到。
//! 颜色的门槛分三类，都在这里、不对外：
//! - 黑白灰：亮度收得紧，只认同样没有颜色的槽，偏色的底不混进来；
//! - 彩色：色相最紧，色度其次，明暗放得最宽；槽的色度不够就不算，灰底不会冒充；
//! - 暗的彩色：色度本来就小，门槛再收紧一档，暗蓝与纯黑才分得开。

use std::fmt;

use super::oklab::Oklab;
use super::{APART, ImagePalette, PaletteSlot, SLOTS, separation};

/// 查找颜色的容差。各档具体放多宽由评分决定。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ColorTolerance {
    Tight,
    Medium,
    Broad,
}

/// 校验过的查找颜色：不为空，不超过一张色卡放得下的种数，太接近的只留一种。
/// 颜色按固定次序存放，同一组颜色不论先后得到相等的值。
#[derive(Debug, Clone, PartialEq)]
pub struct ColorQuery {
    colors: Vec<[u8; 3]>,
    tolerance: ColorTolerance,
    targets: Vec<Target>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColorQueryError {
    /// 一种颜色也没有。
    Empty,
    /// 去重之后仍多于一张色卡放得下的种数，不可能找到。
    TooMany { given: usize, limit: usize },
}

// 不上界面：还没有接到入口；接入时投影成错误代码（error_projection），Display 只进日志
impl fmt::Display for ColorQueryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ColorQueryError::Empty => f.write_str("没有查找颜色"),
            ColorQueryError::TooMany { given, limit } => {
                write!(f, "查找颜色最多 {limit} 种，给了 {given} 种")
            }
        }
    }
}

impl std::error::Error for ColorQueryError {}

/// 一种查找颜色展开成的门槛。
///
/// 色差分三个方向：明暗、沿查找颜色的色相往灰或往艳（`along`）、偏离这个色相（`across`）。
/// 后两个是 a、b 的线性组合，不用开方，成批扫描时逐槽算得快。
#[derive(Debug, Clone, Copy, PartialEq)]
struct Target {
    lab: Oklab,
    /// 明暗差的系数。
    light: f32,
    along: [f32; 2],
    across: [f32; 2],
    /// 允许色差的平方。
    reach: f32,
    /// 槽的色度平方所在的范围。
    chroma: [f32; 2],
}

impl Target {
    fn new(rgb: [u8; 3], tolerance: ColorTolerance) -> Target {
        /// 色度不到这么多的查找颜色按黑白灰算。
        const NEUTRAL: f32 = 0.03;
        /// 亮度不到这么多的彩色按暗彩色算。
        const DARK: f32 = 0.3;
        const ALONG: f32 = 0.8;
        const ACROSS: f32 = 1.5;

        let lab = Oklab::from_fixed(Oklab::from_rgb(rgb).fixed());
        let chroma = lab.chroma();
        let level = |tight, medium, broad| match tolerance {
            ColorTolerance::Tight => tight,
            ColorTolerance::Medium => medium,
            ColorTolerance::Broad => broad,
        };
        if chroma < NEUTRAL {
            let reach: f32 = level(0.07, 0.12, 0.18);
            // 查找颜色自己略微偏色时，上限跟着放到比它再高一点，否则连同一种颜色都不认。
            let grey: f32 = level(0.02, 0.03, 0.04).max(chroma * 1.25);
            return Target {
                lab,
                light: 1.0,
                along: [1.0, 0.0],
                across: [0.0, 1.0],
                reach: reach * reach,
                chroma: [0.0, grey * grey],
            };
        }
        let hue = [lab.a / chroma, lab.b / chroma];
        let reach: f32 = level(0.06, 0.1, 0.15);
        let (light, reach) = if lab.l < DARK {
            (1.0, reach * 0.75)
        } else {
            (0.5, reach)
        };
        // 再宽也不认黑白灰：`grey` 最宽的一档以上才算有颜色。
        let least = (chroma * level(0.65, 0.5, 0.4)).max(0.025);
        Target {
            lab,
            light,
            along: hue.map(|v| v * ALONG),
            across: [-hue[1] * ACROSS, hue[0] * ACROSS],
            reach: reach * reach,
            chroma: [least * least, f32::INFINITY],
        }
    }

    /// 与一槽有多吻合：正好是这种颜色为 1，越过门槛为 0。只用加减乘除，
    /// 单张评分与成批扫描都调用它，同样的输入逐位得到同样的结果。
    #[inline(always)]
    fn fit(&self, slot: Oklab) -> f32 {
        let l = (slot.l - self.lab.l) * self.light;
        let (a, b) = (slot.a - self.lab.a, slot.b - self.lab.b);
        let along = a * self.along[0] + b * self.along[1];
        let across = a * self.across[0] + b * self.across[1];
        let gap = l * l + along * along + across * across;
        let chroma = slot.a * slot.a + slot.b * slot.b;
        let coloured = chroma >= self.chroma[0] && chroma <= self.chroma[1];
        if gap < self.reach && coloured {
            1.0 - gap / self.reach
        } else {
            0.0
        }
    }
}

/// 一槽对一种查找颜色的得分：颜色有多吻合占一半，在图里有多重要一直乘上。不吻合时为 0。
#[inline(always)]
fn worth(fit: f32, weight: u8) -> f32 {
    if fit > 0.0 {
        (0.5 + 0.5 * fit) * (f32::from(weight) / 255.0)
    } else {
        0.0
    }
}

impl ColorQuery {
    pub fn new(colors: &[[u8; 3]], tolerance: ColorTolerance) -> Result<Self, ColorQueryError> {
        let mut sorted = colors.to_vec();
        sorted.sort_unstable();
        // 一张色卡的各槽彼此至少差 `APART`：比这更近的两种颜色只可能对着同一槽，要求各占一槽就永远找不到。
        let mut colors: Vec<[u8; 3]> = Vec::new();
        for rgb in sorted {
            let near =
                |other: &[u8; 3]| separation(Oklab::from_rgb(*other), Oklab::from_rgb(rgb)) < APART;
            if !colors.iter().any(near) {
                colors.push(rgb);
            }
        }
        match colors.len() {
            0 => Err(ColorQueryError::Empty),
            given if given > SLOTS => Err(ColorQueryError::TooMany {
                given,
                limit: SLOTS,
            }),
            _ => Ok(ColorQuery {
                targets: colors
                    .iter()
                    .map(|&rgb| Target::new(rgb, tolerance))
                    .collect(),
                colors,
                tolerance,
            }),
        }
    }

    /// 去重之后的查找颜色。
    pub fn colors(&self) -> &[[u8; 3]] {
        &self.colors
    }

    pub fn tolerance(&self) -> ColorTolerance {
        self.tolerance
    }

    /// 一张图的评分，大于 0、不超过 1，越大越靠前；有一种颜色没找到时是 `None`。
    pub fn score(&self, palette: &ImagePalette) -> Option<f32> {
        let slots: Vec<&PaletteSlot> = palette.slots().filter(|s| s.is_searchable()).collect();
        let best = self.assign(&slots, 0, 0.0)?;
        Some(best / self.targets.len() as f32)
    }

    /// 逐种颜色试遍还空着的槽，返回得分之和最大的分法。
    fn assign(&self, free: &[&PaletteSlot], next: usize, sum: f32) -> Option<f32> {
        let Some(target) = self.targets.get(next) else {
            return Some(sum);
        };
        let mut best: Option<f32> = None;
        for (i, slot) in free.iter().enumerate() {
            let lab = Oklab::from_fixed(Oklab::from_rgb(slot.rgb).fixed());
            let worth = worth(target.fit(lab), slot.weight);
            if worth == 0.0 {
                continue;
            }
            let mut rest = free.to_vec();
            rest.remove(i);
            let found = self.assign(&rest, next + 1, sum + worth);
            best = best.into_iter().chain(found).reduce(f32::max);
        }
        best
    }

    /// 成批扫描，给出找到的行号与评分；评分与 [`ColorQuery::score`] 逐位相同。
    pub fn scan<'a>(
        &'a self,
        rows: &'a [CompactPaletteRow],
    ) -> impl Iterator<Item = (usize, f32)> + 'a {
        rows.iter()
            .enumerate()
            .filter_map(|(i, row)| Some((i, self.score_row(row)?)))
    }

    fn score_row(&self, row: &CompactPaletteRow) -> Option<f32> {
        // 每种颜色先整行算完；大多数图在第一种颜色就落空，到不了后面的分配。
        let mut worths = [[0f32; SLOTS]; SLOTS];
        for (target, worths) in self.targets.iter().zip(&mut worths) {
            for (i, worth) in worths.iter_mut().enumerate() {
                let slot = Oklab::from_fixed([row.l[i], row.a[i], row.b[i]]);
                let found = self::worth(target.fit(slot), row.weight[i]);
                *worth = if row.searchable >> i & 1 == 1 {
                    found
                } else {
                    0.0
                };
            }
            if worths.iter().all(|&worth| worth == 0.0) {
                return None;
            }
        }
        // `sums[已用的槽]`：前几种颜色占用这些槽时的最大得分之和，没有这种分法时为负。
        // 与 `assign` 按同样的先后相加，舍入也相同。
        const USED: usize = 1 << SLOTS;
        let mut sums = [-1f32; USED];
        sums[0] = 0.0;
        for worths in &worths[..self.targets.len()] {
            let mut next = [-1f32; USED];
            for (used, &sum) in sums.iter().enumerate().filter(|&(_, &sum)| sum >= 0.0) {
                for (i, &worth) in worths.iter().enumerate() {
                    if worth > 0.0 && used & 1 << i == 0 {
                        let place = &mut next[used | 1 << i];
                        *place = place.max(sum + worth);
                    }
                }
            }
            sums = next;
        }
        let best = sums.into_iter().fold(-1f32, f32::max);
        (best > 0.0).then(|| best / self.targets.len() as f32)
    }
}

/// 成批扫描用的一行：六槽的定点 OKLab、权重与标志，44 字节。由色卡换算而来，不存盘。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CompactPaletteRow {
    l: [i16; SLOTS],
    a: [i16; SLOTS],
    b: [i16; SLOTS],
    weight: [u8; SLOTS],
    /// 第 i 位：第 i 槽有颜色并且参加查找。
    searchable: u8,
}

impl From<&ImagePalette> for CompactPaletteRow {
    fn from(palette: &ImagePalette) -> Self {
        let mut row = CompactPaletteRow {
            l: [0; SLOTS],
            a: [0; SLOTS],
            b: [0; SLOTS],
            weight: [0; SLOTS],
            searchable: 0,
        };
        for (i, slot) in palette.slots.iter().enumerate() {
            if let Some(slot) = slot {
                [row.l[i], row.a[i], row.b[i]] = Oklab::from_rgb(slot.rgb).fixed();
                row.weight[i] = slot.weight;
                row.searchable |= u8::from(slot.searchable) << i;
            }
        }
        row
    }
}

#[cfg(test)]
#[path = "query_tests.rs"]
mod tests;
