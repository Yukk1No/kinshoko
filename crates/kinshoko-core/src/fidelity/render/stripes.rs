//! Streaming RGB8/RGBA8 PNG decoder and separable Lanczos3 in biased linear u16.
//! Headroom on both sides of [0,1] preserves the negative lobes between FIR's two passes.
use super::*;

const ROWS: u32 = 8;
const INPUT_ROWS: u32 = 32;
const MIB: u64 = 1 << 20;
const ZERO: f64 = 16_384.;
const WHITE: f64 = 32_767.;

fn input_table() -> &'static [u16; 256] {
    static TABLE: OnceLock<[u16; 256]> = OnceLock::new();
    TABLE.get_or_init(|| {
        std::array::from_fn(|i| {
            let v = i as f64 / 255.;
            let linear = if v <= 0.04045 {
                v / 12.92
            } else {
                ((v + 0.055) / 1.055).powf(2.4)
            };
            (ZERO + WHITE * linear).round() as u16
        })
    })
}

fn output_table() -> &'static [u8] {
    static TABLE: OnceLock<Vec<u8>> = OnceLock::new();
    TABLE.get_or_init(|| {
        (0..=u16::MAX)
            .map(|i| {
                let v = ((i as f64 - ZERO) / WHITE).clamp(0., 1.);
                let encoded = if v <= 0.0031308 {
                    12.92 * v
                } else {
                    1.055 * v.powf(1. / 2.4) - 0.055
                };
                (encoded * 255.).round() as u8
            })
            .collect()
    })
}

// Accept only known container statements. This also rejects interlaced, palette, APNG
// (including single-frame), tRNS, eXIf, and ignored or unrecognised colour declarations.
pub(super) fn plain_rgb_png(bytes: &[u8], inspection: &Inspection, mode: Downscale) -> bool {
    plain_png(bytes, inspection, mode, false)
}

fn plain_png(bytes: &[u8], inspection: &Inspection, mode: Downscale, bounded: bool) -> bool {
    let d = &inspection.description;
    let color = if d.alpha { 6 } else { 2 };
    if mode != Downscale::LinearLight
        || inspection.format != ImageFormat::Png
        || d.bit_depth != 8
        || d.colour_model != ColourModel::Rgb
        || (!bounded && d.alpha)
        || d.animated
        || d.icc.is_some()
        || d.cicp.is_some()
        || d.hdr.is_some()
        || d.hdr_metadata
        || d.orientation != 1
        || !matches!(
            d.declaration,
            ColourDeclaration::None | ColourDeclaration::Srgb
        )
        || (!bounded && bytes.len() > 16 * MIB as usize)
        || bytes.get(24..29) != Some(&[8, color, 0, 0, 0])
    {
        return false;
    }
    let mut chunks = &bytes[8..];
    while let Some(head) = chunks.get(..8) {
        let len = u32::from_be_bytes(head[..4].try_into().unwrap()) as usize;
        let Some(rest) = chunks.get(len.saturating_add(12)..) else {
            return false;
        };
        match &head[4..] {
            b"IEND" => return len == 0 && rest.is_empty(),
            b"IHDR" | b"IDAT" | b"sRGB" | b"pHYs" => (),
            _ => return false,
        }
        chunks = rest;
    }
    false
}

#[derive(Clone, Copy)]
struct Size {
    width: u32,
    height: u32,
    scale: f64,
    max_rows: u32,
    alpha: bool,
}

impl Size {
    fn plan(input: &Inspection, width: u32, bounded: bool) -> Option<Self> {
        if width == 0 || width >= input.width || width > 2048 {
            return None;
        }
        let height = (input.height as f64 * width as f64 / input.width as f64)
            .round()
            .max(1.) as u32;
        let scale = input.height as f64 / height as f64;
        // Keep the original path selection for affordable sources. The wider range
        // covers a 30000 px source down to the 32 px import placeholder.
        let ratio = if bounded { 1024. } else { 32. };
        let pixels = if bounded { 2048 * 2048 } else { 256 * 1024 };
        if input.width as f64 / width as f64 > ratio
            || scale > ratio
            || (bounded && height > 16383)
            || u64::from(width) * u64::from(height) > pixels
        {
            return None;
        }
        let max_rows = ((ROWS as f64 + 6.) * scale).ceil() as u32 + 6 + INPUT_ROWS;
        if u64::from(max_rows) * u64::from(width) * 8 > 4 * MIB {
            return None;
        }
        Some(Self {
            width,
            height,
            scale,
            max_rows,
            alpha: input.description.alpha,
        })
    }
}

