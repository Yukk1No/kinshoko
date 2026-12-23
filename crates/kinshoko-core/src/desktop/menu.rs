//! 钉图的统一样式菜单（#102 T5，#106）。
//!
//! 钉图窗口小且透明，菜单画不下，也不能在里面渲染：菜单由一个独立的置顶无边框菜单窗口承载。
//! 菜单窗口盖住指针所在的显示器（让出最下面一行，[`menu_surface`]），菜单从指针处（[`MenuSurface::x`]、`y`）
//! 弹出；页面里的菜单按 Base UI 的碰撞规则翻转、平移，保持在窗口——也就是这台显示器——之内，
//! 子菜单同样如此。窗口按物理像素放，页面按自己的 devicePixelRatio 换算，125%／150% 缩放下也对。
//! 菜单要显示的状态（[`PinMenu`]）由应用壳按钉图此刻的状态算出。

use serde::Serialize;
use ts_rs::TS;

use crate::error_projection::ErrorKind;

use super::{PinContent, SavedPin, ScreenRect};

/// 菜单窗口放在哪里、菜单从哪里弹出。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct MenuSurface {
    /// 菜单窗口：指针所在的显示器让出最下面一行（[`super::overlay_window`]），物理像素。
    pub window: ScreenRect,
    /// 指针相对窗口左上角的位置，物理像素，总在窗口内。
    pub x: i32,
    pub y: i32,
}

/// 指针 `cursor`（屏幕物理像素）处弹出菜单时，菜单窗口的位置与锚点。
///
/// 用指针所在的显示器（左、上边含，右、下边不含）；指针落在显示器之间的空隙或屏幕外时，
/// 用最近的那台，锚点夹在它里面。没有显示器时为 `None`。
pub fn menu_surface(cursor: (i32, i32), monitors: &[ScreenRect]) -> Option<MenuSurface> {
    let (cx, cy) = (i64::from(cursor.0), i64::from(cursor.1));
    // 点到显示器的距离（平方）；在显示器内为 0。
    let distance = |m: &&ScreenRect| {
        let (left, top) = (i64::from(m.x), i64::from(m.y));
        let right = left + i64::from(m.width) - 1;
        let bottom = top + i64::from(m.height) - 1;
        let dx = (left - cx).max(0).max(cx - right);
        let dy = (top - cy).max(0).max(cy - bottom);
        dx * dx + dy * dy
    };
    let monitor = monitors
        .iter()
        .filter(|m| m.width > 0 && m.height > 0)
        .min_by_key(distance)?;
    // 菜单窗口让出最下面一行，免得被当成全屏程序（#230，ADR 0011）；锚点夹在窗口里。
    let window = super::overlay_window(*monitor);
    let inside = |c: i64, start: i32, size: u32| {
        (c - i64::from(start)).clamp(0, i64::from(size.max(1)) - 1) as i32
    };
    Some(MenuSurface {
        window,
        x: inside(cx, window.x, window.width),
        y: inside(cy, window.y, window.height),
    })
}

/// 钉图菜单要显示的状态。菜单项的取舍与文字在页面里（`src/desktop/PinMenu.tsx`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PinMenu {
    pub pin: String,
    /// 截图钉图（还不在资料库里）；否则是资料库钉图。
    pub capture: bool,
    /// 透明度，百分比。
    pub opacity: u32,
    pub locked: bool,
    /// 黑白显示。
    pub grayscale: bool,
    /// 已是原始大小（100%）。
    pub actual_size: bool,
    /// 安全模式下被遮蔽着（资料库钉图）。
    pub veiled: bool,
    /// 安全模式下不能复制（确认显示后仍不能复制）。
    pub copy_blocked: bool,
    /// 能收藏：截图钉图，且已有登记的资料库。
    pub can_collect: bool,
    /// 画师点了遮蔽钉图上的小圆锁：只问“显示这张图？”（原生钉图，#285）。
    pub confirm_reveal: bool,
}

