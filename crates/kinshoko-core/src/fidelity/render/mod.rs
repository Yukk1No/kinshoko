//! 派生图管线：解码 → 按来源色彩声明转到线性光工作空间（f32）→ 转正方向 → 预乘 alpha 的
//! Lanczos3 缩放 → 转到存储空间、四舍五入量化 → 无损编码。
//!
//! 缩放所在的空间是管线参数（[`Downscale`]，#48）：默认线性光；编码值空间则先转到存储空间
//! 再缩放，与多数绘画软件和浏览器相同。画师用探测程序对比后决定默认值。
//!
//! 存储按来源分档（核查第 3 节）：
//! - sRGB／无声明：8 位无损 WebP，不带 ICC（与原图同按 sRGB 解释）；
//! - 矩阵型 RGB ICC：保留同一 ICC，8 位无损 WebP；
//! - 其余（LUT 型、CMYK、灰度 ICC、gAMA/cHRM、非 sRGB 的 cICP、PQ/HLG）：转换到 Display P3；
//! - 转换到 Display P3 的，以及 16 位来源：16 位 PNG（＋iCCP）。
//!
//! 动图取首帧；增益图取基础图；PQ/HLG 色调映射到 SDR。派生图不带方向。

use std::io::Cursor;
use std::sync::{Arc, Mutex, OnceLock};

use fast_image_resize::{self as fr, ResizeAlg, ResizeOptions, Resizer};
use image::codecs::png::PngEncoder;
use image::codecs::webp::WebPEncoder;
use image::{
    AnimationDecoder, DynamicImage, ExtendedColorType, ImageEncoder, ImageFormat, ImageReader,
    Rgba32FImage, metadata::Orientation,
};
use moxcms::{
    CicpColorPrimaries, CicpProfile, ColorPrimaries, ColorProfile, DataColorSpace, Layout,
    MatrixCoefficients, RenderingIntent, TransferCharacteristics, TransformOptions, XyY,
    curve_from_gamma,
};

use super::budget;
use super::description::{Cicp, ColourDeclaration, ColourDescription, ColourModel, IccKind};
use super::inspect::{Inspection, inspect};
use super::profiles;

mod decode;
mod sample;
mod stripes;
use decode::*;
pub(crate) use sample::{ColourSample, colour_sample};

/// 能按 cICP 解释的原色与传递函数（与 Chromium 支持的常见组合一致）。
pub(crate) fn cicp_supported(cicp: Cicp) -> bool {
    matches!(cicp.primaries, 1 | 9 | 12)
        && matches!(cicp.transfer, 1 | 6 | 8 | 13 | 14 | 15 | 16 | 18)
}

/// 派生图的存储空间。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Space {
    Srgb,
    /// 保留来源的矩阵型 ICC。
    SourceIcc,
    DisplayP3,
}

/// 派生图的容器。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Container {
    /// 8 位无损 WebP。
    WebP,
    /// 16 位 PNG。
    Png16,
}

impl Container {
    pub(crate) fn extension(self) -> &'static str {
        match self {
            Container::WebP => "webp",
            Container::Png16 => "png",
        }
    }

    pub(crate) fn mime(self) -> &'static str {
        match self {
            Container::WebP => "image/webp",
            Container::Png16 => "image/png",
        }
    }
}

fn space(d: &ColourDescription) -> Space {
    match d.declaration {
        ColourDeclaration::None | ColourDeclaration::Srgb => Space::Srgb,
        ColourDeclaration::Cicp if d.cicp.is_some_and(|c| c.primaries == 1 && c.transfer == 13) => {
            Space::Srgb
        }
        ColourDeclaration::Icc
            if d.colour_model == ColourModel::Rgb
                && d.icc.as_ref().is_some_and(|i| i.kind == IccKind::Matrix) =>
        {
            Space::SourceIcc
        }
        _ => Space::DisplayP3,
    }
}

/// WebP 编码器收的最长边。
const WEBP_MAX_SIDE: u32 = 16_384;

/// 只看色彩描述就能确定派生图的容器，因而缓存路径不必先解码。
pub(crate) fn container(d: &ColourDescription) -> Container {
    if d.bit_depth > 8 || space(d) == Space::DisplayP3 {
        Container::Png16
    } else {
        Container::WebP
    }
}

