//! PixAI v1.0 的预处理（`tagger_pipeline.rescale_pad`），移植自 `tools/tagger-probe`。
//!
//! 透明像素先叠在白底上；最长边缩放到 1008（向下取整），保持比例，双线性；居中放在黑底画布上；
//! RGB、CHW，`(x/255 - 0.5)/0.5`，所以留白是 −1。已知差异：缩放核与 PyTorch 的抗锯齿不同，
//! 少数贴近阈值的标签会翻转（#6：8 张图 449 个标签中 4 个）。

use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, Rgb, Rgba};

pub const SIDE: u32 = 1008;

pub struct Prepared {
    pub shape: [usize; 4],
    pub data: Vec<f32>,
}

// Composite before filtering, without materializing either full-size conversion.
struct OnWhite<'a, I>(&'a I);

impl<I: GenericImageView<Pixel = Rgba<u8>>> GenericImageView for OnWhite<'_, I> {
    type Pixel = Rgb<u8>;

    fn dimensions(&self) -> (u32, u32) {
        self.0.dimensions()
    }

    fn get_pixel(&self, x: u32, y: u32) -> Self::Pixel {
        let Rgba([r, g, b, alpha]) = self.0.get_pixel(x, y);
        if alpha == 255 {
            return Rgb([r, g, b]);
        }
        let a = alpha as f32 / 255.0;
        let mix = |c: u8| (c as f32 * a + 255.0 * (1.0 - a)).round() as u8;
        Rgb([mix(r), mix(g), mix(b)])
    }
}

impl Default for Prepared {
    fn default() -> Self {
        Self {
            shape: [1, 3, SIDE as usize, SIDE as usize],
            data: vec![-1.0; 3 * (SIDE * SIDE) as usize],
        }
    }
}

