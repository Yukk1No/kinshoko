//! PixAI v1.0 的预处理（`tagger_pipeline.rescale_pad`），移植自 `tools/tagger-probe`。
//!
//! 透明像素先叠在白底上；最长边缩放到 1008（向下取整），保持比例，双线性；居中放在黑底画布上；
//! RGB、CHW，`(x/255 - 0.5)/0.5`，所以留白是 −1。已知差异：缩放核与 PyTorch 的抗锯齿不同，
//! 少数贴近阈值的标签会翻转（#6：8 张图 449 个标签中 4 个）。

use fast_image_resize as fr;
use image::{DynamicImage, GenericImageView};

pub const SIDE: u32 = 1008;

pub struct Prepared {
    pub shape: [usize; 4],
    pub data: Vec<f32>,
}

const NORM_LUT: [f32; 256] = {
    let mut lut = [0.0f32; 256];
    let mut i = 0;
    while i < 256 {
        lut[i] = (i as f32 / 255.0 - 0.5) / 0.5;
        i += 1;
    }
    lut
};

fn bilinear_options() -> fr::ResizeOptions {
    fr::ResizeOptions::new().resize_alg(fr::ResizeAlg::Convolution(fr::FilterType::Bilinear))
}

fn allocate_canvas() -> Vec<f32> {
    vec![-1.0f32; 3 * (SIDE * SIDE) as usize]
}

fn write_rgb_chw(pixels: &[u8], nw: u32, left: u32, top: u32) -> Vec<f32> {
    let n = (SIDE * SIDE) as usize;
    let mut data = allocate_canvas();
    let (plane_r, rest) = data.split_at_mut(n);
    let (plane_g, plane_b) = rest.split_at_mut(n);

    let nw_usize = nw as usize;
    let row_bytes = nw_usize * 3;
    for (y, row) in pixels.chunks_exact(row_bytes).enumerate() {
        let dst_start = (y + top as usize) * SIDE as usize + left as usize;
        let dst_r = &mut plane_r[dst_start..dst_start + nw_usize];
        let dst_g = &mut plane_g[dst_start..dst_start + nw_usize];
        let dst_b = &mut plane_b[dst_start..dst_start + nw_usize];
        for (x, px) in row.as_chunks::<3>().0.iter().enumerate() {
            dst_r[x] = NORM_LUT[px[0] as usize];
            dst_g[x] = NORM_LUT[px[1] as usize];
            dst_b[x] = NORM_LUT[px[2] as usize];
        }
    }
    data
}

fn write_premul_rgba_on_white_chw(pixels: &[u8], nw: u32, left: u32, top: u32) -> Vec<f32> {
    let n = (SIDE * SIDE) as usize;
    let mut data = allocate_canvas();
    let (plane_r, rest) = data.split_at_mut(n);
    let (plane_g, plane_b) = rest.split_at_mut(n);

    let nw_usize = nw as usize;
    let row_bytes = nw_usize * 4;
    for (y, row) in pixels.chunks_exact(row_bytes).enumerate() {
        let dst_start = (y + top as usize) * SIDE as usize + left as usize;
        let dst_r = &mut plane_r[dst_start..dst_start + nw_usize];
        let dst_g = &mut plane_g[dst_start..dst_start + nw_usize];
        let dst_b = &mut plane_b[dst_start..dst_start + nw_usize];
        for (x, px) in row.as_chunks::<4>().0.iter().enumerate() {
            let inv_a = 255 - px[3];
            dst_r[x] = NORM_LUT[px[0].saturating_add(inv_a) as usize];
            dst_g[x] = NORM_LUT[px[1].saturating_add(inv_a) as usize];
            dst_b[x] = NORM_LUT[px[2].saturating_add(inv_a) as usize];
        }
    }
    data
}

