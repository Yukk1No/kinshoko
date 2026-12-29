//! 两种查询共用单页和批量入口。分组查询按色相和明度框内的面积评分，
//! 原有查询保留定点色差和权重评分。

#[path = "grouped.rs"]
mod grouped;
#[path = "spread.rs"]
mod spread;

use std::fmt;
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::oklab::Oklab;
use super::{APART, ImagePalette, SLOTS, separation};
use crate::fidelity::profiles::srgb_eotf;
use grouped::Reach;
pub use spread::{PaletteSpread, SPREAD_GREYS, SPREAD_HUES};

// 同一张表保留两种查询各自的计算精度。直接把 f64 转为 f32 会改变旧色差的定点舍入。
struct LinearChannel {
    grouped: f64,
    distance: f32,
}

static LINEAR: LazyLock<[LinearChannel; 256]> = LazyLock::new(|| {
    std::array::from_fn(|i| {
        let v = i as f64 / 255.0;
        let grouped = if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        };
        LinearChannel {
            grouped,
            distance: srgb_eotf(i as f32 / 255.0),
        }
    })
});

/// 查找颜色的容差。各档具体放多宽由评分决定。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ColorTolerance {
    Tight,
    #[default]
    Medium,
    Broad,
}

/// 校验过的查找颜色。每组的顺序不影响相等性，组别、重复次数与容差参与比较。
#[derive(Debug, Clone, PartialEq)]
pub struct ColorQuery {
    colors: Vec<[u8; 3]>,
    tolerance: ColorTolerance,
    plan: Plan,
}

#[derive(Debug, Clone, PartialEq)]
enum Plan {
    Distance(Vec<Target>),
    Grouped { all: usize, ranges: Vec<Reach> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColorQueryError {
    /// 一种颜色也没有。
    Empty,
    /// 超过色卡槽数。分组查询按两组输入的原始总数判断。
    TooMany { given: usize, limit: usize },
}

// 不上界面：界面按错误代码显示（error_projection），Display 只进日志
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
    /// 在同一页上同时满足 all 与 any。两组合计一至六项，保留重复。
    /// 多项 all 各占一个独立达标的可搜槽，取所有完整分配中最大的最小面积。
    /// 单项 all 和各项 any 按色累计可搜面积，any 取最大值，可与 all 共用槽。
    /// 每组取所得面积比例的平方根，两组相乘。空组因子为 1。
    /// 没有颜色时调用者跳过筛选，直接构造空查询返回 [`ColorQueryError::Empty`]。
    pub fn grouped(
        all: &[[u8; 3]],
        any: &[[u8; 3]],
        tolerance: ColorTolerance,
    ) -> Result<Self, ColorQueryError> {
        let given = all.len() + any.len();
        if given == 0 {
            return Err(ColorQueryError::Empty);
        }
        if given > SLOTS {
            return Err(ColorQueryError::TooMany {
                given,
                limit: SLOTS,
            });
        }
        let mut colors = [all, any].concat();
        colors[..all.len()].sort_unstable();
        colors[all.len()..].sort_unstable();
        Ok(Self {
            plan: Plan::Grouped {
                all: all.len(),
                ranges: colors
                    .iter()
                    .map(|&rgb| Reach::new(rgb, tolerance))
                    .collect(),
            },
            colors,
            tolerance,
        })
    }

    /// 按原有色差与权重评分，合并难以区分的近色。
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
                plan: Plan::Distance(
                    colors
                        .iter()
                        .map(|&rgb| Target::new(rgb, tolerance))
                        .collect(),
                ),
                colors,
                tolerance,
            }),
        }
    }

    /// 分组查询依次返回组内排序的 all、any。原有距离查询返回去重后的颜色。
    pub fn colors(&self) -> &[[u8; 3]] {
        &self.colors
    }

    pub fn tolerance(&self) -> ColorTolerance {
        self.tolerance
    }

    /// 只评这一页，未命中返回 `None`。命中分在 (0, 1]，按分数稳定降序排列。
    pub fn score(&self, palette: &ImagePalette) -> Option<f32> {
        let mut row = CompactPaletteRow::from_slots(palette);
        if matches!(self.plan, Plan::Distance(_)) {
            row.fill_lab();
        }
        self.score_row(&row)
    }

    /// 按输入次序给出命中行号与评分。评分与 [`ColorQuery::score`] 逐位相同。
    pub fn scan<'a>(
        &'a self,
        rows: &'a [CompactPaletteRow],
    ) -> impl Iterator<Item = (usize, f32)> + 'a {
        rows.iter()
            .enumerate()
            .filter_map(|(i, row)| Some((i, self.score_row(row)?)))
    }

    fn score_row(&self, row: &CompactPaletteRow) -> Option<f32> {
        match &self.plan {
            Plan::Grouped { all, ranges } => grouped::score(ranges, *all, row),
            Plan::Distance(targets) => distance_score(targets, row),
        }
    }
}

