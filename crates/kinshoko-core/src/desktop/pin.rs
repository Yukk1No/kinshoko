//! 桌面钉图的状态与持久化（#63）：重新打开后恢复钉图的位置、裁切、翻转与旋转，
//! 以及右键菜单里的透明度与锁定（#64）。
//!
//! 保存在应用数据目录的 `pins.json`。每次改动先写临时文件再改名，写到一半断电也不会留下半份。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{CaptureHistory, Region, ScreenRect, Turn};
use crate::library::ReferenceImage;

const PINS_FILE: &str = "pins.json";
const FORMAT_VERSION: u32 = 1;

/// 恢复时至少留在显示器上的像素，保证钉图还能抓住拖回来。
pub const RESTORE_KEEP: u32 = 64;

/// 缩放的范围（图片像素 → 物理像素）。
pub const MIN_SCALE: f64 = 0.05;
pub const MAX_SCALE: f64 = 10.0;
/// 缩小时窗口较长的一边不小于这么多物理像素，免得缩成抓不住的一点。
pub const MIN_SIDE: u32 = 24;
/// 透明度的下限：再淡就看不见、找不回来了（#64）。
pub const MIN_OPACITY: f64 = 0.1;

/// 钉图在桌面上的摆放：位置、缩放、翻转与旋转。
///
/// 与参考组的成员摆放同义（#66 把它存进参考组）；透明度、锁定不在这里（桌面上的参考组另存在成员上，#590）。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Placement {
    /// 原位：窗口外框左上角，物理像素。贴边隐藏不改变它。
    pub x: i32,
    pub y: i32,
    /// 图片像素 → 物理像素。1 表示未缩放，逐像素显示。
    pub scale: f64,
    pub flip_h: bool,
    pub flip_v: bool,
    /// 顺时针四分之一圈数，0～3。
    pub rotation: u8,
}

impl Default for Placement {
    fn default() -> Self {
        Placement {
            x: 0,
            y: 0,
            scale: 1.0,
            flip_h: false,
            flip_v: false,
            rotation: 0,
        }
    }
}

/// 新钉图较长的一边最多占显示器的这一部分（五分之三）；小图不缩小。
const FIT_NUMERATOR: f64 = 3.0;
const FIT_DENOMINATOR: f64 = 5.0;

/// 钉图显示的是什么。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[ts(export)]
pub enum PinContent {
    /// 截图历史中的一张截图。
    #[serde(rename_all = "camelCase")]
    Capture { capture_id: String },
    /// 资料库中的一张参考图（参考视图，#65）。经参考视角读取：被封印的图也能钉，原位遮蔽。
    /// 记下原图尺寸，局部（[`SavedPin::crop`]）总能核对是否在图内。
    #[serde(rename_all = "camelCase")]
    Reference {
        library_id: String,
        image_id: String,
        source_width: u32,
        source_height: u32,
    },
}

/// 建钉图时的错误。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PinError {
    /// 框选的局部是空的，或超出了原图。
    CropOutsideImage,
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl std::fmt::Display for PinError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PinError::CropOutsideImage => write!(f, "框选的局部是空的，或超出了原图"),
        }
    }
}

impl std::error::Error for PinError {}

/// 新钉图的初始缩放：放得下时为 1（逐像素），否则缩到每边不超过显示器的五分之三。
pub fn initial_scale(width: u32, height: u32, monitor: ScreenRect) -> f64 {
    let fit = |screen: u32, side: u32| {
        f64::from(screen) * FIT_NUMERATOR / FIT_DENOMINATOR / f64::from(side.max(1))
    };
    fit(monitor.width, width)
        .min(fit(monitor.height, height))
        .clamp(MIN_SCALE, 1.0)
}

