//! 按颜色找图的色卡：从原图字节算出一张图的代表色，存成 48 字节，再按颜色评分。
//!
//! ```text
//! extract_palette(原图字节)            → ImagePalette（至多 5 主色 + 1 点缀色）
//! ImagePalette::encode / decode        ↔ 48 字节
//! ColorQuery::grouped(all, any, 容差)   → 按分组和面积筛选，保留重复
//! ColorQuery::new(颜色, 容差)           → 原有的近色去重、色差与权重评分
//!   .score(&ImagePalette)              → 一张图的评分
//!   .scan(&[CompactPaletteRow])        → 成批扫描，评分与上面逐位相同
//! PaletteSpread::count(成批的行)        → 各色相与黑白灰各有多少张
//! ```
//!
//! 颜色一律由 Kinshoko 从像素算出，不读 Eagle 的 `palettes`（`docs/discovery/roadmap.md` 按颜色找图）：
//! 迁入的图与新收的图用同一套算法，才能放在一起比。
//!
//! 这里只算，不碰资料库、缩略图缓存和界面。工作区按颜色找图时用 [`ColorQuery::grouped`]。

mod codec;
mod extract;
mod oklab;
mod query;

use std::fmt;

use crate::fidelity::budget::RenderError;
use crate::fidelity::inspect::inspect;
use crate::fidelity::render::colour_sample;
use oklab::Oklab;

pub use codec::{ENCODED_PALETTE_LEN, PaletteDecodeError};
pub use query::{
    ColorQuery, ColorQueryError, ColorTolerance, CompactPaletteRow, PaletteSpread, SPREAD_GREYS,
    SPREAD_HUES,
};

/// 取色时把图缩到最长边这么多像素：细的领带和勾线还分得出。改动它要提升 [`codec`] 的版本。
pub(super) const SAMPLE: u32 = 192;

/// 主色的槽数。
const MAIN: usize = 5;
/// 全部槽数：主色之后是点缀色的一槽。
const SLOTS: usize = MAIN + 1;

/// 面积与配色比例的定点单位：各槽加起来正好是它。
const WHOLE: u16 = 4095;

/// 一张图的色卡。前五槽是主色，按配色比例从大到小；最后一槽只放点缀色。
///
/// 各项数值在算出时就已取成存储的精度，编码后再解码得到的是同一个值。
/// 没有任何槽表示已经算过、图里没有看得见的像素（全透明）；这与还没有算是两回事。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImagePalette {
    slots: [Option<PaletteSlot>; SLOTS],
}

/// 色卡上的一种颜色。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PaletteSlot {
    rgb: [u8; 3],
    /// 以 [`WHOLE`] 为 1。
    area: u16,
    /// 以 [`WHOLE`] 为 1。
    share: u16,
    /// 以 255 为 1。
    weight: u8,
    kind: SlotKind,
    searchable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SlotKind {
    /// 画里的颜色。
    Subject,
    /// 只来自包住画面的平整底色，画里没有同色的部分。
    Backdrop,
    /// 面积小、鲜艳、与主色都不同的颜色。
    Accent,
}

impl ImagePalette {
    /// 全透明的图：算过了，没有颜色。
    const COLOURLESS: ImagePalette = ImagePalette {
        slots: [None; SLOTS],
    };

    // 主色按比例稳定排序，点缀始终留在末槽。解码时会用重编码拒绝非规范顺序和空洞。
    fn from_slots(slots: impl IntoIterator<Item = PaletteSlot>) -> Option<Self> {
        let mut palette = Self::COLOURLESS;
        let mut n = 0;
        for slot in slots {
            if slot.is_accent() {
                if palette.slots[MAIN].replace(slot).is_some() {
                    return None;
                }
            } else {
                palette.slots[..MAIN].get_mut(n)?.replace(slot);
                n += 1;
            }
        }
        palette.slots[..n].sort_by_key(|slot| std::cmp::Reverse(slot.unwrap().share));
        Some(palette)
    }

    pub fn is_colourless(&self) -> bool {
        self.slots[0].is_none()
    }

    /// 全部颜色：主色按配色比例从大到小，点缀色在最后。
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

    /// 实际面积：占全部看得见的像素的比例，0～1。
    pub fn area(&self) -> f32 {
        f32::from(self.area) / f32::from(WHOLE)
    }

    /// 配色比例：平整的底色折算之后占整张色卡的比例，0～1。
    pub fn share(&self) -> f32 {
        f32::from(self.share) / f32::from(WHOLE)
    }

    /// 查找时的权重，0～1。
    pub fn weight(&self) -> f32 {
        f32::from(self.weight) / 255.0
    }

    pub fn is_accent(&self) -> bool {
        self.kind == SlotKind::Accent
    }

    /// 只来自包住画面的平整底色。
    pub fn is_backdrop(&self) -> bool {
        self.kind == SlotKind::Backdrop
    }

    /// 参加按颜色找图。零碎的灰只留在色卡上，不参加。
    pub fn is_searchable(&self) -> bool {
        self.searchable
    }
}

/// 一张图算不出色卡的原因。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PaletteError {
    /// 不是支持的图片格式。
    Unsupported,
    /// 解码要用的内存超出预算，也不能分条解码。
    TooLarge { required: u64, available: u64 },
    /// 原图损坏或读不出像素；附解码器的原文。
    Undecodable(String),
}

// 不上界面：补色失败按错误代码记下（session/palettes.rs），Display 只进日志
impl fmt::Display for PaletteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PaletteError::Unsupported => f.write_str("不支持的图片格式"),
            PaletteError::TooLarge {
                required,
                available,
            } => write!(f, "取色要 {required} 字节内存，只有 {available} 字节可用"),
            PaletteError::Undecodable(detail) => write!(f, "取色时解码失败：{detail}"),
        }
    }
}

impl std::error::Error for PaletteError {}

/// 从原图字节算出色卡。颜色解释、方向与动图首帧和缩略图相同；不读写任何文件。
/// 要整张解码，与缩略图共用解码内存预算，超过时排队；只在后台线程调用。
pub fn extract_palette(bytes: &[u8]) -> Result<ImagePalette, PaletteError> {
    let inspection = inspect(bytes)
        .map_err(PaletteError::Undecodable)?
        .ok_or(PaletteError::Unsupported)?;
    let sample = colour_sample(bytes, &inspection, SAMPLE).map_err(|e| match e {
        RenderError::MemoryBudget {
            required,
            available,
        } => PaletteError::TooLarge {
            required,
            available,
        },
        RenderError::Decode(detail) => PaletteError::Undecodable(detail),
    })?;
    Ok(from_sample(&sample))
}

pub(super) fn from_sample(sample: &crate::fidelity::render::ColourSample) -> ImagePalette {
    extract::extract(sample)
}

const CHROMA: f32 = 1.5;

/// 取色时两种颜色差多少。黑白灰与彩色用同一把尺，色度的差放大一些。
fn separation(x: Oklab, y: Oklab) -> f32 {
    let chroma = (x.a - y.a).hypot(x.b - y.b) * CHROMA;
    (x.l - y.l).hypot(chroma)
}

/// 两种颜色至少差这么多才各占一槽。
const APART: f32 = 0.088;

#[cfg(test)]
mod tests;