struct Band {
    size: Size,
    first: u32,
    output_y: u32,
    linear: Vec<u16>,
    rgb: Vec<u8>,
}
impl Band {
    fn new(size: Size) -> Self {
        Self {
            size,
            first: 0,
            output_y: 0,
            linear: Vec::with_capacity(size.max_rows as usize * size.width as usize * 4),
            rgb: Vec::with_capacity(
                size.width as usize * size.height as usize * if size.alpha { 4 } else { 3 },
            ),
        }
    }
    fn bounds(&self, height: u32) -> (u32, u32, u32) {
        let n = ROWS.min(self.size.height - self.output_y);
        let scale = self.size.scale;
        let start = ((self.output_y as f64 - 3.) * scale).floor().max(0.) as u32;
        let end = (((self.output_y + n) as f64 + 3.) * scale).ceil() as u32;
        (
            start.saturating_sub(1),
            end.saturating_add(1).min(height),
            n,
        )
    }
    fn push(
        &mut self,
        source: &fr::images::ImageRef<'_>,
        rows: u32,
        bottom_row: u32,
        height: u32,
        scratch: &mut ResizeScratch,
    ) -> Result<(), String> {
        let w = self.size.width;
        let stride = w as usize * 4;
        let start = self.linear.len();
        self.linear.resize(start + rows as usize * stride, 0);
        let mut reduced = fr::images::Image::from_slice_u8(
            w,
            rows,
            bytemuck::cast_slice_mut(&mut self.linear[start..]),
            fr::PixelType::U16x4,
        )
        .map_err(|e| e.to_string())?;
        let filter = ResizeOptions::new()
            .resize_alg(ResizeAlg::Convolution(fr::FilterType::Lanczos3))
            .use_alpha(false);
        scratch
            .resizer
            .resize(source, &mut reduced, &filter)
            .map_err(|e| e.to_string())?;
        // Each source row is filtered horizontally once. Only the reduced-width halo
        // survives between blocks for the vertical pass.
        while self.output_y < self.size.height {
            let (_, end, n) = self.bounds(height);
            if end > bottom_row {
                break;
            }
            let src = fr::images::ImageRef::new(
                w,
                bottom_row - self.first,
                bytemuck::cast_slice(&self.linear),
                fr::PixelType::U16x4,
            )
            .map_err(|e| e.to_string())?;
            scratch
                .band
                .resize(self.size.width as usize * n as usize * 4, 0);
            let mut dst = fr::images::Image::from_slice_u8(
                self.size.width,
                n,
                bytemuck::cast_slice_mut(&mut scratch.band),
                fr::PixelType::U16x4,
            )
            .map_err(|e| e.to_string())?;
            let top = self.output_y as f64 * self.size.scale - self.first as f64;
            let bottom = ((self.output_y + n) as f64 * self.size.scale).min(height as f64)
                - self.first as f64;
            let options = filter.crop(0., top, w as f64, bottom - top);
            scratch
                .resizer
                .resize(&src, &mut dst, &options)
                .map_err(|e| e.to_string())?;
            let table = output_table();
            for pixel in scratch.band.as_chunks::<4>().0 {
                if self.size.alpha {
                    // Divide only after both passes. Alpha uses the same biased range as
                    // linear RGB so negative Lanczos lobes survive the first pass.
                    let a = f64::from(pixel[3]) - ZERO;
                    for &v in &pixel[..3] {
                        let linear = if a > 0. {
                            (f64::from(v) - ZERO) / a
                        } else {
                            0.
                        };
                        self.rgb
                            .push(table[(ZERO + WHITE * linear.clamp(0., 1.)).round() as usize]);
                    }
                    self.rgb.push((a * 255. / WHITE).round() as u8);
                    continue;
                }
                self.rgb.extend_from_slice(&[
                    table[pixel[0] as usize],
                    table[pixel[1] as usize],
                    table[pixel[2] as usize],
                ]);
            }
            self.output_y += n;
            let first = self.bounds(height).0.min(bottom_row);
            self.linear
                .drain(..(first - self.first) as usize * w as usize * 4);
            self.first = first;
        }
        Ok(())
    }
    fn encode(self) -> Result<SdrDerivative, String> {
        let mut bytes = Vec::new();
        WebPEncoder::new_lossless(&mut bytes)
            .write_image(
                &self.rgb,
                self.size.width,
                self.size.height,
                if self.size.alpha {
                    ExtendedColorType::Rgba8
                } else {
                    ExtendedColorType::Rgb8
                },
            )
            .map_err(|e| e.to_string())?;
        Ok(SdrDerivative {
            bytes,
            mime: "image/webp",
            width: self.size.width,
            height: self.size.height,
        })
    }
}

/// What the stripes produced: one slot per requested width (`None` for widths they cannot plan).
pub(super) struct Rendered {
    pub(super) outputs: Vec<Option<Result<SdrDerivative, String>>>,
    /// The decoded RGB8 rows, kept only when some width was left to the float pipeline.
    pub(super) rows: Option<DynamicImage>,
}

pub(super) fn render(
    bytes: &[u8],
    input: &Inspection,
    widths: &[u32],
    mode: Downscale,
) -> Result<Rendered, String> {
    let outputs: Vec<_> = widths.iter().map(|_| None).collect();
    if !plain_rgb_png(bytes, input, mode) {
        return Ok(Rendered {
            outputs,
            rows: None,
        });
    }
    let planned: Vec<_> = widths
        .iter()
        .enumerate()
        .filter_map(|(i, &w)| Size::plan(input, w, false).map(|s| (i, s)))
        .collect();
    stream(bytes, input, outputs, &planned)
}