/// 一个桌面钉图要恢复的全部状态。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SavedPin {
    pub id: String,
    pub content: PinContent,
    /// 只显示图片的这一块（图片像素）；`None` 为整张。
    pub crop: Option<Region>,
    /// 显示部分的像素尺寸（裁切后、未旋转）。
    pub width: u32,
    pub height: u32,
    pub placement: Placement,
    /// 透明度，[`MIN_OPACITY`]～1。只属于桌面钉图（#64）。
    #[serde(default = "opaque")]
    pub opacity: f64,
    /// 锁定后不响应拖动与缩放（#64）。
    #[serde(default)]
    pub locked: bool,
    /// 黑白显示（不改原图）。
    #[serde(default)]
    pub grayscale: bool,
    /// 从参考组打开的钉图来自哪个成员（#66）；存回这个参考组时更新那个成员。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub member: Option<GroupMemberRef>,
}

/// 钉图来自参考组的哪个成员（#66）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GroupMemberRef {
    pub group_id: String,
    pub member_id: String,
}

fn opaque() -> f64 {
    1.0
}

impl SavedPin {
    /// 资料库中一张参考图的钉图：整图（`crop` 为 `None`），或框出的局部（原图像素）。
    /// 局部为空或超出原图时为 [`PinError::CropOutsideImage`]。不透明、不锁定。
    pub fn reference(
        id: &str,
        library_id: &str,
        image: &ReferenceImage,
        crop: Option<Region>,
        placement: Placement,
    ) -> Result<SavedPin, PinError> {
        let (width, height) = match crop {
            None => (image.width, image.height),
            Some(c) => {
                let inside = |start: u32, len: u32, size: u32| {
                    len > 0 && start.checked_add(len).is_some_and(|end| end <= size)
                };
                if !inside(c.x, c.width, image.width) || !inside(c.y, c.height, image.height) {
                    return Err(PinError::CropOutsideImage);
                }
                (c.width, c.height)
            }
        };
        Ok(SavedPin {
            id: id.to_owned(),
            content: PinContent::Reference {
                library_id: library_id.to_owned(),
                image_id: image.id.clone(),
                source_width: image.width,
                source_height: image.height,
            },
            crop,
            width,
            height,
            placement,
            opacity: 1.0,
            locked: false,
            grayscale: false,
            member: None,
        })
    }

    /// 窗口的物理像素尺寸：显示部分按缩放取整，旋转奇数圈时宽高互换。
    /// 与前端 `pinCanvasSize` 的算法相同，canvas 后备尺寸正好等于窗口。
    pub fn window_size(&self) -> (u32, u32) {
        let p = &self.placement;
        let (w, h) = if p.rotation % 2 == 1 {
            (self.height, self.width)
        } else {
            (self.width, self.height)
        };
        let side = |v: u32| ((f64::from(v) * p.scale).round() as u32).max(1);
        (side(w), side(h))
    }

    /// 旋转后、缩放后、未取整的内容尺寸（物理像素）。[`window_size`](Self::window_size) 是它取整。
    pub fn exact_size(&self) -> (f64, f64) {
        let p = &self.placement;
        let (w, h) = if p.rotation % 2 == 1 {
            (self.height, self.width)
        } else {
            (self.width, self.height)
        };
        (f64::from(w.max(1)) * p.scale, f64::from(h.max(1)) * p.scale)
    }

    /// 原位上的窗口矩形。
    pub fn rect(&self) -> ScreenRect {
        let (width, height) = self.window_size();
        ScreenRect {
            x: self.placement.x,
            y: self.placement.y,
            width,
            height,
        }
    }