impl PinMenu {
    /// `veiled`：钉图此刻被遮蔽；`has_library`：已有登记的资料库。
    pub fn new(pin: &SavedPin, veiled: bool, copy_blocked: bool, has_library: bool) -> PinMenu {
        let capture = matches!(pin.content, PinContent::Capture { .. });
        PinMenu {
            pin: pin.id.clone(),
            capture,
            opacity: (pin.opacity * 100.0).round() as u32,
            locked: pin.locked,
            grayscale: pin.grayscale,
            actual_size: (pin.placement.scale - 1.0).abs() < 1e-9,
            veiled,
            copy_blocked,
            can_collect: capture && has_library,
            confirm_reveal: false,
        }
    }
}

/// 做完钉图菜单里的一项后在钉图上提示什么（#355）。文字由菜单页面按界面语言取。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum PinNotice {
    Locked,
    Unlocked,
    Copied,
    /// 截图钉图的“收藏”：保存位置在主窗口里选。
    ChooseSaveLocation,
    /// 菜单动作失败：只带错误代码与参数，页面按界面语言写出原因。
    Failed {
        error: ErrorKind,
    },
}

impl<E: Into<ErrorKind>> From<E> for PinNotice {
    fn from(error: E) -> Self {
        PinNotice::Failed {
            error: error.into(),
        }
    }
}

/// 菜单窗口要显示的一次菜单：编号（关掉旧的、不认过期的选择）、窗口与锚点、菜单状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PinMenuOpen {
    pub generation: u32,
    pub surface: MenuSurface,
    pub menu: PinMenu,
}

/// 钉图菜单“在 Kinshoko 中打开”请主窗口打开什么：资料库钉图的参考图（查看器，参考视图），
/// 或截图钉图所在的截图历史。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum OpenInKinshoko {
    #[serde(rename_all = "camelCase")]
    Reference {
        library_id: String,
        image_id: String,
    },
    #[serde(rename_all = "camelCase")]
    Capture { capture_id: String },
}

impl OpenInKinshoko {
    /// 钉图对应的打开请求。
    pub fn of(pin: &SavedPin) -> OpenInKinshoko {
        match &pin.content {
            PinContent::Reference {
                library_id,
                image_id,
                ..
            } => OpenInKinshoko::Reference {
                library_id: library_id.clone(),
                image_id: image_id.clone(),
            },
            PinContent::Capture { capture_id } => OpenInKinshoko::Capture {
                capture_id: capture_id.clone(),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{PinContent, PinMenu, PinNotice, SavedPin};
    use crate::desktop::{PinError, PinVeils, Placement};

    #[test]
    fn locally_revealing_a_sealed_pin_does_not_allow_copy() {
        let pin = SavedPin {
            id: "pin".into(),
            content: PinContent::Reference {
                library_id: "library".into(),
                image_id: "image".into(),
                source_width: 1,
                source_height: 1,
            },
            width: 1,
            height: 1,
            crop: None,
            placement: Placement::default(),
            opacity: 1.0,
            locked: false,
            grayscale: false,
            member: None,
        };
        let mut veils = PinVeils::new(true);
        let menu = |veils: &PinVeils, sealed| {
            serde_json::to_value(PinMenu::new(
                &pin,
                veils.veiled(&pin, sealed),
                veils.copy_blocked(&pin, sealed),
                true,
            ))
            .unwrap()
        };
        assert_eq!(menu(&veils, Some(true))["veiled"], true);
        assert_eq!(menu(&veils, Some(true))["copyBlocked"], true);
        veils.reveal(&pin.id);
        let revealed = menu(&veils, Some(true));
        assert_eq!(revealed["veiled"], false);
        assert_eq!(revealed["copyBlocked"], true);
        assert_eq!(menu(&veils, None)["copyBlocked"], true);
        assert_eq!(menu(&veils, Some(false))["copyBlocked"], false);
        veils.set_safe_mode(false);
        assert_eq!(menu(&veils, Some(true))["copyBlocked"], false);
    }

    /// 菜单动作失败时，提示里的错误只带代码与参数，形状与 #836 前相同。
    #[test]
    fn a_failed_notice_carries_the_error_code() {
        assert_eq!(
            serde_json::to_value(PinNotice::from(PinError::CropOutsideImage)).unwrap(),
            serde_json::json!({ "kind": "failed", "error": { "code": "cropOutsideImage" } })
        );
        assert_eq!(
            serde_json::to_value(PinNotice::Copied).unwrap(),
            serde_json::json!({ "kind": "copied" })
        );
    }
}