impl Prepared {
    pub fn prepare(&mut self, img: DynamicImage) {
        let (w, h) = img.dimensions();
        let r = (SIDE as f64 / h as f64).min(SIDE as f64 / w as f64);
        let (nw, nh) = (
            ((w as f64 * r) as u32).clamp(1, SIDE),
            ((h as f64 * r) as u32).clamp(1, SIDE),
        );
        let resized = image::imageops::resize(&OnWhite(&img), nw, nh, FilterType::Triangle);
        drop(img);
        let (left, top) = ((SIDE - nw) / 2, (SIDE - nh) / 2);
        let n = (SIDE * SIDE) as usize;
        // Only the padding survives the pixel loop. Clear both sides independently
        // because an odd gap leaves an extra pixel on the right or bottom.
        let start = (top * SIDE) as usize;
        let end = ((top + nh) * SIDE) as usize;
        for plane in self.data.chunks_exact_mut(n) {
            plane[..start].fill(-1.0);
            plane[end..].fill(-1.0);
            if nw < SIDE {
                for row in plane[start..end].as_chunks_mut::<{ SIDE as usize }>().0 {
                    row[..left as usize].fill(-1.0);
                    row[(left + nw) as usize..].fill(-1.0);
                }
            }
        }
        for (x, y, p) in resized.enumerate_pixels() {
            let i = ((y + top) * SIDE + x + left) as usize;
            for c in 0..3 {
                self.data[c * n + i] = (p[c] as f32 / 255.0 - 0.5) / 0.5;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{RgbImage, RgbaImage};

    // Freeze the eager pipeline as an independent, bit-for-bit model input oracle.
    fn flatten_on_white(img: &DynamicImage) -> RgbImage {
        let rgba = img.to_rgba8();
        let mut out = RgbImage::new(rgba.width(), rgba.height());
        for (x, y, p) in rgba.enumerate_pixels() {
            let a = p[3] as f32 / 255.0;
            let mix = |c: u8| (c as f32 * a + 255.0 * (1.0 - a)).round() as u8;
            out.put_pixel(x, y, Rgb([mix(p[0]), mix(p[1]), mix(p[2])]));
        }
        out
    }

    fn reference(img: &DynamicImage) -> Prepared {
        let rgb = flatten_on_white(img);
        let (w, h) = (rgb.width(), rgb.height());
        let r = (SIDE as f64 / h as f64).min(SIDE as f64 / w as f64);
        let (nw, nh) = (
            ((w as f64 * r) as u32).clamp(1, SIDE),
            ((h as f64 * r) as u32).clamp(1, SIDE),
        );
        let resized = if (nw, nh) == (w, h) {
            rgb
        } else {
            image::imageops::resize(&rgb, nw, nh, FilterType::Triangle)
        };
        let (left, top) = ((SIDE - nw) / 2, (SIDE - nh) / 2);
        let n = (SIDE * SIDE) as usize;
        let mut data = vec![-1f32; 3 * n];
        for (x, y, p) in resized.enumerate_pixels() {
            let i = ((y + top) * SIDE + x + left) as usize;
            for c in 0..3 {
                data[c * n + i] = (p[c] as f32 / 255.0 - 0.5) / 0.5;
            }
        }
        Prepared {
            shape: [1, 3, SIDE as usize, SIDE as usize],
            data,
        }
    }

    #[test]
    fn model_input_matches_eager_compositing_bit_for_bit() {
        let rgba = RgbaImage::from_fn(1271, 319, |x, y| {
            Rgba([x as u8, y as u8, (x ^ y) as u8, (3 * x + y) as u8])
        });
        let gray = image::ImageBuffer::from_fn(9, 23, |x, y| {
            image::LumaA([(x * 3089 + y) as u16, (y * 2903 + x) as u16])
        });
        // One red pixel encoded as a four-component JPEG (ImageMagick -colorspace CMYK).
        let jpeg = include_bytes!("../tests/fixtures/cmyk-red.jpg");
        assert!(image::load_from_memory(&jpeg[..16]).is_err());
        let cmyk = image::load_from_memory(jpeg).unwrap();
        let Rgba([r, g, b, a]) = cmyk.get_pixel(0, 0);
        assert!(r > 245 && g < 10 && b < 10 && a == 255);
        let mut actual = Prepared::default();
        let buffer = actual.data.as_ptr();
        for img in [
            cmyk,
            DynamicImage::new_rgba8(SIDE, SIDE),
            DynamicImage::ImageRgba8(rgba),
            DynamicImage::ImageLumaA16(gray),
            DynamicImage::new_luma8(1, 8192),
            DynamicImage::new_rgba8(8192, 1),
            DynamicImage::ImageRgb8(RgbImage::from_pixel(SIDE, 7, Rgb([13, 67, 201]))),
        ] {
            let expected = reference(&img);
            actual.prepare(img);
            assert_eq!(actual.data.as_ptr(), buffer);
            assert_eq!(actual.shape, expected.shape);
            assert_eq!(actual.data.len(), expected.data.len());
            for (i, (a, b)) in actual.data.iter().zip(expected.data).enumerate() {
                assert_eq!(a.to_bits(), b.to_bits(), "tensor element {i}");
            }
        }
    }

    #[test]
    fn compositing_reads_only_the_requested_source_pixel() {
        use std::cell::Cell;

        struct LargeImage(Cell<u32>);

        impl GenericImageView for LargeImage {
            type Pixel = Rgba<u8>;

            fn dimensions(&self) -> (u32, u32) {
                (12000, 8000)
            }

            fn get_pixel(&self, x: u32, y: u32) -> Self::Pixel {
                assert_eq!((x, y), (11999, 7999));
                self.0.set(self.0.get() + 1);
                Rgba([0, 255, 0, 128])
            }
        }

        let source = LargeImage(Cell::new(0));
        let view = OnWhite(&source);
        assert_eq!(view.dimensions(), (12000, 8000));
        assert_eq!(source.0.get(), 0);
        assert_eq!(view.get_pixel(11999, 7999), Rgb([127, 255, 127]));
        assert_eq!(source.0.get(), 1);
    }

    fn at(p: &Prepared, c: usize, x: u32, y: u32) -> f32 {
        let n = (SIDE * SIDE) as usize;
        p.data[c * n + (y * SIDE + x) as usize]
    }

    #[test]
    fn a_wide_image_is_scaled_to_1008_and_padded_black_above_and_below() {
        // 2016 × 1008 的纯红图：缩到 1008 × 504，上下各留 252 行。
        let img =
            DynamicImage::ImageRgba8(RgbaImage::from_pixel(2016, 1008, Rgba([255, 0, 0, 255])));
        let mut p = Prepared::default();
        p.prepare(img);
        assert_eq!(p.shape, [1, 3, 1008, 1008]);
        assert_eq!(at(&p, 0, 500, 0), -1.0, "留白是黑色（归一化后 −1）");
        assert_eq!(at(&p, 0, 500, 251), -1.0);
        assert_eq!(at(&p, 0, 500, 252), 1.0, "红通道 255 → 1");
        assert_eq!(at(&p, 1, 500, 252), -1.0, "绿通道 0 → −1");
        assert_eq!(at(&p, 0, 500, 755), 1.0);
        assert_eq!(at(&p, 0, 500, 756), -1.0);
    }

    #[test]
    fn transparent_pixels_become_white() {
        let img = DynamicImage::ImageRgba8(RgbaImage::from_pixel(1008, 1008, Rgba([0, 0, 0, 0])));
        let mut p = Prepared::default();
        p.prepare(img);
        for c in 0..3 {
            assert_eq!(at(&p, c, 10, 10), 1.0);
        }
    }
}
