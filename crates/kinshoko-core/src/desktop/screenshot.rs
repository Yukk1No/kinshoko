//! 截取到的像素。

use std::io::Write;

use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{ImageEncoder, RgbaImage};

/// 一张截图：显示器上的原样像素，以及截取时这台显示器的配置文件（ICC）。
///
/// 像素是已经按显示器配置文件编码好的值；把配置文件标在文件上，WebView2 回显时的颜色
/// 转换就是“显示器 → 同一显示器”，即恒等变换（技术路线“截图标注截取时的显示器配置文件”）。
/// 剪贴板里的图片没有配置文件时为 `None`，按 sRGB 解释。
#[derive(Debug, Clone, PartialEq)]
pub struct Screenshot {
    pub image: RgbaImage,
    pub icc: Option<Vec<u8>>,
}

#[derive(Debug)]
pub enum ScreenshotConversionError {
    Transform(moxcms::CmsError),
    Convert(moxcms::CmsError),
}

impl std::fmt::Display for ScreenshotConversionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Transform(e) => write!(f, "clipboard ICC transform: {e}"),
            Self::Convert(e) => write!(f, "clipboard sRGB conversion: {e}"),
        }
    }
}

impl std::error::Error for ScreenshotConversionError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Transform(e) | Self::Convert(e) => Some(e),
        }
    }
}

impl Screenshot {
    pub fn read_png(path: &std::path::Path) -> image::ImageResult<Self> {
        use image::ImageDecoder;
        let mut decoder = image::ImageReader::open(path)?
            .with_guessed_format()?
            .into_decoder()?;
        let icc = decoder.icc_profile()?;
        let image = image::DynamicImage::from_decoder(decoder)?.into_rgba8();
        Ok(Self { image, icc })
    }

    /// Both Windows clipboard formats need straight sRGB, including RGB under alpha.
    pub fn into_srgb(self) -> Result<RgbaImage, ScreenshotConversionError> {
        use moxcms::{ColorProfile, DataColorSpace, Layout, RenderingIntent, TransformOptions};

        // As in fidelity::inspect, ignore unreadable or mismatched profiles.
        let Some(profile) = self
            .icc
            .as_deref()
            .and_then(|bytes| ColorProfile::new_from_slice(bytes).ok())
            .filter(|p| p.color_space == DataColorSpace::Rgb)
        else {
            return Ok(self.image);
        };
        let options = TransformOptions {
            rendering_intent: RenderingIntent::Perceptual,
            ..TransformOptions::default()
        };
        let mut out = RgbaImage::new(self.image.width(), self.image.height());
        profile
            .create_transform_8bit(
                Layout::Rgba,
                &ColorProfile::new_srgb(),
                Layout::Rgba,
                options,
            )
            .map_err(ScreenshotConversionError::Transform)?
            .transform(self.image.as_raw(), out.as_mut())
            .map_err(ScreenshotConversionError::Convert)?;
        Ok(out)
    }

    /// 裁下一块区域（超出截图的部分截掉），配置文件不变。区域为空或完全在截图外时为 `None`。
    pub fn crop(&self, region: Region) -> Option<Screenshot> {
        let (w, h) = self.image.dimensions();
        let right = region.x.saturating_add(region.width).min(w);
        let bottom = region.y.saturating_add(region.height).min(h);
        if region.x >= right || region.y >= bottom {
            return None;
        }
        let image = image::imageops::crop_imm(
            &self.image,
            region.x,
            region.y,
            right - region.x,
            bottom - region.y,
        )
        .to_image();
        Some(Screenshot {
            image,
            icc: self.icc.clone(),
        })
    }

    /// 编码为 PNG（无损、内嵌配置文件）。`fast` 不压缩（#129）；冻结屏幕现在改用 [`Screenshot::to_bmp`]。
    pub fn write_png(&self, out: impl Write, fast: bool) -> image::ImageResult<()> {
        let (compression, filter) = if fast {
            (CompressionType::Uncompressed, FilterType::NoFilter)
        } else {
            (CompressionType::Default, FilterType::Adaptive)
        };
        let mut encoder = PngEncoder::new_with_quality(out, compression, filter);
        if let Some(icc) = &self.icc {
            // PNG 编码器总是支持 iCCP；失败只可能是实现变化，此时宁可报错也不悄悄丢掉。
            encoder
                .set_icc_profile(icc.clone())
                .map_err(image::ImageError::Unsupported)?;
        }
        encoder.write_image(
            self.image.as_raw(),
            self.image.width(),
            self.image.height(),
            image::ExtendedColorType::Rgba8,
        )
    }

