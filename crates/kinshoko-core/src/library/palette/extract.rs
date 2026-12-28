//! 从取色小图里挑代表色。做法承接详情色卡的 `src/library/imagePalette.ts`（#1348）：
//!
//! ```text
//! 找包住画面的平整底色（只看位置和是否平整，不看是什么颜色）
//!   没有 / 是渐变或光晕 / 底色以外不到 5%  → 按面积挑主色
//!   有 → 先只看底色以外的像素挑主色
//!        底色最多补到和画里最大的另一种颜色一样多，画里同色的部分已经够多就不补
//! 主色里没有的鲜艳小块颜色 → 占点缀色那一槽
//! ```
//!
//! 缩小后，细线、网点和边缘的一个像素往往盖住两种颜色，平均出来的是原图没有的过渡色：
//! 黑白线稿会满是灰，却找不到黑。这样的像素改用从那一块里取的一个原图像素计色
//! （[`ColourSample::points`]）；位置和是否平整仍看平均。
//!
//! 与 #1348 的不同：
//! - 边缘与细密线条、网点里的像素按原图像素计色；
//! - 颜色的远近在 OKLab 里量，门槛随之重定；
//! - 同一种鲜艳颜色的深浅归在一起，不会被旁边的灰蓝、灰褐分走；
//! - 点缀色有自己的一槽，不用换掉主色，所以主色里已有别的鲜艳颜色时也照样收；
//! - 半透明的像素按不透明度计数，不是过半就算一整个。

use crate::fidelity::render::ColourSample;

use super::oklab::{Oklab, encoded};
use super::{APART, ImagePalette, MAIN, PaletteSlot, SlotKind, WHOLE, separation};

/// 占不到这个比例的颜色不列。
const LEAST: f64 = 0.015;
/// 和底色差到这么多还算平整的底，容得下压缩的噪点。
const FLAT: f32 = 0.034;
/// 底色以外不到这么多时，整张图就是一片颜色，底色按面积算。
const NEARLY_SOLID: f64 = 0.05;
/// 画里与底色同色的部分占画面不到这么多时，那种颜色只算底色：主体边缘的浅色过渡像素不算画里有。
const OWN_GROUND: f64 = 0.1;
/// 色度到这个程度才算鲜艳。
const VIVID: f32 = 0.1;
/// 差在这么多以内的鲜艳颜色算同一种颜色的深浅。
const SHADE: f32 = 0.115;
/// 只在像素最多的这么多格里挑点缀色：满图杂色时有几千格，全试太慢。
const ACCENT_CANDIDATES: usize = 200;
/// 配色比例到这么多，查找时的权重就是满的。
const FULL: f32 = 0.3;
/// 点缀色画得再小，权重也有这么多。
const ACCENT_FLOOR: f32 = 0.5;
/// 不透明度到这么多才可能是底色。
const SOLID_ALPHA: f32 = 0.5;

/// 相近的像素归成一格；颜色是它们的平均。
#[derive(Debug, Clone, Copy)]
struct Cell {
    rgb: [u8; 3],
    lab: Oklab,
    count: f64,
}

struct Pixel {
    /// 平均色与它的不透明度：看位置和是否平整用。
    lab: Oklab,
    alpha: f32,
    /// 计色用的颜色（sRGB 编码值，0～255），代表 `coverage` 个像素。
    rgb: [f32; 3],
    coverage: f64,
}

struct Pixels {
    width: usize,
    height: usize,
    all: Vec<Pixel>,
}

/// 包住画面的平整底色。
struct Backdrop {
    ground: Cell,
    /// 按像素标出哪些属于底色。
    inside: Vec<bool>,
    count: f64,
}