/// Only an all-stripe plan is safe when even one full image would exceed the permit.
pub(super) fn render_bounded(
    bytes: &[u8],
    input: &Inspection,
    widths: &[u32],
    mode: Downscale,
    available: u64,
    error: budget::RenderError,
) -> Result<Vec<Result<SdrDerivative, String>>, budget::RenderError> {
    if widths.is_empty() || !plain_png(bytes, input, mode, true) {
        return Err(error);
    }
    let planned = widths
        .iter()
        .enumerate()
        .map(|(i, &w)| Size::plan(input, w, true).map(|size| (i, size)))
        .collect::<Option<Vec<_>>>()
        .ok_or(error)?;
    // Input block, PNG rows, FIR coefficients and scratch, then all halos,
    // quantized pixels, WebP workspace and accumulated encoded results.
    let mut cost = 8 * MIB + u64::from(input.width) * 192;
    for (_, size) in &planned {
        cost = cost.saturating_add(
            u64::from(size.width) * (u64::from(size.max_rows) * 8 + u64::from(size.height) * 32),
        );
    }
    budget::check(cost, available)?;
    let outputs = widths.iter().map(|_| None).collect();
    let rendered = stream(bytes, input, outputs, &planned).map_err(budget::RenderError::Decode)?;
    Ok(rendered.outputs.into_iter().flatten().collect())
}

fn stream(
    bytes: &[u8],
    input: &Inspection,
    mut outputs: Vec<Option<Result<SdrDerivative, String>>>,
    planned: &[(usize, Size)],
) -> Result<Rendered, String> {
    // The float pipeline would decode the whole image again for the widths left over
    // (an import of a small image asks for a grid width at or above its own width).
    let mut kept = (!planned.is_empty() && planned.len() < outputs.len())
        .then(|| Vec::with_capacity(input.width as usize * input.height as usize * 3));
    let mut rest = None;
    // Import asks for two widths. Both consume the same decoded row.
    for group in planned.chunks(2) {
        let mut bands: Vec<_> = group.iter().map(|&(_, s)| Band::new(s)).collect();
        let mut png = png::Decoder::new(Cursor::new(bytes))
            .read_info()
            .map_err(|e| e.to_string())?;
        let mut scratch = take_scratch();
        // Do not retain a previous large float convolution while streaming this image.
        scratch.pixels = Vec::new();
        if scratch.resizer.size_of_internal_buffers() > MIB as usize {
            scratch.resizer.reset_internal_buffers();
        }
        let block_rows = INPUT_ROWS.min((MIB as u32 / 8 / input.width).max(1));
        let mut block = Vec::with_capacity(input.width as usize * block_rows as usize * 4);
        let table = input_table();
        let channels = if input.description.alpha { 4 } else { 3 };
        for y in 0..input.height {
            let decoded = png
                .next_row()
                .map_err(|e| e.to_string())?
                .ok_or("truncated PNG")?;
            if decoded.data().len() != input.width as usize * channels {
                return Err("invalid RGB row".into());
            }
            if let Some(kept) = &mut kept {
                kept.extend_from_slice(decoded.data());
            }
            for rgb in decoded.data().chunks_exact(channels) {
                if channels == 4 {
                    let a = f64::from(rgb[3]) / 255.;
                    for &v in &rgb[..3] {
                        let linear = f64::from(table[v as usize]) - ZERO;
                        block.push((ZERO + linear * a).round() as u16);
                    }
                    block.push((ZERO + WHITE * a).round() as u16);
                    continue;
                }
                block.extend_from_slice(&[
                    table[rgb[0] as usize],
                    table[rgb[1] as usize],
                    table[rgb[2] as usize],
                    u16::MAX,
                ]);
            }
            if (y + 1) % block_rows == 0 || y + 1 == input.height {
                let rows = (block.len() / 4 / input.width as usize) as u32;
                let source = fr::images::ImageRef::new(
                    input.width,
                    rows,
                    bytemuck::cast_slice(&block),
                    fr::PixelType::U16x4,
                )
                .map_err(|e| e.to_string())?;
                for band in &mut bands {
                    band.push(&source, rows, y + 1, input.height, &mut scratch)?;
                }
                block.clear();
            }
        }
        png.finish().map_err(|e| e.to_string())?;
        release_scratch(scratch);
        for ((i, _), band) in group.iter().zip(bands) {
            outputs[*i] = Some(band.encode());
        }
        if let Some(rows) = kept.take() {
            let image = image::RgbImage::from_raw(input.width, input.height, rows)
                .ok_or("invalid RGB rows")?;
            rest = Some(DynamicImage::ImageRgb8(image));
        }
    }
    Ok(Rendered {
        outputs,
        rows: rest,
    })
}
