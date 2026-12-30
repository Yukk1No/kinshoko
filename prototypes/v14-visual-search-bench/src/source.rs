use crate::fixtures::Rng;
use image::{
    GrayImage,
    imageops::{FilterType, resize},
};
use std::cmp::Reverse;

#[derive(Clone, Copy, Debug)]
#[repr(C)]
pub struct Point {
    pub bits: [u32; 4],
    pub x: u16,
    pub y: u16,
}

const PER_LEVEL: usize = 40;
const WIDTHS: [u32; 4] = [480, 360, 270, 203];
const TABLES: usize = 4;
const WORDS: usize = TABLES * 65536;
const SHORTLIST: usize = 32;

// A fixed BRIEF-like pattern on a smoothed patch. The same seed is used at
// every scale. Positions are in the input's coordinate system.
pub fn extract(im: &GrayImage) -> Vec<Point> {
    pyramid(im, &WIDTHS)
}

fn pyramid(im: &GrayImage, widths: &[u32]) -> Vec<Point> {
    let (width, height) = im.dimensions();
    let mut out = Vec::new();
    if width.min(height) < 32 {
        return out;
    }
    for &side in widths {
        let largest = width.max(height);
        let scale = side as f32 / 480.0 * (480.0 / largest as f32).min(1.0);
        let w = (width as f32 * scale).round() as usize;
        let h = (height as f32 * scale).round() as usize;
        if w.min(h) < 32 {
            break;
        }
        let level = if (w, h) == (width as usize, height as usize) {
            im.clone()
        } else {
            resize(im, w as u32, h as u32, FilterType::Triangle)
        };
        let p = level.as_raw();
        let mut smooth = vec![0i32; p.len()];
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let i = y * w + x;
                let row = |j: usize| p[j - 1] as i32 + p[j] as i32 + p[j + 1] as i32;
                smooth[i] = (row(i - w) + row(i) + row(i + w)) / 9;
            }
        }
        let mut peaks = Vec::new();
        for y in (14..h - 14).step_by(2) {
            for x in (14..w - 14).step_by(2) {
                let (mut xx, mut xy, mut yy) = (0i32, 0i32, 0i32);
                for j in [y - 2, y, y + 2] {
                    for i in [x - 2, x, x + 2] {
                        let at = j * w + i;
                        let dx = smooth[at + 1] - smooth[at - 1];
                        let dy = smooth[at + w] - smooth[at - w];
                        xx += dx * dx;
                        xy += dx * dy;
                        yy += dy * dy;
                    }
                }
                // det / trace favours corners over straight edges.
                let strength =
                    (xx as i64 * yy as i64 - xy as i64 * xy as i64) / (xx + yy + 1) as i64;
                if strength > 600 {
                    peaks.push((strength, x, y));
                }
            }
        }
        peaks.sort_unstable_by_key(|v| Reverse(*v));
        let mut rng = Rng(4321765);
        let offsets: [usize; 256] =
            std::array::from_fn(|_| rng.below(25) as usize * w + rng.below(25) as usize);
        let mut kept = Vec::<(usize, usize)>::new();
        for (_, x, y) in peaks {
            if kept
                .iter()
                .any(|&(a, b)| a.abs_diff(x).pow(2) + b.abs_diff(y).pow(2) < 100)
            {
                continue;
            }
            let base = (y - 12) * w + x - 12;
            let mut bits = [0; 4];
            for k in 0..128 {
                if smooth[base + offsets[2 * k]] > smooth[base + offsets[2 * k + 1]] {
                    bits[k / 32] |= 1 << (k % 32);
                }
            }
            kept.push((x, y));
            out.push(Point {
                bits,
                x: (x as f32 / scale).round() as u16,
                y: (y as f32 / scale).round() as u16,
            });
            if kept.len() == PER_LEVEL {
                break;
            }
        }
    }
    out
}

fn words(row: &[Point]) -> Vec<usize> {
    let mut keys = Vec::with_capacity(row.len() * TABLES);
    for pt in row {
        for (table, v) in pt.bits.iter().enumerate() {
            keys.push(table * 65536 + (*v as u16) as usize);
        }
    }
    keys.sort_unstable();
    keys.dedup();
    keys
}