    /// 冻结屏幕交给框选窗口的字节：不压缩的 BMP（BITMAPV5HEADER），一次分配、一次拷贝像素。
    ///
    /// 冻结屏幕只在进程内交给 WebView 一次，不落盘。不压缩的 PNG 仍要逐行加过滤字节、切 zlib
    /// 存储块、算 Adler-32 与每块的 CRC-32；这里的像素部分就是 `image.as_raw()` 原样一份：
    /// - 32 位 `BI_BITFIELDS`，掩码按 RGBA 的字节顺序给出（R=0xFF、G=0xFF00、B=0xFF0000），
    ///   不用逐像素换成 BGRA；每行 4×宽 字节，天然 4 字节对齐，没有行尾填充；
    /// - 高度写负数，表示从上往下存，与 `RgbaImage` 的行序相同，不用倒行；
    /// - Alpha 掩码为 0：屏幕像素本来不透明，解码器按不透明处理，不会碰到全 0 alpha 的猜测或预乘的舍入。
    ///
    /// 颜色与 PNG 的 `iCCP` 等价（Chromium 131 `bmp_image_reader.cc` 的 `kProfileEmbedded` 分支
    /// 读取嵌入的配置文件并 `SetEmbeddedColorProfile`）：有配置文件时 `bV5CSType = 'MBED'`，
    /// 配置文件按规范放在像素之后，`bV5ProfileData` 从 V5 头开头算起；回显仍是“显示器 → 同一显示器”的恒等变换。
    /// 没有配置文件时标 `'sRGB'`，与不带 `iCCP` 的 PNG 一样按 sRGB 解释。
    ///
    /// Chromium 拒绝宽或高为 0 或不小于 65536 的 BMP，这里同样拒绝，免得页面永远等不到图。
    pub fn to_bmp(&self) -> Result<Vec<u8>, BmpTooLarge> {
        let (width, height) = self.image.dimensions();
        if width == 0 || height == 0 || width > BMP_MAX_SIDE || height > BMP_MAX_SIDE {
            return Err(BmpTooLarge { width, height });
        }
        let pixels = self.image.as_raw();
        let icc = self.icc.as_deref().unwrap_or(&[]);
        let pixels_len = u32::try_from(pixels.len()).map_err(|_| BmpTooLarge { width, height })?;
        let icc_len = u32::try_from(icc.len()).map_err(|_| BmpTooLarge { width, height })?;
        let total = BMP_PIXELS_AT
            .checked_add(pixels_len)
            .and_then(|n| n.checked_add(icc_len))
            .ok_or(BmpTooLarge { width, height })?;

        let mut out = Vec::with_capacity(total as usize);
        // BITMAPFILEHEADER
        out.extend_from_slice(b"BM");
        out.extend_from_slice(&total.to_le_bytes());
        out.extend_from_slice(&[0; 4]); // bfReserved1, bfReserved2
        out.extend_from_slice(&BMP_PIXELS_AT.to_le_bytes()); // bfOffBits
        // BITMAPV5HEADER
        out.extend_from_slice(&BMP_V5_HEADER.to_le_bytes()); // bV5Size
        out.extend_from_slice(&(width as i32).to_le_bytes());
        out.extend_from_slice(&(-(height as i32)).to_le_bytes()); // 负数：从上往下
        out.extend_from_slice(&1u16.to_le_bytes()); // bV5Planes
        out.extend_from_slice(&32u16.to_le_bytes()); // bV5BitCount
        out.extend_from_slice(&BI_BITFIELDS.to_le_bytes());
        out.extend_from_slice(&pixels_len.to_le_bytes()); // bV5SizeImage
        out.extend_from_slice(&[0; 16]); // 分辨率、调色板：不用
        out.extend_from_slice(&0x0000_00FFu32.to_le_bytes()); // bV5RedMask
        out.extend_from_slice(&0x0000_FF00u32.to_le_bytes()); // bV5GreenMask
        out.extend_from_slice(&0x00FF_0000u32.to_le_bytes()); // bV5BlueMask
        out.extend_from_slice(&0u32.to_le_bytes()); // bV5AlphaMask：不透明
        let (color_space, profile_at) = if icc.is_empty() {
            (LCS_SRGB, 0)
        } else {
            (PROFILE_EMBEDDED, BMP_V5_HEADER + pixels_len)
        };
        out.extend_from_slice(&color_space.to_le_bytes()); // bV5CSType
        out.extend_from_slice(&[0; 48]); // bV5Endpoints、bV5Gamma*：只对校准 RGB 有意义
        out.extend_from_slice(&LCS_GM_IMAGES.to_le_bytes()); // bV5Intent
        out.extend_from_slice(&profile_at.to_le_bytes()); // bV5ProfileData
        out.extend_from_slice(&icc_len.to_le_bytes()); // bV5ProfileSize
        out.extend_from_slice(&[0; 4]); // bV5Reserved
        debug_assert_eq!(out.len(), BMP_PIXELS_AT as usize);
        out.extend_from_slice(pixels);
        out.extend_from_slice(icc);
        debug_assert_eq!(out.len(), total as usize);
        Ok(out)
    }
}