fn distance_score(targets: &[Target], row: &CompactPaletteRow) -> Option<f32> {
    if (row.searchable.count_ones() as usize) < targets.len() {
        return None;
    }
    // 每种颜色先整行算完；大多数图在第一种颜色就落空，到不了后面的分配。
    let mut worths = [[0f32; SLOTS]; SLOTS];
    for (target, worths) in targets.iter().zip(&mut worths) {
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
    const USED: usize = 1 << SLOTS;
    let mut sums = [-1f32; USED];
    sums[0] = 0.0;
    for worths in &worths[..targets.len()] {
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
    (best > 0.0).then(|| best / targets.len() as f32)
}

/// 成批扫描用的一行，80 字节，由色卡换算而来，不存盘。原有查询读定点 OKLab 与权重，
/// 分组查询读面积与提示，只在色框边界上用 sRGB 精算。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CompactPaletteRow {
    /// 原有查询的定点 OKLab。逐行重算立方根会让批扫慢两到五倍，所以建行时算好。
    l: [i16; SLOTS],
    a: [i16; SLOTS],
    b: [i16; SLOTS],
    rgb: [[u8; 3]; SLOTS],
    /// 低 12 位为面积，高 4 位为批扫用的明度格。
    area_light: [u16; SLOTS],
    /// 批量扫描用来判断色框。单页直接用原色精算。
    bins: [u8; SLOTS],
    weight: [u8; SLOTS],
    /// 第 i 位：第 i 槽有颜色并且参加查找。
    searchable: u8,
}

impl From<&ImagePalette> for CompactPaletteRow {
    fn from(palette: &ImagePalette) -> Self {
        let mut row = Self::from_slots(palette);
        row.fill_lab();
        for i in 0..SLOTS {
            if row.searchable & (1 << i) != 0 {
                (row.bins[i], row.area_light[i]) = grouped::bin(row.rgb[i], row.area_light[i]);
            }
        }
        row
    }
}

impl CompactPaletteRow {
    fn from_slots(palette: &ImagePalette) -> Self {
        let mut row = CompactPaletteRow {
            l: [0; SLOTS],
            a: [0; SLOTS],
            b: [0; SLOTS],
            rgb: [[0; 3]; SLOTS],
            area_light: [0; SLOTS],
            bins: [grouped::UNBINNED; SLOTS],
            weight: [0; SLOTS],
            searchable: 0,
        };
        for (i, slot) in palette.slots.iter().enumerate() {
            if let Some(slot) = slot {
                row.rgb[i] = slot.rgb;
                row.area_light[i] = slot.area;
                row.weight[i] = slot.weight;
                row.searchable |= u8::from(slot.searchable) << i;
            }
        }
        row
    }

    fn fill_lab(&mut self) {
        for i in 0..SLOTS {
            if self.searchable & (1 << i) != 0 {
                let linear = self.rgb[i].map(|v| LINEAR[usize::from(v)].distance);
                [self.l[i], self.a[i], self.b[i]] = Oklab::from_linear(linear).fixed();
            }
        }
    }
}

#[cfg(test)]
#[path = "query_tests.rs"]
mod tests;