/// 缩小时在哪个空间里做卷积（核查“线性光缩小是否等于还原”，#48）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Downscale {
    /// 线性光（物理上正确）：白底黑细线缩小后显得更浅、更细。
    LinearLight,
    /// 存储空间的编码值（非线性）：与多数绘画软件、浏览器的缩小相同，细线保持更深。
    EncodedValue,
}

/// 管线默认的缩小方式。改动它即改变缩略图管线版本（`library::thumbnail`），旧缓存整体作废。
/// 首版按核查建议用线性光；画师用探测程序（`tools/downscale-probe`）选定后补记在验收约定。
pub const DEFAULT_DOWNSCALE: Downscale = Downscale::LinearLight;

/// 一张 `sdr` 派生图的编码结果。
#[derive(Debug, Clone)]
pub struct SdrDerivative {
    /// 编码后的文件字节（8 位无损 WebP 或 16 位 PNG）。
    pub bytes: Vec<u8>,
    /// 内容类型：`image/webp` 或 `image/png`。
    pub mime: &'static str,
    /// 转正后的像素尺寸。
    pub width: u32,
    pub height: u32,
}

/// 生成 `sdr` 派生图：宽度不超过 `max_width`，不放大；`downscale` 决定在哪个空间缩小。
/// 先等整图解码预算（[`budget`]），超过上限时排队。
pub fn render_sdr(
    bytes: &[u8],
    max_width: u32,
    downscale: Downscale,
) -> Result<SdrDerivative, String> {
    let inspection = inspect(bytes)?.ok_or("不支持的格式")?;
    let required =
        budget::render_estimate(&inspection, max_width, downscale == Downscale::EncodedValue);
    let permit = budget::reserve_render(required, None).expect("不可取消的等待总会占到");
    render_sdr_widths(&permit, bytes, &inspection, &[max_width], downscale)
        .map_err(|e| e.to_string())?
        .pop()
        .expect("一个宽度一份结果")
}

/// 解码一次，按每个宽度各出一份 `sdr` 派生图：导入时校验像素、生成占位图与网格缩略图共用这一次解码
/// （#120、#123）。每一份与单独调用 [`render_sdr`] 的结果逐字节相同。
/// 调用方先为这张图占好整图解码预算（`permit`）。
/// 外层错误是解码失败，文件头有效、压缩像素却损坏的原图在这里失败，导入在暂存与发布之前据此拒绝；
/// 内层是解码之后某一份的缩放或编码失败，导入照常进行，只是这张图暂时缺这一份派生图。
pub(crate) fn render_sdr_widths(
    permit: &budget::DecodePermit,
    bytes: &[u8],
    inspection: &Inspection,
    max_widths: &[u32],
    downscale: Downscale,
) -> Result<Vec<Result<SdrDerivative, String>>, budget::RenderError> {
    render_with_sample(permit, bytes, inspection, max_widths, downscale, None)
}

pub(crate) fn render_with_sample(
    permit: &budget::DecodePermit,
    bytes: &[u8],
    inspection: &Inspection,
    max_widths: &[u32],
    downscale: Downscale,
    sample: Option<(u32, &mut Option<ColourSample>)>,
) -> Result<Vec<Result<SdrDerivative, String>>, budget::RenderError> {
    let available = permit.available();
    let required = max_widths
        .iter()
        .map(|&width| {
            budget::render_estimate(inspection, width, downscale == Downscale::EncodedValue)
        })
        .max()
        .unwrap_or_else(|| budget::estimate(inspection));
    if let Err(error) = budget::check(required, available) {
        // Never keep full rows or retry a failed stream via the float decoder.
        return stripes::render_bounded(bytes, inspection, max_widths, downscale, available, error);
    }
    let _rendering = budget::rendering(required);
    let capture = |frame: &Rgba32FImage| {
        if let Some((longest, out)) = sample {
            let size = sample::fit_within((inspection.width, inspection.height), longest);
            if budget::render_estimate(inspection, size.0, false) <= available {
                // A failed optional sample must never reject an otherwise valid import.
                *out = std::panic::catch_unwind(|| sample::from_frame(frame, size))
                    .ok()
                    .and_then(Result::ok);
            }
        }
    };
    let Ok(stripes::Rendered {
        outputs: fast,
        rows,
    }) = stripes::render(bytes, inspection, max_widths, downscale)
    else {
        return render_linear(inspection, max_widths, downscale, capture, |working| {
            decode_linear(bytes, inspection, working)
        })
        .map_err(budget::RenderError::Decode);
    };
    let missing: Vec<_> = max_widths
        .iter()
        .zip(&fast)
        .filter_map(|(&w, image)| image.is_none().then_some(w))
        .collect();
    if missing.is_empty() && !max_widths.is_empty() {
        return Ok(fast.into_iter().flatten().collect());
    }
    // A width the stripes cannot plan (no upscaling, or an extreme ratio) takes the float
    // pipeline. The stripes kept the rows they already decoded, so the PNG is not decoded twice.
    let fallback = render_linear(
        inspection,
        &missing,
        downscale,
        capture,
        |working| match rows {
            Some(image) => linear_of_image(image, inspection, working, None),
            None => decode_linear(bytes, inspection, working),
        },
    );
    let mut fallback = fallback.map_err(budget::RenderError::Decode)?.into_iter();
    Ok(fast
        .into_iter()
        .map(|image| image.unwrap_or_else(|| fallback.next().expect("one output per width")))
        .collect())
}

