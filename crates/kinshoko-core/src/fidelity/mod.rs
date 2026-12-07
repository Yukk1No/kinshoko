//! 还原度管线（ADR-0005、`docs/research/image-fidelity-pipeline.md`）。
//!
//! 画师看到的像素只有两条来路：原图由 WebView2 直接解释；缩小显示由这里生成派生图。
//! 派生图按与 Chromium 相同的色彩声明规则解释（`moxcms`），在线性光 f32 下预乘 alpha 缩放
//! （`fast_image_resize`，Lanczos3），按来源分档无损保存。`image` 只负责解码与 EXIF 方向。
//! 缩小所在的空间（线性光／编码值）是管线参数，见 [`Downscale`]。

pub mod budget;
mod description;
pub mod gate;
pub(crate) mod inspect;
pub mod pin_gate;
pub(crate) mod profiles;
pub(crate) mod render;

pub use render::{DEFAULT_DOWNSCALE, Downscale, SdrDerivative, render_sdr};

/// 缩略图宽度档位（设备像素）。请求取整到不小于它的最小档位，避免每种列宽各存一份。
/// 图片墙与截图历史共用这一组档位（`src/wall/thumbnailTier.ts`），两边一起改。
pub const THUMBNAIL_TIERS: [u32; 9] = [128, 192, 256, 384, 512, 768, 1024, 1536, 2048];

/// 不小于 `px` 的最小档位；超过最大档位时取最大档位。
pub fn thumbnail_tier(px: u32) -> u32 {
    THUMBNAIL_TIERS
        .iter()
        .copied()
        .find(|&t| t >= px)
        .unwrap_or(THUMBNAIL_TIERS[THUMBNAIL_TIERS.len() - 1])
}

/// 缩略图管线版本。解码器、色彩策略、缩放或存储格式变化时提升。
/// v0：#44 的 sRGB 管线；v1：#45 的色彩管理管线。
/// 缩小方式（#48）也是版本的一部分：改 `DEFAULT_DOWNSCALE` 即换缓存，旧缓存整体作废。
pub const fn thumbnail_pipeline(downscale: Downscale) -> &'static str {
    match downscale {
        Downscale::LinearLight => "v2",
        Downscale::EncodedValue => "v2-encoded",
    }
}

pub use description::{
    Cicp, ColourDeclaration, ColourDescription, ColourModel, HdrKind, IccKind, IccSummary,
};
