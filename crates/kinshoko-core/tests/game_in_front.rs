//! 前台是不是游戏（ADR 0027）：窗口化、无边框与独占全屏的游戏要认出来，普通程序全屏不能算。

use kinshoko_core::tagging::UserNotificationState::{
    self, AcceptsNotifications, App, Busy, PresentationMode, RunningD3dFullScreen,
};
use kinshoko_core::{FrontWindow, game_in_front};

const GAME: &str = r"D:\Games\某游戏\Game\Client.exe";

fn front(exe: &str, fills_monitor: bool) -> FrontWindow {
    FrontWindow {
        ours: false,
        exe: Some(exe.to_owned()),
        fills_monitor,
    }
}

fn is_game(front: &FrontWindow, state: UserNotificationState) -> bool {
    game_in_front(Some(front), Some(state), &[GAME.to_owned()])
}

#[test]
fn a_game_windows_knows_is_recognised_windowed_and_borderless() {
    assert!(is_game(&front(GAME, false), AcceptsNotifications));
    assert!(is_game(&front(GAME, true), Busy));
    // 路径不分大小写，中文之外的字母也一样。
    assert!(is_game(
        &front(&GAME.to_uppercase(), false),
        AcceptsNotifications
    ));
}

#[test]
fn an_unknown_game_is_recognised_in_exclusive_full_screen() {
    assert!(is_game(&front(r"D:\new.exe", true), RunningD3dFullScreen));
    // 管理员身份或受保护的游戏可能读不到路径。
    let unreadable = FrontWindow {
        exe: None,
        ..front("", true)
    };
    assert!(is_game(&unreadable, RunningD3dFullScreen));
}

#[test]
fn ordinary_programs_in_full_screen_are_not_games() {
    for state in [Busy, PresentationMode, App, AcceptsNotifications] {
        for exe in [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files\CELSYS\CLIP STUDIO PAINT.exe",
            // 与游戏同名但在别处、只是路径的一部分，都不算。
            r"D:\Other\Client.exe",
            r"D:\Games\某游戏\Game\Client.exe.bak",
        ] {
            assert!(!is_game(&front(exe, true), state), "{exe} {state:?}");
        }
    }
}

/// 独占全屏的游戏还没收起时切到旁边的小窗口：前台已经不是游戏。
#[test]
fn a_window_in_front_of_an_exclusive_full_screen_game_is_not_the_game() {
    assert!(!is_game(
        &front(r"C:\chat.exe", false),
        RunningD3dFullScreen
    ));
}

#[test]
fn our_own_window_no_window_and_unknown_state_are_not_games() {
    let ours = FrontWindow {
        ours: true,
        ..front(GAME, true)
    };
    assert!(!is_game(&ours, RunningD3dFullScreen));
    assert!(!game_in_front(
        None,
        Some(RunningD3dFullScreen),
        &[GAME.to_owned()]
    ));
    assert!(!game_in_front(Some(&front(r"D:\new.exe", true)), None, &[]));
}
