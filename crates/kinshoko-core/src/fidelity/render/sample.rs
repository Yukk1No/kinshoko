//! 取色用的小图：与派生图同一套解码、色彩声明与方向规则，但不编码、不写缓存，只留在内存里。

use super::*;

/// 整图解码超出预算、只能分条缩小时，先缩到目标的这么多倍再取色，细线还留得住大半。
const BOUNDED_OVERSAMPLE: u32 = 8;

/// 取色用的一对小图：同样大小，都是线性 sRGB、直通 alpha。
pub(crate) struct ColourSample {
    /// 每个像素是它盖住的那一块原图按光的平均。
    pub average: Rgba32FImage,
    /// 每个像素是从那一块里取的一个原图像素，不混色：比一个像素还细的墨线，平均之后只剩灰，
    /// 这里仍有相应比例的像素是墨色。没有缩小时与 `average` 相同。
    pub points: Rgba32FImage,
}

/// 解码一张图，转正后缩到最长边不超过 `longest`（不放大、保持比例）。
/// 动图取首帧，HDR 色调映射到 SDR；sRGB 装不下的颜色按通道截到 0～1。
///
/// 平均不用派生图的 Lanczos3：它在硬边两侧会过冲，造出原图没有的颜色，平整的底色也会因此多出一圈杂色。
pub(crate) fn colour_sample(
    bytes: &[u8],
    inspection: &Inspection,
    longest: u32,
) -> Result<ColourSample, budget::RenderError> {
    let size = fit_within((inspection.width, inspection.height), longest);
    let required = budget::render_estimate(inspection, size.0, false);
    // 占到缩小做完为止：线性光的整图在那之前都还在内存里。
    let permit = budget::reserve_render(required, None).expect("不可取消的等待总会占到");
    if budget::check(required, permit.available()).is_ok() {
        return shrink(bytes, inspection, size).map_err(budget::RenderError::Decode);
    }
    // 整张放不下的大图与缩略图走同一条分条路径；那条路径也不支持的，在这里报超出预算。
    let width = (size.0 * BOUNDED_OVERSAMPLE).min(inspection.width.saturating_sub(1).max(1));
    let reduced = render_sdr_widths(&permit, bytes, inspection, &[width], Downscale::LinearLight)?
        .pop()
        .expect("一个宽度一份结果")
        .map_err(budget::RenderError::Decode)?;
    let inspection = inspect(&reduced.bytes)
        .and_then(|found| found.ok_or_else(|| "不支持的格式".into()))
        .map_err(budget::RenderError::Decode)?;
    shrink(&reduced.bytes, &inspection, size).map_err(budget::RenderError::Decode)
}

/// 最长边不超过 `longest` 的等比尺寸，每边至少 1。
pub(super) fn fit_within((w, h): (u32, u32), longest: u32) -> (u32, u32) {
    let long = w.max(h);
    if long <= longest {
        return (w, h);
    }
    let side = |v: u32| {
        (f64::from(v) * f64::from(longest) / f64::from(long))
            .round()
            .max(1.0) as u32
    };
    (side(w), side(h))
}

fn shrink(
    bytes: &[u8],
    inspection: &Inspection,
    (tw, th): (u32, u32),
) -> Result<ColourSample, String> {
    let working = profiles::linear_of(&ColorProfile::new_srgb());
    let (w, h, linear) = decode_linear(bytes, inspection, &working)?;
    let mut upright =
        DynamicImage::ImageRgba32F(Rgba32FImage::from_raw(w, h, linear).ok_or("像素缓冲尺寸不符")?);
    upright.apply_orientation(inspection.orientation);
    let upright = upright.into_rgba32f();
    from_frame(&upright, (tw, th))
}

pub(super) fn from_frame(
    upright: &Rgba32FImage,
    (tw, th): (u32, u32),
) -> Result<ColourSample, String> {
    let clamp = |mut image: Rgba32FImage| {
        image.iter_mut().for_each(|v| *v = v.clamp(0.0, 1.0));
        image
    };
    if upright.dimensions() == (tw, th) {
        let average = clamp(upright.clone());
        return Ok(ColourSample {
            points: average.clone(),
            average,
        });
    }
    let average = resize_to(upright, (tw, th), fr::FilterType::Box, |pixels| {
        Rgba32FImage::from_raw(tw, th, pixels.to_vec()).ok_or("像素缓冲尺寸不符".into())
    })?;
    Ok(ColourSample {
        average: clamp(average),
        points: clamp(scattered(upright, (tw, th))),
    })
}

/// 把 `image` 分成 `tw`×`th` 块，每块取一个像素。取块里的哪一处按 R2 低差异序列散开：
/// 都取正中会与横平竖直的线条和网点同步，要么全取到要么全漏掉。
fn scattered(image: &Rgba32FImage, (tw, th): (u32, u32)) -> Rgba32FImage {
    const R2: [f64; 2] = [0.754_877_666_246_692_8, 0.569_840_290_998_053_3];
    let (w, h) = image.dimensions();
    let at = |cell: u32, cells: u32, side: u32, offset: f64| {
        let place = (f64::from(cell) + offset) * f64::from(side) / f64::from(cells);
        (place as u32).min(side - 1)
    };
    Rgba32FImage::from_fn(tw, th, |x, y| {
        let step = f64::from(y * tw + x);
        let [dx, dy] = R2.map(|ratio| (step * ratio).fract());
        *image.get_pixel(at(x, tw, w, dx), at(y, th, h, dy))
    })
}

#[cfg(test)]
#[path = "sample_tests.rs"]
mod tests;