    /// 屏幕上的框选完整落在参考图内时，反算原图像素。先撤销旋转，再撤销翻转，
    /// 最后加回原有局部的起点。整数比例向外取整，不受缩放或浮点误差影响。
    pub fn reference_region(&self, shown: ScreenRect, selected: ScreenRect) -> Option<Region> {
        let PinContent::Reference {
            source_width,
            source_height,
            ..
        } = self.content
        else {
            return None;
        };
        let right = |r: ScreenRect| i64::from(r.x) + i64::from(r.width);
        let bottom = |r: ScreenRect| i64::from(r.y) + i64::from(r.height);
        if shown.width == 0
            || shown.height == 0
            || selected.width == 0
            || selected.height == 0
            || selected.x < shown.x
            || selected.y < shown.y
            || right(selected) > right(shown)
            || bottom(selected) > bottom(shown)
        {
            return None;
        }
        let original = self.crop.unwrap_or(Region {
            x: 0,
            y: 0,
            width: source_width,
            height: source_height,
        });
        let mut bounds = (u32::MAX, u32::MAX, 0, 0);
        for sx in [i64::from(selected.x), right(selected)] {
            for sy in [i64::from(selected.y), bottom(selected)] {
                let x = ((sx - i64::from(shown.x)) as u64, u64::from(shown.width));
                let y = ((sy - i64::from(shown.y)) as u64, u64::from(shown.height));
                let reverse = |(n, d): (u64, u64)| (d - n, d);
                let (mut u, mut v) = match self.placement.rotation % 4 {
                    0 => (x, y),
                    1 => (y, reverse(x)),
                    2 => (reverse(x), reverse(y)),
                    _ => (reverse(y), x),
                };
                if self.placement.flip_h {
                    u = reverse(u);
                }
                if self.placement.flip_v {
                    v = reverse(v);
                }
                let floor = |(n, d): (u64, u64), size: u32| (n * u64::from(size) / d) as u32;
                let ceil = |(n, d): (u64, u64), size: u32| (n * u64::from(size)).div_ceil(d) as u32;
                bounds.0 = bounds.0.min(floor(u, original.width));
                bounds.1 = bounds.1.min(floor(v, original.height));
                bounds.2 = bounds.2.max(ceil(u, original.width));
                bounds.3 = bounds.3.max(ceil(v, original.height));
            }
        }
        Some(Region {
            x: original.x + bounds.0,
            y: original.y + bounds.1,
            width: bounds.2 - bounds.0,
            height: bounds.3 - bounds.1,
        })
    }

    /// 拖动到 (x, y)（原位，物理像素）。锁定时不动，返回 false。
    pub fn move_to(&mut self, x: i32, y: i32) -> bool {
        if self.locked {
            return false;
        }
        self.placement.x = x;
        self.placement.y = y;
        true
    }

    /// 透明度限制在 [`MIN_OPACITY`]～1；读不懂的值按不透明。
    pub fn set_opacity(&mut self, opacity: f64) {
        self.opacity = if opacity.is_nan() {
            1.0
        } else {
            opacity.clamp(MIN_OPACITY, 1.0)
        };
    }

    /// 缩放限制在 [`MIN_SCALE`]～[`MAX_SCALE`]，较长的一边不小于 [`MIN_SIDE`]。
    pub fn clamp_scale(&self, scale: f64) -> f64 {
        let longest = f64::from(self.width.max(self.height).max(1));
        let floor = (f64::from(MIN_SIDE) / longest).max(MIN_SCALE);
        scale.clamp(floor.min(MAX_SCALE), MAX_SCALE)
    }

    /// 缩放到 `scale`，屏幕上的 `anchor`（物理像素，例如光标）保持不动。
    /// 缩放限制在 [`MIN_SCALE`]～[`MAX_SCALE`]，较长的一边不小于 [`MIN_SIDE`]。
    /// 锁定时不缩放，返回 false。
    pub fn zoom(&mut self, scale: f64, anchor: (f64, f64)) -> bool {
        if self.locked {
            return false;
        }
        let scale = self.clamp_scale(scale);
        let old = self.rect();
        self.placement.scale = scale;
        let (w, h) = self.window_size();
        // 锚点在窗口内的相对位置不变。
        let fx = (anchor.0 - f64::from(old.x)) / f64::from(old.width.max(1));
        let fy = (anchor.1 - f64::from(old.y)) / f64::from(old.height.max(1));
        self.placement.x = (anchor.0 - fx * f64::from(w)).round() as i32;
        self.placement.y = (anchor.1 - fy * f64::from(h)).round() as i32;
        true
    }