fn write_straight_rgba_on_white_chw(pixels: &[u8], nw: u32, left: u32, top: u32) -> Vec<f32> {
    let n = (SIDE * SIDE) as usize;
    let mut data = allocate_canvas();
    let (plane_r, rest) = data.split_at_mut(n);
    let (plane_g, plane_b) = rest.split_at_mut(n);

    let nw_usize = nw as usize;
    let row_bytes = nw_usize * 4;
    for (y, row) in pixels.chunks_exact(row_bytes).enumerate() {
        let dst_start = (y + top as usize) * SIDE as usize + left as usize;
        let dst_r = &mut plane_r[dst_start..dst_start + nw_usize];
        let dst_g = &mut plane_g[dst_start..dst_start + nw_usize];
        let dst_b = &mut plane_b[dst_start..dst_start + nw_usize];
        for (x, px) in row.as_chunks::<4>().0.iter().enumerate() {
            let a = px[3] as u32;
            let bg = 255 * (255 - a);
            dst_r[x] = NORM_LUT[((px[0] as u32 * a + bg + 127) / 255) as usize];
            dst_g[x] = NORM_LUT[((px[1] as u32 * a + bg + 127) / 255) as usize];
            dst_b[x] = NORM_LUT[((px[2] as u32 * a + bg + 127) / 255) as usize];
        }
    }
    data
}

fn prepare_rgb(pixels: &[u8], w: u32, h: u32, nw: u32, nh: u32, left: u32, top: u32) -> Vec<f32> {
    if (nw, nh) == (w, h) {
        return write_rgb_chw(pixels, nw, left, top);
    }
    let src = fr::images::ImageRef::new(w, h, pixels, fr::PixelType::U8x3)
        .expect("RGB8 source dimensions match buffer length");
    let mut dst = fr::images::Image::new(nw, nh, fr::PixelType::U8x3);
    let mut resizer = fr::Resizer::new();
    resizer
        .resize(&src, &mut dst, &bilinear_options())
        .expect("RGB8 resize dimensions and pixel types match");
    write_rgb_chw(dst.buffer(), nw, left, top)
}

fn prepare_rgba_borrowed(
    pixels: &[u8],
    w: u32,
    h: u32,
    nw: u32,
    nh: u32,
    left: u32,
    top: u32,
) -> Vec<f32> {
    if (nw, nh) == (w, h) {
        return write_straight_rgba_on_white_chw(pixels, nw, left, top);
    }
    let src = fr::images::ImageRef::new(w, h, pixels, fr::PixelType::U8x4)
        .expect("RGBA8 source dimensions match buffer length");
    let mut premul = fr::images::Image::new(w, h, fr::PixelType::U8x4);
    fr::MulDiv::new()
        .multiply_alpha(&src, &mut premul)
        .expect("RGBA8 premultiplication dimensions and pixel types match");
    let mut dst = fr::images::Image::new(nw, nh, fr::PixelType::U8x4);
    let mut resizer = fr::Resizer::new();
    resizer
        .resize(&premul, &mut dst, &bilinear_options())
        .expect("RGBA8 resize dimensions and pixel types match");
    write_premul_rgba_on_white_chw(dst.buffer(), nw, left, top)
}

fn prepare_rgba_owned(
    mut pixels: Vec<u8>,
    w: u32,
    h: u32,
    nw: u32,
    nh: u32,
    left: u32,
    top: u32,
) -> Vec<f32> {
    if (nw, nh) == (w, h) {
        return write_straight_rgba_on_white_chw(&pixels, nw, left, top);
    }
    let mut premul = fr::images::Image::from_slice_u8(w, h, &mut pixels, fr::PixelType::U8x4)
        .expect("RGBA8 source dimensions match buffer length");
    fr::MulDiv::new()
        .multiply_alpha_inplace(&mut premul)
        .expect("RGBA8 in-place premultiplication pixel type matches");
    let mut dst = fr::images::Image::new(nw, nh, fr::PixelType::U8x4);
    let mut resizer = fr::Resizer::new();
    resizer
        .resize(&premul, &mut dst, &bilinear_options())
        .expect("RGBA8 resize dimensions and pixel types match");
    write_premul_rgba_on_white_chw(dst.buffer(), nw, left, top)
}