#[cfg(test)]
fn render_float(
    bytes: &[u8],
    inspection: &Inspection,
    max_widths: &[u32],
    downscale: Downscale,
) -> Result<Vec<Result<SdrDerivative, String>>, String> {
    render_linear(
        inspection,
        max_widths,
        downscale,
        |_| {},
        |working| decode_linear(bytes, inspection, working),
    )
}

/// The float pipeline after decoding: `linear` yields the stored-orientation RGBA in `working`.
fn render_linear(
    inspection: &Inspection,
    max_widths: &[u32],
    downscale: Downscale,
    capture: impl FnOnce(&Rgba32FImage),
    linear: impl FnOnce(&ColorProfile) -> Result<(u32, u32, Vec<f32>), String>,
) -> Result<Vec<Result<SdrDerivative, String>>, String> {
    let d = &inspection.description;
    let space = space(d);
    let container = container(d);

    let output = output_profile(space, inspection)?;
    let working = profiles::linear_of(&output);

    let (w, h, linear) = linear(&working)?;
    // 转正方向。各个宽度都从这一份借用，不再各复制一份整图。
    let mut upright =
        DynamicImage::ImageRgba32F(Rgba32FImage::from_raw(w, h, linear).ok_or("像素缓冲尺寸不符")?);
    upright.apply_orientation(inspection.orientation);
    let upright = upright.into_rgba32f();
    let icc = match space {
        Space::Srgb => None,
        Space::SourceIcc => inspection.icc.clone(),
        Space::DisplayP3 => Some(profiles::display_p3_icc()),
    };
    let transform = output_transform(space, &working, &output);
    let render = |upright: &Rgba32FImage, max_width: u32| -> Result<SdrDerivative, String> {
        let transform = transform.as_ref().map_err(Clone::clone)?;
        let finish = |w: u32, h: u32, encoded: &[f32]| {
            // 无损 WebP 的边长上限是 16384；更长的条漫改存 PNG。
            let container = if w.max(h) > WEBP_MAX_SIDE {
                Container::Png16
            } else {
                container
            };
            Ok(SdrDerivative {
                bytes: encode(encoded, w, h, d.alpha, container, icc.clone())?,
                mime: container.mime(),
                width: w,
                height: h,
            })
        };
        match downscale {
            Downscale::LinearLight => with_resized(upright, max_width, |w, h, pixels| {
                finish(w, h, &to_output(pixels, transform)?)
            }),
            Downscale::EncodedValue => {
                let (w, h) = upright.dimensions();
                let values = to_output(upright, transform)?;
                let values = Rgba32FImage::from_raw(w, h, values).ok_or("像素缓冲尺寸不符")?;
                with_resized(&values, max_width, finish)
            }
        }
    };
    let outputs = max_widths
        .iter()
        .map(|&width| render(&upright, width))
        .collect();
    if space == Space::Srgb {
        capture(&upright);
    }
    Ok(outputs)
}

/// 解码一张图，按来源色彩声明（与派生图同一套规则）转到线性光 `working`，转正方向；不缩放。
/// 钉图上传用（`desktop::pin_colour`）。先等整图解码预算。
pub(crate) fn decode_upright(
    bytes: &[u8],
    inspection: &Inspection,
    working: &ColorProfile,
    crop: Option<UprightCrop>,
) -> Result<Rgba32FImage, String> {
    let _permit = budget::reserve_decode(inspection, None).expect("不可取消的等待总会占到");
    let (w, h, linear) = decode_linear_crop(bytes, inspection, working, crop)?;
    let mut upright =
        DynamicImage::ImageRgba32F(Rgba32FImage::from_raw(w, h, linear).ok_or("像素缓冲尺寸不符")?);
    upright.apply_orientation(inspection.orientation);
    Ok(upright.into_rgba32f())
}