pub(super) fn extract(sample: &ColourSample) -> ImagePalette {
    let pixels = Pixels::new(sample);
    let everything = pixels.cells(|_| true);
    let visible = total(&everything);
    if visible == 0.0 {
        return ImagePalette::COLOURLESS;
    }
    let backdrop = pixels.backdrop();
    let subject = match &backdrop {
        Some(backdrop) => pixels.cells(|i| !backdrop.inside[i]),
        None => everything.clone(),
    };
    let left = total(&subject);

    // `cells` 决定配色比例：有底色时是画面加上补回的底色，否则就是全图。
    let (cells, picked) = match &backdrop {
        Some(backdrop) if left >= visible * NEARLY_SOLID => beside_backdrop(&subject, backdrop),
        _ => {
            let picked = pick(&everything, &[]);
            (everything.clone(), picked)
        }
    };
    let enough = total(&cells) * LEAST;
    // 占不够、反正不列的先去掉：几粒鲜艳的杂点不能挡住真正的点缀色。
    let mut kept: Vec<Cell> = picked
        .iter()
        .zip(divide(&picked, &cells))
        .filter_map(|(&cell, count)| (count >= enough).then_some(cell))
        .collect();
    let extra = extra_vivid(&kept, &cells, enough);
    kept.extend(extra);

    let counts = divide(&kept, &cells);
    let shares = units(&counts);
    let areas = units(&divide(&kept, &everything));
    let ground = backdrop.as_ref().map(|backdrop| backdrop.ground.lab);
    let accent = accent_of(&kept, &counts, ground);
    // 底色以外几乎什么也没有时，整张图就是这种颜色，它不是谁的底。
    let backdrop_only = backdrop
        .filter(|_| left >= visible * LEAST)
        .and_then(|backdrop| {
            let ground = nearest(&kept, backdrop.ground.lab);
            (divide(&kept, &subject)[ground] < left.max(visible * NEARLY_SOLID) * OWN_GROUND)
                .then_some(ground)
        });

    let mut slots: Vec<PaletteSlot> = (0..kept.len())
        .map(|i| {
            let kind = if accent == Some(i) {
                SlotKind::Accent
            } else if backdrop_only == Some(i) {
                SlotKind::Backdrop
            } else {
                SlotKind::Subject
            };
            slot(&kept[i], areas[i], shares[i], kind)
        })
        .collect();
    let accent = accent.map(|i| slots.remove(i));
    slots.sort_by_key(|slot| std::cmp::Reverse(slot.share));
    let mut palette = ImagePalette::COLOURLESS;
    for (place, slot) in palette.slots.iter_mut().zip(slots) {
        *place = Some(slot);
    }
    palette.slots[MAIN] = accent;
    palette
}

/// 查找时的权重与是否参加查找。
fn slot(cell: &Cell, area: u16, share: u16, kind: SlotKind) -> PaletteSlot {
    /// 只来自底色的颜色打这个折。
    const BACKDROP: f32 = 0.35;
    /// 不到这么多的亮灰与中灰多半是零碎的阴影和高光，不参加查找。
    /// 近黑的不在此列：寥寥几根墨线也该按黑色找得到。
    const SLIVER: f32 = 0.03;
    const GREY: f32 = 0.03;
    const INK: f32 = 0.3;

    let part = f32::from(share) / f32::from(WHOLE);
    let presence = (part / FULL).sqrt().min(1.0);
    let weight = match kind {
        SlotKind::Subject => presence,
        SlotKind::Accent => presence.max(ACCENT_FLOOR),
        SlotKind::Backdrop => presence * BACKDROP,
    };
    PaletteSlot {
        rgb: cell.rgb,
        area,
        share,
        weight: (weight * 255.0).round().max(1.0) as u8,
        kind,
        searchable: part >= SLIVER || cell.lab.chroma() >= GREY || cell.lab.l < INK,
    }
}

impl Pixels {
    fn new(sample: &ColourSample) -> Pixels {
        /// 八个邻居里有这么多同色的，就是一块颜色或一条画得出宽度的带子，不是边缘。
        const SOLID: usize = 4;

        let split = |p: &image::Rgba<f32>| ([p[0], p[1], p[2]], p[3]);
        let all = sample
            .average
            .pixels()
            .map(|p| {
                let (linear, alpha) = split(p);
                Pixel {
                    lab: Oklab::from_linear(linear),
                    alpha,
                    rgb: encoded(linear),
                    coverage: f64::from(alpha),
                }
            })
            .collect();
        let mut pixels = Pixels {
            width: sample.average.width() as usize,
            height: sample.average.height() as usize,
            all,
        };
        // 取到的原图像素与平均不是同一种颜色：这一块里混着几种颜色。细密的线条和网点
        // 每一格的平均都差不多，看上去是平的，只有这里看得出来。
        let mixed: Vec<bool> = sample
            .points
            .pixels()
            .zip(&pixels.all)
            .map(|(point, pixel)| {
                separation(Oklab::from_linear(split(point).0), pixel.lab) >= APART
            })
            .collect();
        for (index, point) in sample.points.pixels().enumerate() {
            let alike = |&i: &usize| i != index && pixels.within(i, pixels.all[index].lab, FLAT);
            // 连同邻居一起换：只换取到墨色的那几格，剩下的仍是掺了墨的灰。
            if pixels.block(index).any(|i| mixed[i])
                || pixels.block(index).filter(alike).count() < SOLID
            {
                let (linear, alpha) = split(point);
                pixels.all[index].rgb = encoded(linear);
                pixels.all[index].coverage = f64::from(alpha);
            }
        }
        pixels
    }