pub fn prepare(img: &DynamicImage) -> Prepared {
    let (w, h) = img.dimensions();
    let r = (SIDE as f64 / h as f64).min(SIDE as f64 / w as f64);
    let (nw, nh) = (
        ((w as f64 * r) as u32).clamp(1, SIDE),
        ((h as f64 * r) as u32).clamp(1, SIDE),
    );
    let (left, top) = ((SIDE - nw) / 2, (SIDE - nh) / 2);

    let data = match img {
        DynamicImage::ImageRgb8(rgb) => prepare_rgb(rgb.as_raw(), w, h, nw, nh, left, top),
        DynamicImage::ImageRgba8(rgba) => {
            prepare_rgba_borrowed(rgba.as_raw(), w, h, nw, nh, left, top)
        }
        other if !other.color().has_alpha() => {
            let rgb = other.to_rgb8();
            prepare_rgb(rgb.as_raw(), w, h, nw, nh, left, top)
        }
        other => {
            let rgba = other.to_rgba8();
            prepare_rgba_owned(rgba.into_raw(), w, h, nw, nh, left, top)
        }
    };

    Prepared {
        shape: [1, 3, SIDE as usize, SIDE as usize],
        data,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{GrayImage, Luma, Rgb, RgbImage, Rgba, RgbaImage};

    fn at(p: &Prepared, c: usize, x: u32, y: u32) -> f32 {
        let n = (SIDE * SIDE) as usize;
        p.data[c * n + (y * SIDE + x) as usize]
    }

    #[test]
    fn a_wide_image_is_scaled_to_1008_and_padded_black_above_and_below() {
        // 2016 × 1008 的纯红图：缩到 1008 × 504，上下各留 252 行。
        let img =
            DynamicImage::ImageRgba8(RgbaImage::from_pixel(2016, 1008, Rgba([255, 0, 0, 255])));
        let p = prepare(&img);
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
        let p = prepare(&img);
        for c in 0..3 {
            assert_eq!(at(&p, c, 10, 10), 1.0);
        }
    }

    #[test]
    fn opaque_rgb8_fast_path_scales_and_pads() {
        // 1008 × 2016 的纯绿图：缩到 504 × 1008，左右各留 252 列。
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(1008, 2016, Rgb([0, 255, 0])));
        let p = prepare(&img);
        assert_eq!(p.shape, [1, 3, 1008, 1008]);
        assert_eq!(at(&p, 1, 251, 500), -1.0, "左侧留白为 −1");
        assert_eq!(at(&p, 0, 252, 500), -1.0, "红通道 0 → −1");
        assert_eq!(at(&p, 1, 252, 500), 1.0, "绿通道 255 → 1");
        assert_eq!(at(&p, 2, 252, 500), -1.0, "蓝通道 0 → −1");
        assert_eq!(at(&p, 1, 755, 500), 1.0);
        assert_eq!(at(&p, 1, 756, 500), -1.0, "右侧留白为 −1");
    }

    #[test]
    fn grayscale_luma8_converts_and_scales_equally_across_channels() {
        let img = DynamicImage::ImageLuma8(GrayImage::from_pixel(2016, 2016, Luma([128])));
        let p = prepare(&img);
        let expected = NORM_LUT[128];
        for c in 0..3 {
            assert_eq!(at(&p, c, 0, 0), expected);
            assert_eq!(at(&p, c, 504, 504), expected);
            assert_eq!(at(&p, c, 1007, 1007), expected);
        }
    }

    #[test]
    fn semitransparent_rgba8_edges_avoid_dark_fringing_on_white() {
        // 左半不透明纯白，右半透明黑（RGB=0, A=0）：预乘缩放后叠白底，边界处应仍接近纯白，不出现灰黑边。
        let mut rgba = RgbaImage::from_pixel(2016, 2016, Rgba([0, 0, 0, 0]));
        for y in 0..2016 {
            for x in 0..1008 {
                rgba.put_pixel(x, y, Rgba([255, 255, 255, 255]));
            }
        }
        let p = prepare(&DynamicImage::ImageRgba8(rgba));
        for x in 500..=508 {
            for c in 0..3 {
                assert!(
                    at(&p, c, x, 504) >= 0.99,
                    "x={x}, c={c}: expected near-white >= 0.99, got {}",
                    at(&p, c, x, 504)
                );
            }
        }

        // 半透明红色（255, 0, 0, 128）缩放到 1008×1008 后叠白底：R≈255 (1.0), G/B≈127 (~0.0)。
        let semi =
            DynamicImage::ImageRgba8(RgbaImage::from_pixel(2016, 2016, Rgba([255, 0, 0, 128])));
        let ps = prepare(&semi);
        assert!((at(&ps, 0, 500, 500) - 1.0).abs() < 0.02);
        assert!(at(&ps, 1, 500, 500).abs() < 0.02);
        assert!(at(&ps, 2, 500, 500).abs() < 0.02);
    }

    #[test]
    fn luma_alpha8_premultiplies_in_place_and_composites_onto_white() {
        let img = DynamicImage::ImageLumaA8(image::GrayAlphaImage::from_pixel(
            2016,
            2016,
            image::LumaA([0, 128]),
        ));
        let p = prepare(&img);
        for c in 0..3 {
            // 黑色半透明（0, A=128）叠在白底上 → ~127 → 归一化约 0.0。
            assert!(at(&p, c, 504, 504).abs() < 0.02);
        }
    }

    #[test]
    fn exact_1008x1008_skips_resize_and_preserves_pixels() {
        let mut rgb = RgbImage::from_pixel(SIDE, SIDE, Rgb([10, 20, 30]));
        rgb.put_pixel(0, 0, Rgb([255, 0, 128]));
        let p_rgb = prepare(&DynamicImage::ImageRgb8(rgb));
        assert_eq!(at(&p_rgb, 0, 0, 0), NORM_LUT[255]);
        assert_eq!(at(&p_rgb, 1, 0, 0), NORM_LUT[0]);
        assert_eq!(at(&p_rgb, 2, 0, 0), NORM_LUT[128]);
        assert_eq!(at(&p_rgb, 0, 100, 100), NORM_LUT[10]);

        let rgba = RgbaImage::from_pixel(SIDE, SIDE, Rgba([255, 0, 0, 128]));
        let p_rgba = prepare(&DynamicImage::ImageRgba8(rgba));
        assert_eq!(at(&p_rgba, 0, 100, 100), NORM_LUT[255]);
        assert_eq!(at(&p_rgba, 1, 100, 100), NORM_LUT[127]);
        assert_eq!(at(&p_rgba, 2, 100, 100), NORM_LUT[127]);
    }

    #[test]
    fn extreme_aspect_ratio_clamps_to_1px_and_centers_safely() {
        // 4000 × 1 的极端长条图：缩放后 nh 被夹到 1，top = (1008 - 1) / 2 = 503。
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(4000, 1, Rgb([255, 255, 255])));
        let p = prepare(&img);
        assert_eq!(at(&p, 0, 500, 502), -1.0);
        assert_eq!(at(&p, 0, 500, 503), 1.0);
        assert_eq!(at(&p, 0, 500, 504), -1.0);
    }

    #[test]
    #[ignore]
    fn bench_4000x6000_preprocessing() {
        use std::time::Instant;
        let rgb = DynamicImage::ImageRgb8(RgbImage::from_pixel(4000, 6000, Rgb([120, 180, 240])));
        let rgba = DynamicImage::ImageRgba8(RgbaImage::from_pixel(
            4000,
            6000,
            Rgba([120, 180, 240, 128]),
        ));

        let _ = std::hint::black_box(prepare(&rgb));
        let _ = std::hint::black_box(prepare(&rgba));

        let iters = 5;
        let t0 = Instant::now();
        for _ in 0..iters {
            let p = std::hint::black_box(prepare(&rgb));
            assert_eq!(p.shape, [1, 3, 1008, 1008]);
        }
        let rgb_ms = t0.elapsed().as_secs_f64() * 1000.0 / iters as f64;

        let t1 = Instant::now();
        for _ in 0..iters {
            let p = std::hint::black_box(prepare(&rgba));
            assert_eq!(p.shape, [1, 3, 1008, 1008]);
        }
        let rgba_ms = t1.elapsed().as_secs_f64() * 1000.0 / iters as f64;

        println!("4000x6000 opaque RGB8:       {rgb_ms:.2} ms/img");
        println!("4000x6000 transparent RGBA8: {rgba_ms:.2} ms/img");
    }
}
