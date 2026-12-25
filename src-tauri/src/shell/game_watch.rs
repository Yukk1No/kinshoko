//! 游戏在前台时把全局快捷键让给它，离开后按当时的设置注册回来（ADR 0027）。
//!
//! 自己的线程上等前台切换，每次都重新读当时的前台：切得再快，最后总与眼前的窗口一致。
//! 注册与放掉快捷键要等主线程，所以不能在主线程上做（见 [`super`] 的线程规则）。

use std::io;
use std::sync::Once;
use std::time::Duration;

use kinshoko_core::diagnostics::LogEvent;
use kinshoko_core::game_in_front;
use tauri::{AppHandle, Manager};
use windows::core::HRESULT;
use windows_registry::CURRENT_USER;
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND};

use super::ShellState;
use crate::app_notice::{AppNotice, publish};
use crate::desktop::win32::{FrontChanges, front_window};

/// Windows 记下的游戏（Game Bar 与游戏模式用的就是它），每个子项一个。没有公开文档。
const GAMES: &str = r"System\GameConfigStore\Children";
const GAME_EXE: &str = "MatchedExeFullPath";

/// 前台没有切换时也隔这么久再看一次：进入独占全屏、Windows 刚把新游戏记下来，都没有前台事件。
const RECHECK: Duration = Duration::from_secs(2);

pub(super) fn start(app: &AppHandle) {
    let app = app.clone();
    let started = std::thread::Builder::new()
        .name("game watch".into())
        .spawn(move || watch(GAMES, |in_front| apply(&app, in_front)));
    if let Err(error) = started {
        crate::run_log::warn("start game watch", error);
    }
}

/// 前台换成游戏或离开游戏时各调用一次 `changed`。不会返回。
fn watch(games: &str, mut changed: impl FnMut(bool)) {
    let changes = FrontChanges::listen()
        .map_err(|error| crate::run_log::warn("listen for foreground changes", error))
        .ok();
    let mut in_front = false;
    loop {
        let now = game_in_front(
            front_window().as_ref(),
            crate::tagging::user_notification_state(),
            &known_games(games),
        );
        if now != in_front {
            in_front = now;
            changed(now);
        }
        match &changes {
            Some(changes) => changes.wait(RECHECK),
            None => std::thread::sleep(RECHECK),
        }
    }
}

fn apply(app: &AppHandle, in_front: bool) {
    // 钉图的按键不用等主线程，先让出。
    crate::desktop::set_game_in_front(app, in_front);
    let (before, after) = {
        let state = app.state::<ShellState>();
        let Ok(mut guard) = state.0.lock() else {
            return;
        };
        let shell = &mut *guard;
        let before = shell.shortcuts.bindings(&shell.settings);
        shell.shortcuts.set_game_in_front(&shell.settings, in_front);
        (before, shell.shortcuts.bindings(&shell.settings))
    };
    // 设置页开着时要跟着标出或去掉“未注册”。
    if before != after {
        publish(app, AppNotice::ShortcutProblemsChanged);
    }
    crate::run_log::record(if in_front {
        LogEvent::ShortcutsYielded
    } else {
        let unregistered = after.iter().filter(|b| b.problem.is_some()).count() as u32;
        LogEvent::ShortcutsRestored { unregistered }
    });
}

/// Windows 记录的游戏程序的完整路径。记录不在（从没玩过游戏的电脑）时为空；读失败只记一次日志。
fn known_games(path: &str) -> Vec<String> {
    let games = CURRENT_USER.open(path).and_then(|store| {
        let games = store.keys()?;
        // 多数子项没有程序路径，略过。
        Ok(games
            .filter_map(|game| store.open(game).ok()?.get_string(GAME_EXE).ok())
            .collect())
    });
    games.unwrap_or_else(|error| {
        let missing = [ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND]
            .iter()
            .any(|&code| error.code() == HRESULT::from_win32(code));
        if !missing {
            static REPORTED: Once = Once::new();
            REPORTED.call_once(|| {
                crate::run_log::warn("read Windows game records", io::Error::from(error));
            });
        }
        Vec::new()
    })
}

#[cfg(test)]
mod tests;
