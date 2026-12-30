use crate::palette;
use image::GrayImage;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

#[derive(Clone)]
pub struct Reference {
    pub spatial: [u8; 80],
    pub colors: [[f32; 4]; 6],
    pub tags: u64,
}

pub fn spatial(im: &GrayImage) -> [u8; 80] {
    let (w, h) = (im.width() as usize, im.height() as usize);
    assert!(w >= 8 && h >= 8);
    let mut sums = [0u32; 80];
    let mut sizes = [0u32; 64];
    let p = im.as_raw();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let cell = (y * 8 / h) * 8 + x * 8 / w;
            sums[cell] += p[i] as u32;
            sizes[cell] += 1;
            if x == 0 || y == 0 || x + 1 == w || y + 1 == h {
                continue;
            }
            let dx = p[i + 1] as i32 - p[i - 1] as i32;
            let dy = p[i + w] as i32 - p[i - w] as i32;
            let (a, b) = (dx.unsigned_abs(), dy.unsigned_abs());
            let bin = if 1000 * b <= 414 * a {
                0
            } else if 1000 * a <= 414 * b {
                2
            } else if dx * dy > 0 {
                1
            } else {
                3
            };
            sums[64 + (y * 2 / h * 2 + x * 2 / w) * 4 + bin] += a + b;
        }
    }
    let mut out = [0; 80];
    for i in 0..64 {
        out[i] = (sums[i] / sizes[i]) as u8;
    }
    for i in (64..80).step_by(4) {
        let total = sums[i..i + 4].iter().sum::<u32>().max(1);
        for j in i..i + 4 {
            out[j] = (sums[j] as u64 * 255 / total as u64) as u8;
        }
    }
    out
}
pub fn reference(im: &GrayImage, id: usize) -> Reference {
    Reference {
        spatial: spatial(im),
        colors: palette::card(im, id),
        tags: 1 << (id % 4) | 1 << (4 + id / 4 % 4),
    }
}

fn color(a: &Reference, b: &Reference) -> f32 {
    let mut left = [1.0f32; 6];
    let mut right = [1.0f32; 6];
    for (i, x) in a.colors.iter().enumerate() {
        if x[3] == 0.0 {
            continue;
        }
        for (j, y) in b.colors.iter().enumerate() {
            if y[3] == 0.0 {
                continue;
            }
            let d = ((x[0] - y[0]).powi(2)
                + 2.25 * ((x[1] - y[1]).powi(2) + (x[2] - y[2]).powi(2)))
                / 0.09;
            left[i] = left[i].min(d);
            right[j] = right[j].min(d);
        }
    }
    1.0 - 0.5
        * (0..6)
            .map(|i| left[i] * a.colors[i][3] + right[i] * b.colors[i][3])
            .sum::<f32>()
}
pub fn score(a: &Reference, b: &Reference) -> f32 {
    let diff = |i: usize| u32::from(a.spatial[i].abs_diff(b.spatial[i]));
    let light = 1.0 - (0..64).map(diff).sum::<u32>() as f32 / (64.0 * 255.0);
    let edge = 1.0 - (64..80).map(diff).sum::<u32>() as f32 / (8.0 * 255.0);
    let visual = 0.35 * color(a, b) + 0.25 * light + 0.10 * edge;
    if a.tags == 0 || b.tags == 0 {
        return visual / 0.70;
    }
    visual + 0.30 * (a.tags & b.tags).count_ones() as f32 / (a.tags | b.tags).count_ones() as f32
}

// Positive scores sort by IEEE bits, smaller row IDs win a tie.
pub fn scan(rows: &[Reference], query: usize) -> Vec<(u32, Reverse<usize>)> {
    let mut heap = BinaryHeap::with_capacity(51);
    for (id, row) in rows.iter().enumerate() {
        if id == query {
            continue;
        }
        let key = Reverse((
            score(&rows[query], row).clamp(0.0, 1.0).to_bits(),
            Reverse(id),
        ));
        if heap.len() < 50 {
            heap.push(key)
        } else if key < *heap.peek().unwrap() {
            *heap.peek_mut().unwrap() = key;
        }
    }
    heap.into_sorted_vec().into_iter().map(|r| r.0).collect()
}
