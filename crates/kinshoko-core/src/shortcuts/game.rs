//! 前台窗口是不是游戏：是的话全局快捷键让给它（ADR 0027）。
//!
//! 只看两样：前台程序在不在 Windows 自己的游戏记录里（窗口化、无边框都认得出），或者前台窗口正以
//! Direct3D 独占全屏运行。“盖满屏幕”单独不算：浏览器、播放器、绘画软件全屏时同样盖满。
//! 读取系统状态由应用壳实现。

use crate::tagging::UserNotificationState;

/// 前台窗口，由应用壳读出。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrontWindow {
    /// 是不是 Kinshoko 自己的窗口。
    pub ours: bool,
    /// 所属程序的完整路径；读不到时为 `None`。只用来比对，不写进日志。
    pub exe: Option<String>,
    /// 是否盖满所在的显示器。
    pub fills_monitor: bool,
}

/// 前台是不是游戏。`known_games` 是 Windows 记录的游戏程序的完整路径。拿不准时算不是：
/// 快捷键没让出去，画师还能换一个键；快捷键无故失效更难发现。
pub fn game_in_front(
    front: Option<&FrontWindow>,
    state: Option<UserNotificationState>,
    known_games: &[String],
) -> bool {
    let Some(front) = front.filter(|front| !front.ours) else {
        return false;
    };
    let known = front.exe.as_ref().is_some_and(|exe| {
        let exe = exe.to_lowercase();
        known_games.iter().any(|game| game.to_lowercase() == exe)
    });
    // 系统报的是“有程序在独占全屏”，不说是哪一个，所以还要前台窗口自己盖满显示器。
    let exclusive = state == Some(UserNotificationState::RunningD3dFullScreen);
    known || (exclusive && front.fills_monitor)
}