/// 原尺寸显示源 → 剪贴板用的无配置文件 sRGB RGBA8。共用来源声明、首帧、色调映射和方向解码。
/// 不进行缩放；arboard 的图片接口不能携带 ICC，因此必须转换颜色，不能把 P3／ICC 数值当成 sRGB。
pub(crate) fn clipboard_rgba(bytes: &[u8]) -> Result<image::RgbaImage, String> {
    let inspection = inspect(bytes)?.ok_or("不支持的格式")?;
    clipboard_pixels(bytes, &inspection, None)
}

/// 原图中的一块（转正后的像素坐标）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct UprightCrop {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// 与 [`clipboard_rgba`] 后再裁下 `crop` 逐像素相同，但色彩转换只做选区（#127）：
/// 整张大图的 f32 线性光往返要数秒，而框选复制只要其中一小块。
/// 原图转正后的尺寸不是 `size` 时（来源已变）返回 `None`，只读文件头，不解码。
pub(crate) fn clipboard_rgba_crop(
    bytes: &[u8],
    size: (u32, u32),
    crop: UprightCrop,
) -> Result<Option<image::RgbaImage>, String> {
    let inspection = inspect(bytes)?.ok_or("不支持的格式")?;
    if (inspection.width, inspection.height) != size {
        return Ok(None);
    }
    clipboard_pixels(bytes, &inspection, Some(crop)).map(Some)
}

fn clipboard_pixels(
    bytes: &[u8],
    inspection: &Inspection,
    crop: Option<UprightCrop>,
) -> Result<image::RgbaImage, String> {
    // 选区之外也要整张解码（CMYK 与 HDR 还要整图转换），与派生图共用整图解码预算。
    let _permit = budget::reserve_decode(inspection, None).expect("不可取消的等待总会占到");
    let srgb = ColorProfile::new_srgb();
    let working = profiles::linear_of(&srgb);
    let (w, h, linear) = decode_linear_crop(bytes, inspection, &working, crop)?;
    let transform = output_transform(Space::Srgb, &working, &srgb)?;
    let encoded = to_output(&linear, &transform)?;
    drop(linear);
    let pixels = encoded
        .into_iter()
        .map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8)
        .collect();
    let mut upright = DynamicImage::ImageRgba8(
        image::RgbaImage::from_raw(w, h, pixels).ok_or("像素缓冲尺寸不符")?,
    );
    upright.apply_orientation(inspection.orientation);
    Ok(upright.into_rgba8())
}

/// 派生图的存储色彩空间。
fn output_profile(space: Space, inspection: &Inspection) -> Result<ColorProfile, String> {
    Ok(match space {
        Space::Srgb => ColorProfile::new_srgb(),
        Space::SourceIcc => inspection.profile.clone().ok_or("缺少来源 ICC")?,
        Space::DisplayP3 => profiles::display_p3(),
    })
}

fn options() -> TransformOptions {
    TransformOptions {
        rendering_intent: RenderingIntent::Perceptual,
        ..TransformOptions::default()
    }
}

#[derive(Default)]
struct ResizeScratch {
    resizer: Resizer,
    pixels: Vec<f32>,
    band: Vec<u16>,
}

// One idle buffer across all threads. Large images release scratch with the decode permit.
static IDLE_RESIZE: Mutex<Option<ResizeScratch>> = Mutex::new(None);
const IDLE_RESIZE_BYTES: usize = 32 * 1024 * 1024;

fn take_scratch() -> ResizeScratch {
    IDLE_RESIZE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .unwrap_or_default()
}
fn release_scratch(scratch: ResizeScratch) {
    if scratch.resizer.size_of_internal_buffers()
        + scratch.pixels.capacity() * size_of::<f32>()
        + scratch.band.capacity() * size_of::<u16>()
        <= IDLE_RESIZE_BYTES
    {
        let mut idle = IDLE_RESIZE.lock().unwrap_or_else(|e| e.into_inner());
        if idle.is_none() {
            *idle = Some(scratch);
        }
    }
}

