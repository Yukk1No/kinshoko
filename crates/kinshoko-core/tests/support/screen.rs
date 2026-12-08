//! 屏幕坐标的简写。

use kinshoko_core::desktop::ScreenRect;

pub fn rect(x: i32, y: i32, width: u32, height: u32) -> ScreenRect {
    ScreenRect {
        x,
        y,
        width,
        height,
    }
}