/// 截图的宽或高超出 BMP（及 Chromium 的 BMP 解码器）能表示的范围，或为 0。
/// 只进日志：冻结屏幕编不出来时页面拿不到图，会话照常可取消。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BmpTooLarge {
    pub width: u32,
    pub height: u32,
}

impl std::fmt::Display for BmpTooLarge {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "a {}x{} screenshot cannot be encoded as BMP",
            self.width, self.height
        )
    }
}

impl std::error::Error for BmpTooLarge {}

/// Chromium 的 BMP 解码器只接受小于 2^16 的宽高。
const BMP_MAX_SIDE: u32 = (1 << 16) - 1;
const BMP_FILE_HEADER: u32 = 14;
const BMP_V5_HEADER: u32 = 124;
const BMP_PIXELS_AT: u32 = BMP_FILE_HEADER + BMP_V5_HEADER;
const BI_BITFIELDS: u32 = 3;
/// wingdi.h 的多字符常量 `'sRGB'`、`'MBED'`。
const LCS_SRGB: u32 = 0x7352_4742;
const PROFILE_EMBEDDED: u32 = 0x4D42_4544;
const LCS_GM_IMAGES: u32 = 4;

/// 截图上的一块区域，单位是物理像素，相对截图左上角。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Region {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn u16_at(bytes: &[u8], at: usize) -> u16 {
        u16::from_le_bytes(bytes[at..at + 2].try_into().unwrap())
    }

    fn u32_at(bytes: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
    }

    fn i32_at(bytes: &[u8], at: usize) -> i32 {
        i32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
    }

    /// Distinct value in every channel, so a swapped channel or row shows up.
    fn shot(width: u32, height: u32, icc: Option<Vec<u8>>) -> Screenshot {
        let image = RgbaImage::from_fn(width, height, |x, y| {
            Rgba([
                (x * 7 + y) as u8,
                (y * 13 + x * 3) as u8,
                (x ^ y).wrapping_mul(29) as u8,
                255,
            ])
        });
        Screenshot { image, icc }
    }

    /// Reads the pixels back the way a BITMAPV5HEADER decoder does: top-down rows, each channel
    /// taken through its mask, alpha opaque because the alpha mask is 0.
    fn decode(bmp: &[u8]) -> RgbaImage {
        let width = i32_at(bmp, 18);
        let height = i32_at(bmp, 22);
        assert!(width > 0);
        assert!(height < 0, "the frozen screen is stored top-down");
        let (width, height) = (width as u32, height.unsigned_abs());
        let start = u32_at(bmp, 10) as usize;
        let masks = [u32_at(bmp, 54), u32_at(bmp, 58), u32_at(bmp, 62)];
        assert_eq!(u32_at(bmp, 66), 0, "alpha mask");
        RgbaImage::from_fn(width, height, |x, y| {
            let at = start + ((y * width + x) * 4) as usize;
            let pixel = u32_at(bmp, at);
            let channel = |mask: u32| ((pixel & mask) >> mask.trailing_zeros()) as u8;
            Rgba([channel(masks[0]), channel(masks[1]), channel(masks[2]), 255])
        })
    }

    #[test]
    fn bmp_headers_describe_an_uncompressed_top_down_rgba_bitmap() {
        let screen = shot(5, 3, None);
        let bmp = screen.to_bmp().unwrap();

        assert_eq!(&bmp[..2], b"BM");
        assert_eq!(u32_at(&bmp, 2) as usize, bmp.len(), "bfSize");
        assert_eq!(u32_at(&bmp, 10), 14 + 124, "pixels follow the two headers");
        assert_eq!(u32_at(&bmp, 14), 124, "BITMAPV5HEADER");
        assert_eq!(i32_at(&bmp, 18), 5);
        assert_eq!(i32_at(&bmp, 22), -3);
        assert_eq!(u16_at(&bmp, 26), 1, "planes");
        assert_eq!(u16_at(&bmp, 28), 32, "bits per pixel");
        assert_eq!(u32_at(&bmp, 30), 3, "BI_BITFIELDS");
        assert_eq!(u32_at(&bmp, 34), 5 * 3 * 4, "bV5SizeImage");
        assert_eq!(
            [u32_at(&bmp, 54), u32_at(&bmp, 58), u32_at(&bmp, 62)],
            [0xFF, 0xFF00, 0xFF_0000],
            "masks follow the RGBA byte order"
        );
        assert_eq!(&bmp[70..74], b"BGRs", "LCS_sRGB without a display profile");
        assert_eq!(u32_at(&bmp, 14 + 112), 0, "no profile offset");
        assert_eq!(u32_at(&bmp, 14 + 116), 0, "no profile size");
        assert_eq!(bmp.len(), 138 + 5 * 3 * 4);
    }

    #[test]
    fn bmp_pixels_are_the_screenshot_bytes_unchanged() {
        let screen = shot(37, 11, None);
        let bmp = screen.to_bmp().unwrap();
        assert_eq!(
            &bmp[138..],
            screen.image.as_raw().as_slice(),
            "one copy of the RGBA buffer, no padding"
        );
        assert_eq!(decode(&bmp), screen.image);
    }

    #[test]
    fn bmp_and_fast_png_show_the_same_pixels() {
        let screen = shot(19, 7, None);
        let mut png = Vec::new();
        screen.write_png(&mut png, true).unwrap();
        let from_png = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(decode(&screen.to_bmp().unwrap()), from_png);
    }

    #[test]
    fn bmp_embeds_the_display_profile_after_the_pixels() {
        let icc: Vec<u8> = (0..=200).collect();
        let screen = shot(3, 2, Some(icc.clone()));
        let bmp = screen.to_bmp().unwrap();

        assert_eq!(&bmp[70..74], b"DEBM", "PROFILE_EMBEDDED ('MBED')");
        let pixels = 3 * 2 * 4;
        let profile_at = u32_at(&bmp, 14 + 112) as usize;
        assert_eq!(profile_at, 124 + pixels, "offset from the V5 header");
        assert_eq!(u32_at(&bmp, 14 + 116) as usize, icc.len());
        assert_eq!(&bmp[14 + profile_at..], icc.as_slice());
        assert_eq!(u32_at(&bmp, 2) as usize, bmp.len());
        assert_eq!(&bmp[138..138 + pixels], screen.image.as_raw().as_slice());
    }

    #[test]
    fn bmp_covers_the_smallest_and_largest_sides_chromium_accepts() {
        for (width, height) in [(1, 1), (1, 9), (9, 1), (65_535, 1), (1, 65_535)] {
            let screen = shot(width, height, None);
            let bmp = screen.to_bmp().unwrap();
            assert_eq!(bmp.len(), 138 + (width * height * 4) as usize);
            assert_eq!(decode(&bmp), screen.image, "{width}x{height}");
        }
    }

    #[test]
    fn bmp_refuses_sides_chromium_rejects() {
        for (width, height) in [(0, 0), (0, 4), (4, 0), (65_536, 1), (1, 65_536)] {
            let screen = Screenshot {
                image: RgbaImage::new(width, height),
                icc: None,
            };
            assert_eq!(screen.to_bmp(), Err(BmpTooLarge { width, height }));
        }
    }
}