    /// 顺时针旋转 `quarter_turns` 个四分之一圈（负数为逆时针），中心不动。
    pub fn rotate(&mut self, quarter_turns: i32) {
        let before = self.rect();
        let r = (i32::from(self.placement.rotation) + quarter_turns).rem_euclid(4);
        self.placement.rotation = r as u8;
        self.keep_centre(before);
    }

    /// 水平（`horizontal`）或垂直翻转。翻转作用在旋转之前的图片上，窗口不动。
    pub fn flip(&mut self, horizontal: bool) {
        let p = &mut self.placement;
        // 旋转奇数圈时，屏幕上的水平方向是图片的垂直方向。
        if horizontal == p.rotation.is_multiple_of(2) {
            p.flip_h = !p.flip_h;
        } else {
            p.flip_v = !p.flip_v;
        }
    }

    /// 翻转或旋转（中心不动）。快捷键与右键菜单共用。只改摆放，局部的边界不变。
    pub fn turn(&mut self, turn: Turn) {
        match turn {
            Turn::FlipHorizontal => self.flip(true),
            Turn::FlipVertical => self.flip(false),
            Turn::RotateClockwise => self.rotate(1),
            Turn::RotateCounterClockwise => self.rotate(-1),
        }
    }

    fn keep_centre(&mut self, before: ScreenRect) {
        let (w, h) = self.window_size();
        let cx = i64::from(before.x) * 2 + i64::from(before.width);
        let cy = i64::from(before.y) * 2 + i64::from(before.height);
        self.placement.x = ((cx - i64::from(w)) / 2) as i32;
        self.placement.y = ((cy - i64::from(h)) / 2) as i32;
    }

    /// 钉住的截图；资料库钉图为 `None`。
    pub fn capture_id(&self) -> Option<&str> {
        match &self.content {
            PinContent::Capture { capture_id } => Some(capture_id),
            PinContent::Reference { .. } => None,
        }
    }
}

/// `pins.json` 的内容。
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct PinsFile {
    format_version: u32,
    pins: Vec<SavedPin>,
}

/// 桌面钉图的持久化。不是线程安全的；应用壳把它放在锁里。
pub struct PinStore {
    path: PathBuf,
    pins: Vec<SavedPin>,
}

impl PinStore {
    /// 打开 `dir/pins.json`；没有或读不懂时从空开始（钉图只是工作状态，丢了不影响资料）。
    pub fn open(dir: &Path) -> io::Result<PinStore> {
        fs::create_dir_all(dir)?;
        let path = dir.join(PINS_FILE);
        let pins = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<PinsFile>(&bytes)
                .map(|f| f.pins)
                .unwrap_or_default(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e),
        };
        Ok(PinStore { path, pins })
    }

    /// 启动时恢复钉图：去掉截图已不在截图历史中的，把离开了所有显示器的拉回屏幕
    /// （至少 [`RESTORE_KEEP`] 像素可见），并让截图历史知道这些截图仍被钉住。
    /// 资料库钉图都留着：资料库此刻没打开、原图缺失时钉图显示提示，不丢掉画师的摆放。
    /// 返回要重新打开的钉图，按保存的先后。
    pub fn restore(
        &mut self,
        history: &mut CaptureHistory,
        monitors: &[ScreenRect],
    ) -> Vec<SavedPin> {
        self.pins
            .retain(|p| p.capture_id().is_none_or(|c| history.file(c).is_some()));
        for pin in &mut self.pins {
            let (x, y) = pull_onto_screen(pin.rect(), monitors);
            pin.placement.x = x;
            pin.placement.y = y;
            if let Some(capture) = pin.capture_id() {
                history.pin(capture);
            }
        }
        self.pins.clone()
    }

    pub fn pins(&self) -> &[SavedPin] {
        &self.pins
    }

    pub fn get(&self, id: &str) -> Option<&SavedPin> {
        self.pins.iter().find(|p| p.id == id)
    }

    /// 加入或替换一个钉图。
    pub fn put(&mut self, pin: SavedPin) {
        match self.pins.iter_mut().find(|p| p.id == pin.id) {
            Some(old) => *old = pin,
            None => self.pins.push(pin),
        }
    }

    /// 画师关闭了钉图：不再恢复。
    pub fn remove(&mut self, id: &str) -> Option<SavedPin> {
        let at = self.pins.iter().position(|p| p.id == id)?;
        Some(self.pins.remove(at))
    }

    pub fn save(&self) -> io::Result<()> {
        let file = PinsFile {
            format_version: FORMAT_VERSION,
            pins: self.pins.clone(),
        };
        let tmp = self.path.with_extension("json.tmp");
        fs::write(
            &tmp,
            serde_json::to_vec_pretty(&file).map_err(io::Error::other)?,
        )?;
        fs::rename(&tmp, &self.path)
    }
}