    /// 这个像素和它的八个邻居，出界的不算。
    fn block(&self, index: usize) -> impl Iterator<Item = usize> + use<> {
        let (w, x, y) = (self.width, index % self.width, index / self.width);
        let columns = x.saturating_sub(1)..(x + 2).min(w);
        (y.saturating_sub(1)..(y + 2).min(self.height))
            .flat_map(move |y| columns.clone().map(move |x| y * w + x))
    }

    /// 把选中的像素按编码值每通道 16 级归格；全透明的不算。
    fn cells(&self, chosen: impl Fn(usize) -> bool) -> Vec<Cell> {
        self.cells_of((0..self.all.len()).filter(|&i| chosen(i)))
    }

    fn cells_of(&self, indexes: impl Iterator<Item = usize>) -> Vec<Cell> {
        let mut sums = vec![([0f64; 3], 0f64); 16 * 16 * 16];
        for pixel in indexes.map(|i| &self.all[i]) {
            if pixel.coverage <= 0.0 {
                continue;
            }
            let key = pixel
                .rgb
                .iter()
                .fold(0, |key, &v| key << 4 | usize::from(v.round() as u8 >> 4));
            let (sum, count) = &mut sums[key];
            for (sum, &v) in sum.iter_mut().zip(&pixel.rgb) {
                *sum += f64::from(v) * pixel.coverage;
            }
            *count += pixel.coverage;
        }
        sums.into_iter()
            .filter(|&(_, count)| count > 0.0)
            .map(|(sum, count)| {
                let rgb = sum.map(|v| (v / count).round() as u8);
                Cell {
                    rgb,
                    lab: Oklab::from_rgb(rgb),
                    count,
                }
            })
            .collect()
    }

    fn within(&self, index: usize, lab: Oklab, reach: f32) -> bool {
        let pixel = &self.all[index];
        pixel.alpha >= SOLID_ALPHA && separation(pixel.lab, lab) <= reach
    }

    fn around(&self, index: usize) -> impl Iterator<Item = usize> + use<> {
        let (x, w, size) = (index % self.width, self.width, self.all.len());
        [
            (index >= w).then(|| index - w),
            (index + w < size).then(|| index + w),
            (x > 0).then(|| index - 1),
            (x + 1 < w).then(|| index + 1),
        ]
        .into_iter()
        .flatten()
    }

    /// 至少三条边各有一半以上是同一种颜色，从边上连着往里走，到勾线或别的颜色为止。
    /// 画里同色的头发、衣服隔着勾线，不算在内。
    fn backdrop(&self) -> Option<Backdrop> {
        let (w, h) = (self.width, self.height);
        let sides: [Vec<usize>; 4] = [
            (0..w).collect(),
            ((h - 1) * w..h * w).collect(),
            (0..h).map(|y| y * w).collect(),
            (0..h).map(|y| y * w + w - 1).collect(),
        ];
        let surrounds = |lab: Oklab| {
            sides
                .iter()
                .filter(|side| {
                    let flat = side.iter().filter(|&&i| self.within(i, lab, FLAT)).count();
                    flat * 2 > side.len()
                })
                .count()
                >= 3
        };
        // 边上最多的不一定是底色：地面铺满下边时，地面更多。
        let mut border = self.cells_of(sides.iter().flatten().copied());
        border.sort_by(|a, b| b.count.total_cmp(&a.count));
        let ground = border.into_iter().find(|cell| surrounds(cell.lab))?;

        let mut seen = vec![false; self.all.len()];
        let mut inside = vec![false; self.all.len()];
        let mut outline = Vec::new();
        let mut count = 0.0;
        let mut waiting: Vec<usize> = sides
            .iter()
            .flatten()
            .copied()
            .filter(|&i| self.within(i, ground.lab, FLAT))
            .collect();
        while let Some(index) = waiting.pop() {
            if std::mem::replace(&mut seen[index], true) {
                continue;
            }
            if !self.within(index, ground.lab, FLAT) {
                outline.push(index);
                continue;
            }
            inside[index] = true;
            count += self.all[index].coverage;
            waiting.extend(self.around(index));
        }
        // 边界多半是慢慢变过去的，就是渐变或光晕，切在哪里都不对。
        // 只有一圈浅边、再往里就变了的，是抗锯齿。
        let fades = |&&index: &&usize| {
            self.within(index, ground.lab, FLAT * 2.0)
                && self
                    .around(index)
                    .any(|next| !seen[next] && self.within(next, ground.lab, FLAT * 3.0))
        };
        if outline.iter().filter(fades).count() * 2 > outline.len() {
            return None;
        }
        // 边缘的像素取到底色的那些也是底色，不是画里的同色。
        for index in outline {
            let rgb = self.all[index].rgb.map(|v| v.round() as u8);
            if separation(Oklab::from_rgb(rgb), ground.lab) <= FLAT {
                inside[index] = true;
                count += self.all[index].coverage;
            }
        }
        Some(Backdrop {
            ground,
            inside,
            count,
        })
    }
}

