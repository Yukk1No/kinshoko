// Narrow harness for the v1.3.1 pixel algorithm, codec and their tests.
// Data types and separation below mirror library/palette/mod.rs at bf21cfbd.
// This keeps the benchmark independent of the application and Tauri.
#![allow(dead_code)]
#[rustfmt::skip]
#[path="../../../crates/kinshoko-core/src/library/palette/codec.rs"]
mod codec;
#[rustfmt::skip]
#[path="../../../crates/kinshoko-core/src/library/palette/extract.rs"]
mod extract;
#[rustfmt::skip]
#[path="../../../crates/kinshoko-core/src/library/palette/oklab.rs"]
mod oklab;
use oklab::Oklab;
const MAIN: usize = 5;
const SLOTS: usize = MAIN + 1;

const WHOLE: u16 = 4095;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImagePalette {
    slots: [Option<PaletteSlot>; SLOTS],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PaletteSlot {
    rgb: [u8; 3],
    area: u16,
    share: u16,
    weight: u8,
    kind: SlotKind,
    searchable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SlotKind {
    Subject,
    Backdrop,
    Accent,
}

impl ImagePalette {
    const COLOURLESS: ImagePalette = ImagePalette {
        slots: [None; SLOTS],
    };

    pub fn is_colourless(&self) -> bool {
        self.slots[0].is_none()
    }

    pub fn slots(&self) -> impl Iterator<Item = &PaletteSlot> {
        self.slots.iter().flatten()
    }

    pub fn accent(&self) -> Option<&PaletteSlot> {
        self.slots[MAIN].as_ref()
    }
}

impl PaletteSlot {
    pub fn rgb(&self) -> [u8; 3] {
        self.rgb
    }

    pub fn area(&self) -> f32 {
        f32::from(self.area) / f32::from(WHOLE)
    }

    pub fn share(&self) -> f32 {
        f32::from(self.share) / f32::from(WHOLE)
    }

    pub fn weight(&self) -> f32 {
        f32::from(self.weight) / 255.0
    }

    pub fn is_accent(&self) -> bool {
        self.kind == SlotKind::Accent
    }

    pub fn is_backdrop(&self) -> bool {
        self.kind == SlotKind::Backdrop
    }

    pub fn is_searchable(&self) -> bool {
        self.searchable
    }
}
fn separation(x: Oklab, y: Oklab) -> f32 {
    const CHROMA: f32 = 1.5;
    let chroma = (x.a - y.a).hypot(x.b - y.b) * CHROMA;
    (x.l - y.l).hypot(chroma)
}

const APART: f32 = 0.088;

use crate::fidelity::render::ColourSample;
use crate::fixtures::Rng;
use image::{GrayImage, Rgba, Rgba32FImage, imageops::*};

// Colourise the grayscale fixture with a deterministic six-ink ramp.
// This starts at the sample seam, bypassing original-file decode and ICC.
pub fn card(im: &GrayImage, id: usize) -> [[f32; 4]; 6] {
    let gray = resize(im, 192, 154, FilterType::Triangle);
    let mut rng = Rng(93021 + id as u64);
    let inks: [[f32; 3]; 6] = std::array::from_fn(|i| {
        std::array::from_fn(|_| {
            crate::fidelity::profiles::srgb_eotf((i as f32 * 30.0 + rng.below(105) as f32) / 255.0)
        })
    });
    let average = Rgba32FImage::from_fn(192, 154, |x, y| {
        let [r, g, b] = inks[gray.get_pixel(x, y)[0] as usize * 6 / 256];
        Rgba([r, g, b, 1.0])
    });
    let bytes = extract::extract(&ColourSample {
        points: average.clone(),
        average,
    })
    .encode();
    let decoded = ImagePalette::decode(&bytes).unwrap();
    let mut slots = [[0.0; 4]; 6];
    for (out, s) in slots.iter_mut().zip(decoded.slots()) {
        let c = Oklab::from_rgb(s.rgb());
        *out = [c.l, c.a, c.b, s.share()];
    }
    slots
}