/// 窗口还有足够部分在某台显示器上时原样返回；否则拉回最近的显示器，
/// 每个方向至少 [`RESTORE_KEEP`] 像素（窗口更小时整个）可见。
pub fn pull_onto_screen(rect: ScreenRect, monitors: &[ScreenRect]) -> (i32, i32) {
    let keep_w = RESTORE_KEEP.min(rect.width) as i64;
    let keep_h = RESTORE_KEEP.min(rect.height) as i64;
    let overlap = |m: &ScreenRect| {
        let w = (i64::from(rect.x) + i64::from(rect.width))
            .min(i64::from(m.x) + i64::from(m.width))
            - i64::from(rect.x).max(i64::from(m.x));
        let h = (i64::from(rect.y) + i64::from(rect.height))
            .min(i64::from(m.y) + i64::from(m.height))
            - i64::from(rect.y).max(i64::from(m.y));
        (w, h)
    };
    if monitors.iter().any(|m| {
        let (w, h) = overlap(m);
        w >= keep_w && h >= keep_h
    }) {
        return (rect.x, rect.y);
    }
    let centre = |r: &ScreenRect| {
        (
            i64::from(r.x) * 2 + i64::from(r.width),
            i64::from(r.y) * 2 + i64::from(r.height),
        )
    };
    let (cx, cy) = centre(&rect);
    let Some(m) = monitors.iter().min_by_key(|m| {
        let (mx, my) = centre(m);
        (mx - cx).pow(2) + (my - cy).pow(2)
    }) else {
        return (rect.x, rect.y);
    };
    let clamp = |v: i32, start: i32, len: u32, size: u32, keep: i64| {
        let low = i64::from(start) - i64::from(size) + keep;
        let high = i64::from(start) + i64::from(len) - keep;
        i64::from(v).clamp(low, high.max(low)) as i32
    };
    (
        clamp(rect.x, m.x, m.width, rect.width, keep_w),
        clamp(rect.y, m.y, m.height, rect.height, keep_h),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_pin_without_grayscale_key_deserializes_as_false_and_true_round_trips() {
        let legacy = serde_json::json!({
            "id": "p1",
            "content": { "kind": "capture", "captureId": "c1" },
            "crop": null,
            "width": 100,
            "height": 80,
            "placement": { "x": 10, "y": 20, "scale": 1.0, "flipH": false, "flipV": false, "rotation": 0 },
            "opacity": 0.8,
            "locked": true
        });
        let mut pin: SavedPin = serde_json::from_value(legacy).unwrap();
        assert!(!pin.grayscale);

        pin.grayscale = true;
        let round_trip: SavedPin =
            serde_json::from_value(serde_json::to_value(&pin).unwrap()).unwrap();
        assert!(round_trip.grayscale);
    }
}