/// 底色补多少，以及补上之后怎么挑：底色最多补到和画里最大的另一种颜色一样多。
fn beside_backdrop(subject: &[Cell], backdrop: &Backdrop) -> (Vec<Cell>, Vec<Cell>) {
    let picked = pick(subject, &[]);
    let (mut own, mut largest) = (0.0, 0f64);
    for (cell, count) in picked.iter().zip(divide(&picked, subject)) {
        if separation(cell.lab, backdrop.ground.lab) < APART {
            own += count;
        } else {
            largest = largest.max(count);
        }
    }
    let added = backdrop.count.min(largest - own);
    if added <= 0.0 {
        return (subject.to_vec(), picked);
    }
    let ground = Cell {
        count: added,
        ..backdrop.ground
    };
    let mut cells = subject.to_vec();
    cells.push(ground);
    let picked = pick(&cells, &[ground]);
    (cells, picked)
}

/// 按像素多少和鲜艳程度挑主色，挑过的颜色附近不再挑。`first` 是一定要有的颜色。
fn pick(cells: &[Cell], first: &[Cell]) -> Vec<Cell> {
    /// 色度到这么多，鲜艳程度就是满的。
    const FULL_CHROMA: f32 = 0.25;
    let rank =
        |cell: &Cell| cell.count * f64::from(0.35 + (cell.lab.chroma() / FULL_CHROMA).min(1.0));
    let mut ranked = cells.to_vec();
    ranked.sort_by(|a, b| rank(b).total_cmp(&rank(a)));
    let mut picked = first.to_vec();
    for cell in ranked {
        if picked.len() >= MAIN {
            break;
        }
        if picked
            .iter()
            .all(|other| separation(other.lab, cell.lab) >= APART)
        {
            picked.push(cell);
        }
    }
    picked
}

/// 哪一种颜色放进点缀槽：配色比例小到要靠保底权重的鲜艳颜色里，最显眼的一种。
/// 主色槽放不下六种，挑满时总要有一种放过去。底色不算，另一种鲜艳颜色的深浅也不算。
fn accent_of(kept: &[Cell], counts: &[f64], ground: Option<Oklab>) -> Option<usize> {
    let small = f64::from(FULL * ACCENT_FLOOR * ACCENT_FLOOR) * counts.iter().sum::<f64>();
    let distinct = |i: usize| {
        kept.iter()
            .zip(counts)
            .enumerate()
            .all(|(j, (other, &count))| {
                i == j
                    || count < counts[i]
                    || other.lab.chroma() < VIVID
                    || !same_hue(other.lab, kept[i].lab)
            })
    };
    let rank = |i: usize| counts[i] * f64::from(kept[i].lab.chroma());
    let found = (0..kept.len())
        .filter(|&i| kept[i].lab.chroma() >= VIVID && counts[i] < small && distinct(i))
        .filter(|&i| ground.is_none_or(|ground| separation(kept[i].lab, ground) >= APART))
        .max_by(|&a, &b| rank(a).total_cmp(&rank(b)));
    // 最后一种是主色之外补进来的，本来就是与主色都不同的鲜艳颜色。
    found.or((kept.len() > MAIN).then(|| kept.len() - 1))
}

