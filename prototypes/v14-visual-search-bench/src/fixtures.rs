use image::{GrayImage, Luma, codecs::jpeg::JpegEncoder, imageops::*};

pub struct Rng(pub u64);
impl Rng {
    pub fn next(&mut self) -> u32 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.0 >> 32) as u32
    }
    pub fn below(&mut self, n: u32) -> u32 {
        self.next() % n
    }
}

// Outlined ellipses, panels and diagonals on a shared gradient. Every eighth
// scene deliberately leaves large empty areas. Never draw a seed or watermark.
pub fn scene(id: usize) -> GrayImage {
    let (w, h) = (480, 384);
    let mut rng = Rng(id as u64 + 1234);
    let mut im = GrayImage::from_fn(w, h, |x, y| Luma([(100 + x / 12 + y / 6) as u8]));
    for _ in 0..if id.is_multiple_of(8) { 12 } else { 105 } {
        let (x, y) = (rng.below(w), rng.below(h));
        let (a, b) = (6 + rng.below(64), 5 + rng.below(49));
        let fill = (35 + rng.below(215)) as u8;
        let shape = rng.below(3);
        for j in y.saturating_sub(b)..(y + b + 1).min(h) {
            for i in x.saturating_sub(a)..(x + a + 1).min(w) {
                let dx = i.abs_diff(x) as f32 / a as f32;
                let dy = j.abs_diff(y) as f32 / b as f32;
                let d = match shape {
                    0 => dx * dx + dy * dy,
                    1 => dx + dy,
                    _ => dx.max(dy),
                };
                if d <= 1.0 {
                    im.put_pixel(i, j, Luma([if d > 0.89 { 18 } else { fill }]))
                }
            }
        }
    }
    im
}

pub const CASES: [&str; 10] = [
    "original", "crop70", "crop40", "crop25", "resize", "jpeg", "light", "chat", "mixed25",
    "absent",
];
fn jpeg(im: &GrayImage, q: u8) -> GrayImage {
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, q)
        .encode_image(im)
        .unwrap();
    image::load_from_memory(&bytes).unwrap().into_luma8()
}
pub fn transform(im: &GrayImage, id: usize, case: &str) -> GrayImage {
    let mut rng = Rng(90113 + id as u64);
    let crop = |rng: &mut Rng, area: f32| {
        let w = (im.width() as f32 * area.sqrt()).round() as u32;
        let h = (im.height() as f32 * area.sqrt()).round() as u32;
        crop_imm(
            im,
            rng.below(im.width() - w + 1),
            rng.below(im.height() - h + 1),
            w,
            h,
        )
        .to_image()
    };
    match case {
        "original" => im.clone(),
        "crop70" => crop(&mut rng, 0.70),
        "crop40" => crop(&mut rng, 0.40),
        "crop25" => crop(&mut rng, 0.25),
        "resize" => resize(im, 216, 173, FilterType::Triangle),
        "jpeg" => jpeg(&jpeg(im, 82), 35),
        "light" => brighten(im, 18),
        "mixed25" => jpeg(
            &brighten(
                &resize(&crop(&mut rng, 0.25), 168, 134, FilterType::Triangle),
                18,
            ),
            40,
        ),
        "chat" => {
            let mut canvas = GrayImage::from_pixel(360, 384, Luma([230]));
            replace(
                &mut canvas,
                &resize(im, 288, 230, FilterType::Triangle),
                36,
                60,
            );
            for y in [17, 32, 318, 336] {
                for x in 18..18 + rng.below(200) + 80 {
                    if rng.below(3) > 0 {
                        for j in 0..8 {
                            canvas.put_pixel(x, y + j, Luma([60]))
                        }
                    }
                }
            }
            jpeg(&canvas, 55)
        }
        "absent" => scene(id + 100000),
        _ => unreachable!(),
    }
}
