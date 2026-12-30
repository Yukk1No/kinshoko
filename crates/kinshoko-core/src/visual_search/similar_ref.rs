//! Cache only layout and edge statistics. Expand the existing palette once
//! per snapshot and project current technique/lighting tags at scan preparation.
use crate::library::ImagePalette;
use image::GrayImage;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

const DOMAIN: &[u8] = b"spatial-luma-v1";

#[derive(Clone, Copy)]
pub struct Spatial([u8; 80]);

impl Spatial {
    /// Supply an upright opaque SDR sample with longest edge at most 480.
    pub fn extract(im: &GrayImage) -> Option<Self> {
        let (w, h) = im.dimensions();
        if w.min(h) < 8 || w.max(h) > 480 {
            return None;
        }
        Some(Self(spatial(im)))
    }

    pub fn encode(&self, sha: &[u8; 32]) -> [u8; 112] {
        let mut bytes = [0; 112];
        bytes[..80].copy_from_slice(&self.0);
        bytes[80..].copy_from_slice(&super::proof(DOMAIN, sha, &self.0));
        bytes
    }

    pub fn decode(sha: &[u8; 32], bytes: &[u8]) -> Option<Self> {
        if bytes.len() != 112 {
            return None;
        }
        Some(Self(super::checked(DOMAIN, sha, bytes)?.try_into().ok()?))
    }
}

impl Reference {
    /// Tags are a shared bit mask of allowed technique and lighting identities.
    /// Zero denotes missing tags. Skip colourless pages.
    pub fn new(grid: Spatial, card: &ImagePalette, tags: u64) -> Option<Self> {
        if card.is_colourless() {
            return None;
        }
        let mut colors = [[0.; 4]; 6];
        for (out, slot) in colors.iter_mut().zip(card.slots()) {
            let [l, a, b] = oklab(slot.rgb());
            *out = [l, a, b, slot.share()];
        }
        Some(Self {
            spatial: grid.0,
            colors,
            tags,
        })
    }
}

// Same D65 and L_r coefficients as the private library/palette/oklab module.
fn oklab(rgb: [u8; 3]) -> [f32; 3] {
    let [r, g, b] = rgb.map(|v| crate::fidelity::profiles::srgb_eotf(v as f32 / 255.));
    let l = (0.412_221_46 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
    let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
    let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
    [
        toe(0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s),
        1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
        0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
    ]
}
fn toe(l: f32) -> f32 {
    const K1: f32 = 0.206;
    const K2: f32 = 0.03;
    const K3: f32 = (1.0 + K1) / (1.0 + K2);
    let t = K3 * l - K1;
    0.5 * (t + (t * t + 4.0 * K2 * K3 * l).sqrt())
}
#[derive(Clone)]
pub struct Reference {
    spatial: [u8; 80],
    colors: [[f32; 4]; 6],
    tags: u64,
}

fn spatial(im: &GrayImage) -> [u8; 80] {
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

/// Combine palette, light and edge similarity with tag Jaccard when available.
pub fn score(a: &Reference, b: &Reference) -> f32 {
    let diff = |i: usize| u32::from(a.spatial[i].abs_diff(b.spatial[i]));
    let light = 1.0 - (0..64).map(diff).sum::<u32>() as f32 / (64.0 * 255.0);
    let edge = 1.0 - (64..80).map(diff).sum::<u32>() as f32 / (8.0 * 255.0);
    let visual = 0.35 * color(a, b).clamp(0.0, 1.0) + 0.25 * light + 0.10 * edge;
    if a.tags == 0 || b.tags == 0 {
        return visual / 0.70;
    }
    visual + 0.30 * (a.tags & b.tags).count_ones() as f32 / (a.tags | b.tags).count_ones() as f32
}

// Positive scores sort by IEEE bits, smaller row IDs win a tie.
#[derive(Debug, PartialEq)]
pub struct Match {
    pub row: usize,
    pub score: f32,
}

/// Best 50 other pages, assuming one ready row per visible content hash.
/// Missing seed returns no results. Equal scores prefer smaller snapshot rows.
pub fn scan(rows: &[Reference], query: usize) -> Vec<Match> {
    let Some(seed) = rows.get(query) else {
        return Vec::new();
    };
    let mut heap = BinaryHeap::with_capacity(51);
    for (id, row) in rows.iter().enumerate() {
        if id == query {
            continue;
        }
        let key = Reverse((score(seed, row).clamp(0.0, 1.0).to_bits(), Reverse(id)));
        if heap.len() < 50 {
            heap.push(key)
        } else if key < *heap.peek().unwrap() {
            *heap.peek_mut().unwrap() = key;
        }
    }
    heap.into_sorted_vec()
        .into_iter()
        .map(|Reverse((bits, Reverse(row)))| Match {
            row,
            score: f32::from_bits(bits),
        })
        .collect()
}