/// 主色都不像的鲜艳小块颜色里最显眼的一种；凑不够 `enough` 个像素的不算。
fn extra_vivid(picked: &[Cell], cells: &[Cell], enough: f64) -> Option<Cell> {
    let mut lively: Vec<Cell> = cells
        .iter()
        .filter(|cell| cell.lab.chroma() >= VIVID)
        .filter(|cell| {
            picked
                .iter()
                .all(|other| separation(other.lab, cell.lab) >= APART)
        })
        .copied()
        .collect();
    lively.sort_by(|a, b| b.count.total_cmp(&a.count));
    let reach = |from: &Cell| -> f64 {
        lively
            .iter()
            .filter(|cell| same_hue(cell.lab, from.lab))
            .map(|cell| cell.count)
            .sum()
    };
    let mut best: Option<(Cell, f64)> = None;
    for cell in lively.iter().take(ACCENT_CANDIDATES) {
        // 主色里已有的鲜艳颜色，它的深浅不算另一种点缀色。
        if picked
            .iter()
            .any(|other| other.lab.chroma() >= VIVID && same_hue(other.lab, cell.lab))
        {
            continue;
        }
        let count = reach(cell);
        let rank = count * f64::from(cell.lab.chroma());
        if count >= enough && best.is_none_or(|(_, highest)| rank > highest) {
            best = Some((*cell, rank));
        }
    }
    best.map(|(cell, _)| cell)
}

/// 同一种颜色的深浅：亮度的差只算一半。
fn same_hue(x: Oklab, y: Oklab) -> bool {
    let chroma = (x.a - y.a).hypot(x.b - y.b);
    ((x.l - y.l) * 0.5).hypot(chroma) < SHADE
}

fn total(cells: &[Cell]) -> f64 {
    cells.iter().map(|cell| cell.count).sum()
}

/// 一种颜色算到哪一种名下：鲜艳的先找同一种颜色的深浅，找不到再找最近的。
/// 只看远近的话，小领带的暗部会算进旁边的灰蓝裙子。
fn nearest(picked: &[Cell], lab: Oklab) -> usize {
    let shade = |cell: &Cell| {
        cell.lab.chroma() >= VIVID && lab.chroma() >= VIVID && same_hue(cell.lab, lab)
    };
    let closest = |only_shades: bool| {
        picked
            .iter()
            .enumerate()
            .filter(|(_, cell)| !only_shades || shade(cell))
            .min_by(|(_, a), (_, b)| separation(a.lab, lab).total_cmp(&separation(b.lab, lab)))
            .map(|(i, _)| i)
    };
    closest(true).or_else(|| closest(false)).unwrap_or(0)
}

/// 每一格算进 [`nearest`] 的那一种，得出每种颜色有多少像素。
fn divide(picked: &[Cell], cells: &[Cell]) -> Vec<f64> {
    let mut counts = vec![0.0; picked.len()];
    for cell in cells {
        counts[nearest(picked, cell.lab)] += cell.count;
    }
    counts
}

/// 换成定点比例：每份至少 1，加起来正好是 [`WHOLE`]，余数给小数部分最大的几份。
fn units(counts: &[f64]) -> Vec<u16> {
    let sum: f64 = counts.iter().sum();
    let exact: Vec<f64> = counts
        .iter()
        .map(|count| count / sum * f64::from(WHOLE))
        .collect();
    let mut units: Vec<u16> = exact.iter().map(|&v| (v as u16).max(1)).collect();
    let mut order: Vec<usize> = (0..counts.len()).collect();
    order.sort_by(|&a, &b| exact[b].fract().total_cmp(&exact[a].fract()));
    let given: u16 = units.iter().sum();
    for &i in order
        .iter()
        .cycle()
        .take(usize::from(WHOLE.saturating_sub(given)))
    {
        units[i] += 1;
    }
    // 只有不到一份的被抬成 1 时才会多出来，从最大的一份里减。
    let over = units.iter().sum::<u16>().saturating_sub(WHOLE);
    if let Some(largest) = units.iter_mut().max() {
        *largest -= over;
    }
    units
}

#[cfg(test)]
#[path = "extract_tests.rs"]
mod tests;