// Compressed sparse rows. Count and fill in separate passes to avoid
// per-bucket heap allocation. Exclude hot words before voting.
pub struct Index {
    offsets: Vec<u32>,
    ids: Vec<u32>,
}
pub struct Search {
    pub shortlist: Vec<usize>,
    pub hits: Vec<(u32, usize)>,
    pub retried: bool,
}
impl Index {
    pub fn build(bank: &[Vec<Point>]) -> Self {
        let mut offsets = vec![0u32; WORDS + 1];
        for row in bank {
            for k in words(row) {
                offsets[k + 1] += 1;
            }
        }
        let cap = (bank.len() / 50).max(16) as u32;
        for i in 1..=WORDS {
            if offsets[i] > cap {
                offsets[i] = 0;
            }
            offsets[i] += offsets[i - 1];
        }
        let mut ids = vec![0; offsets[WORDS] as usize];
        let mut cursor = offsets.clone();
        for (id, row) in bank.iter().enumerate() {
            for k in words(row) {
                if cursor[k] < offsets[k + 1] {
                    ids[cursor[k] as usize] = id as u32;
                    cursor[k] += 1;
                }
            }
        }
        Self { offsets, ids }
    }
    pub fn bytes(&self) -> usize {
        4 * (self.offsets.len() + self.ids.len())
    }
    pub fn shortlist(&self, n: usize, q: &[Point]) -> Vec<usize> {
        let mut votes = vec![0u32; n];
        for k in words(q) {
            let list = &self.ids[self.offsets[k] as usize..self.offsets[k + 1] as usize];
            let weight = 1 + (n / (list.len() + 1)).checked_ilog2().unwrap_or(0);
            for &id in list {
                votes[id as usize] += weight;
            }
        }
        let mut hits: Vec<_> = votes
            .iter()
            .enumerate()
            .filter(|(_, v)| **v > 0)
            .map(|(id, v)| (Reverse(*v), id))
            .collect();
        if hits.len() > SHORTLIST {
            hits.select_nth_unstable(SHORTLIST);
            hits.truncate(SHORTLIST);
        }
        hits.into_iter().map(|v| v.1).collect()
    }
    // Extra query scales are free on disk. Search them only on a miss.
    pub fn search(&self, bank: &[Vec<Point>], im: &GrayImage, retry: bool) -> Search {
        let mut q = extract(im);
        let mut shortlist = self.shortlist(bank.len(), &q);
        let mut hits = Self::rank(bank, &q, &shortlist);
        let retried = retry && hits.is_empty() && !q.is_empty();
        if retried {
            let more = pyramid(im, &[720, 624, 540, 416, 312, 234]);
            shortlist.extend(self.shortlist(bank.len(), &more));
            shortlist.sort_unstable();
            shortlist.dedup();
            q.extend(more);
            hits = Self::rank(bank, &q, &shortlist);
        }
        Search {
            shortlist,
            hits,
            retried,
        }
    }
    fn rank(bank: &[Vec<Point>], q: &[Point], shortlist: &[usize]) -> Vec<(u32, usize)> {
        let mut found: Vec<_> = shortlist
            .iter()
            .copied()
            .filter_map(|id| {
                let support = verify(q, &bank[id]);
                (support >= 8).then_some((support, id))
            })
            .collect();
        found.sort_unstable_by_key(|&(n, id)| (Reverse(n), id));
        found.truncate(5);
        found
    }
}

fn distance(a: &Point, b: &Point) -> u32 {
    (0..4).map(|i| (a.bits[i] ^ b.bits[i]).count_ones()).sum()
}

// Deterministic two-point similarity hypotheses. Distinct locations count
// once even when the same corner appears at multiple pyramid levels.
pub fn verify(q: &[Point], row: &[Point]) -> u32 {
    let mut pairs = Vec::new();
    for a in q {
        let (mut best, mut second, mut idx) = (129, 129, 0);
        for (i, b) in row.iter().enumerate() {
            let d = distance(a, b);
            if d < best {
                second = best;
                best = d;
                idx = i;
            } else if d < second {
                second = d;
            }
        }
        if best <= 31 && best * 5 < second * 4 {
            pairs.push((best, a.x, a.y, row[idx].x, row[idx].y));
        }
    }
    pairs.sort_unstable();
    let mut matches = Vec::<(f32, f32, f32, f32)>::new();
    for (_, x, y, u, v) in pairs {
        let (x, y, u, v) = (x as f32, y as f32, u as f32, v as f32);
        if matches.iter().any(|&(a, b, c, d)| {
            (a - x).powi(2) + (b - y).powi(2) < 36.0 || (c - u).powi(2) + (d - v).powi(2) < 36.0
        }) {
            continue;
        }
        matches.push((x, y, u, v));
    }
    // Limit hypotheses, but count all inliers so near-duplicates need not tie at 32.
    let mut best = 0;
    for (i, &(x, y, u, v)) in matches.iter().take(32).enumerate() {
        for &(xx, yy, uu, vv) in &matches[..i] {
            let (dx, dy, du, dv) = (xx - x, yy - y, uu - u, vv - v);
            let len = dx * dx + dy * dy;
            if len < 400.0 {
                continue;
            }
            let a = (du * dx + dv * dy) / len;
            let b = (dv * dx - du * dy) / len;
            if !(0.25..=4.0).contains(&a) || b.abs() > 0.15 * a {
                continue;
            }
            let count = matches
                .iter()
                .filter(|&&(qx, qy, rx, ry)| {
                    let ex = u + a * (qx - x) - b * (qy - y) - rx;
                    let ey = v + b * (qx - x) + a * (qy - y) - ry;
                    ex * ex + ey * ey <= 25.0
                })
                .count() as u32;
            best = best.max(count);
            if best == matches.len() as u32 {
                return best;
            }
        }
    }
    best
}