fn with_resized<T>(
    image: &Rgba32FImage,
    max_width: u32,
    consume: impl FnOnce(u32, u32, &[f32]) -> Result<T, String>,
) -> Result<T, String> {
    let (w, h) = image.dimensions();
    if w <= max_width {
        return consume(w, h, image.as_raw());
    }
    let tw = max_width;
    let th = ((h as f64) * (tw as f64) / (w as f64)).round().max(1.0) as u32;
    resize_to(image, (tw, th), fr::FilterType::Lanczos3, |pixels| {
        consume(tw, th, pixels)
    })
}

/// 预乘 alpha 缩放到正好 `tw`×`th`，结果还原成直通 alpha。
fn resize_to<T>(
    image: &Rgba32FImage,
    (tw, th): (u32, u32),
    filter: fr::FilterType,
    consume: impl FnOnce(&[f32]) -> Result<T, String>,
) -> Result<T, String> {
    let (w, h) = image.dimensions();
    let src = fr::images::ImageRef::new(
        w,
        h,
        bytemuck::cast_slice(image.as_raw()),
        fr::PixelType::F32x4,
    )
    .map_err(|e| e.to_string())?;
    let mut scratch = take_scratch();
    scratch.pixels.resize(tw as usize * th as usize * 4, 0.0);
    let mut dst = fr::images::Image::from_slice_u8(
        tw,
        th,
        bytemuck::cast_slice_mut(&mut scratch.pixels),
        fr::PixelType::F32x4,
    )
    .map_err(|e| e.to_string())?;
    scratch
        .resizer
        .resize(
            &src,
            &mut dst,
            &ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter)),
        )
        .map_err(|e| e.to_string())?;
    let result = consume(&scratch.pixels);
    release_scratch(scratch);
    result
}

type OutputTransform = Result<Arc<moxcms::TransformF32Executor>, String>;

fn output_transform(
    space: Space,
    working: &ColorProfile,
    output: &ColorProfile,
) -> OutputTransform {
    static SRGB: OnceLock<OutputTransform> = OnceLock::new();
    static DISPLAY_P3: OnceLock<OutputTransform> = OnceLock::new();
    let build = || {
        working
            .create_transform_f32(Layout::Rgba, output, Layout::Rgba, options())
            .map_err(|e| format!("无法建立色彩转换：{e:?}"))
    };
    match space {
        Space::Srgb => SRGB.get_or_init(build).clone(),
        Space::DisplayP3 => DISPLAY_P3.get_or_init(build).clone(),
        Space::SourceIcc => build(),
    }
}

/// 线性光工作空间 → 存储空间（编码值，0～1）。
fn to_output(
    linear: &[f32],
    transform: &Arc<moxcms::TransformF32Executor>,
) -> Result<Vec<f32>, String> {
    let mut out = vec![0f32; linear.len()];
    transform
        .transform(linear, &mut out)
        .map_err(|e| format!("色彩转换失败：{e:?}"))?;
    Ok(out)
}

/// 量化（四舍五入、不抖动，保证可重复）并编码。
fn encode(
    pixels: &[f32],
    w: u32,
    h: u32,
    alpha: bool,
    container: Container,
    icc: Option<Vec<u8>>,
) -> Result<Vec<u8>, String> {
    let channels = if alpha { 4 } else { 3 };
    let samples = pixels
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|p| p[..channels].iter().map(|v| v.clamp(0.0, 1.0)));
    let mut out = Vec::new();
    match container {
        Container::WebP => {
            let data: Vec<u8> = samples.map(|v| (v * 255.0).round() as u8).collect();
            let mut encoder = WebPEncoder::new_lossless(&mut out);
            if let Some(icc) = icc {
                encoder.set_icc_profile(icc).map_err(|e| e.to_string())?;
            }
            let color = if alpha {
                ExtendedColorType::Rgba8
            } else {
                ExtendedColorType::Rgb8
            };
            encoder
                .write_image(&data, w, h, color)
                .map_err(|e| e.to_string())?;
        }
        Container::Png16 => {
            // `image` 的 PNG 编码器按本机字节序接收 16 位样本。
            let data: Vec<u8> = samples
                .flat_map(|v| ((v * 65535.0).round() as u16).to_ne_bytes())
                .collect();
            let mut encoder = PngEncoder::new(&mut out);
            if let Some(icc) = icc {
                encoder.set_icc_profile(icc).map_err(|e| e.to_string())?;
            }
            let color = if alpha {
                ExtendedColorType::Rgba16
            } else {
                ExtendedColorType::Rgb16
            };
            encoder
                .write_image(&data, w, h, color)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod resize_tests;

#[cfg(test)]
mod stripe_tests;
