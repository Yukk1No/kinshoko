//! 贴边隐藏（F4）与交还焦点（#63）。位置规则在 `kinshoko_core::desktop::EdgeHide`。
//!
//! 一个后台线程做三件事（#7 原型验证过的做法）：
//! - 记下最近一个不属于本进程的前台窗口，贴边隐藏时把焦点交还给它（数位笔马上能画）；
//! - 有收起的钉图时轮询光标：WebView 在 6 像素细边上的 mouseenter 不可靠；
//! - 钉图状态有改动时落盘（拖动时不必每一步都写）。

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::time::{Duration, Instant};

use kinshoko_core::desktop::{DeskPin, PinMotion, PinMove, SavedPin, ScreenRect};
use tauri::{AppHandle, Manager};

use super::pins::{monitors, open_pins, show_edge};
use super::{lock, state};

mod focus;

const TICK: Duration = Duration::from_millis(60);

/// 最近一个不属于本进程的前台窗口（句柄按整数存）。0 表示还没有。
static LAST_EXTERNAL: AtomicIsize = AtomicIsize::new(0);

/// 启动后台线程。
pub fn start(app: &AppHandle) {
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("kinshoko-edge".into())
        .spawn(move || {
            let mut maintenance = Instant::now() + TICK;
            let mut hidden = false;
            loop {
                std::thread::sleep(poll_delay(
                    hidden,
                    maintenance.saturating_duration_since(Instant::now()),
                ));
                let due = Instant::now() >= maintenance;
                if due {
                    remember_external_foreground();
                }
                hidden = lock(&state(&app).edge).any_hidden();
                if hidden && let Some(cursor) = cursor_position() {
                    let moves = lock(&state(&app).edge).hover(cursor);
                    apply(&app, &moves);
                }
                if due {
                    flush(&app, false);
                    maintenance = Instant::now() + TICK;
                }
            }
        });
}

#[test]
fn only_hidden_pins_poll_between_save_ticks() {
    assert_eq!(poll_delay(false, TICK), TICK);
    assert!(poll_delay(true, TICK) <= TICK / 2);
    let remaining = Duration::from_millis(2);
    assert_eq!(poll_delay(true, remaining), remaining);
}

fn poll_delay(hidden: bool, remaining: Duration) -> Duration {
    if hidden {
        remaining.min(TICK / 4)
    } else {
        remaining
    }
}

/// 钉图状态有改动时写回文件。退出前也调用一次。
pub(super) fn flush(app: &AppHandle, exiting: bool) {
    let Some(desktop) = app.try_state::<super::DesktopState>() else {
        return;
    };
    // 先参考组、后钉图状态：桌面上的参考组落盘时写参考组文件。
    // Only the timer may skip the locks. Exit must join an in-flight save and
    // consult Desk even if an edit has not published the wake flag yet.
    if !exiting && !desktop.dirty.load(Ordering::Relaxed) {
        return;
    }
    let saved = {
        let _groups = lock(&desktop.groups);
        let mut store = lock(&desktop.store);
        save_locked(&desktop.dirty, || store.save())
    };
    match saved {
        // 空桌钉上第一张、成员有增减：参考组面板与托盘跟着变（#592、#593）。放开锁后通知。
        Ok(true) if !exiting => super::groups::changed(app),
        Ok(_) => {}
        Err(e) => {
            crate::run_log::error("保存钉图状态失败", e);
        }
    }
}

// Keep the store locked through acknowledgement so no later edit can be cleared.
fn save_locked(
    dirty: &AtomicBool,
    save: impl FnOnce() -> Result<bool, String>,
) -> Result<bool, String> {
    let result = save();
    dirty.store(result.is_err(), Ordering::Relaxed);
    result
}

#[test]
fn dirty_stays_set_until_a_write_succeeds() {
    let dirty = AtomicBool::new(true);
    let failed = save_locked(&dirty, || {
        assert!(dirty.load(Ordering::Relaxed));
        Err("busy".into())
    });
    assert!(failed.is_err());
    assert!(dirty.load(Ordering::Relaxed));
    save_locked(&dirty, || Ok(false)).unwrap();
    assert!(!dirty.load(Ordering::Relaxed));
}

/// 按一次贴边隐藏键：在别的线程上做，快捷键回调不阻塞。
pub fn toggle_in_background(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || toggle(&app));
}

fn toggle(app: &AppHandle) {
    crate::run_log::record(kinshoko_core::diagnostics::LogEvent::PinsHidden);
    let pins = desk_pins(&open_pins(app), &monitors());
    let toggle = lock(&state(app).edge).toggle(&pins);
    apply(app, &toggle.moves);
    if toggle.hidden {
        hand_back_focus();
    }
}

/// 收起的钉图全部回到原位（侧栏里点了一张图，#588 11-19 晚），只收起了一部分时也是；
/// 没有收起的什么都不做。
pub(super) fn reveal(app: &AppHandle) {
    if !lock(&state(app).edge).any_hidden() {
        return;
    }
    let pins = desk_pins(&open_pins(app), &monitors());
    let moves = lock(&state(app).edge).reveal(&pins);
    apply(app, &moves);
}

/// 召回 `pin` 时按全桌贴边显露。目标核对、当前桌面快照与贴边状态修改同持钉图状态锁：
/// 换桌要先改这份状态，所以换桌后的迟到召回在这里落空，不会把新桌的收起状态清掉。
/// 返回 `false` 表示目标已经不在当前桌面。窗口移动仍在锁外做。
pub(super) fn reveal_for_pin(app: &AppHandle, pin: &str) -> bool {
    let screens = monitors();
    let moves = {
        let store = lock(&state(app).store);
        if !store.pins().iter().any(|p| p.id == pin) {
            return false;
        }
        let pins = desk_pins(store.pins(), &screens);
        lock(&state(app).edge).reveal(&pins)
    };
    apply(app, &moves);
    true
}

/// 换了一桌钉图（#591）：之前是收起的，新钉图也直接收起（不带滑动）。
pub(super) fn tuck_all(app: &AppHandle) {
    let pins = desk_pins(&open_pins(app), &monitors());
    let moves = lock(&state(app).edge).tuck_rest(&pins);
    show_edge(app, &moves, PinMotion::Jump);
}

fn desk_pins(pins: &[SavedPin], screens: &[ScreenRect]) -> Vec<DeskPin> {
    pins.iter()
        .map(|pin| {
            let home = pin.rect();
            DeskPin {
                id: pin.id.clone(),
                home,
                monitor: DeskPin::monitor_for(home, screens.iter().copied()).unwrap_or(home),
            }
        })
        .collect()
}

/// 让钉图滑到新位置（#64）：内容在窗口里动画，原生窗口不动（窗口就是显示器，#193）。
/// 收起的钉图只有细边在窗口区域里；没滑出时让点击穿过。
fn apply(app: &AppHandle, moves: &[PinMove]) {
    show_edge(app, moves, PinMotion::Slide);
}

#[cfg(windows)]
fn remember_external_foreground() {
    if let Some((hwnd, pid)) = super::win32::foreground_window()
        && pid != std::process::id()
    {
        LAST_EXTERNAL.store(hwnd, Ordering::Relaxed);
    }
}

/// 焦点在本进程（钉图、主窗口）时，交还给最近的外部前台窗口（通常是绘画软件）。
/// 焦点本来就在外部时不动它。
#[cfg(windows)]
pub(super) fn hand_back_focus() {
    let ours = super::win32::foreground_window().is_some_and(|(_, pid)| pid == std::process::id());
    let last = LAST_EXTERNAL.load(Ordering::Relaxed);
    if let Some(target) = focus::target(ours, last, focus::ReturnTo::External) {
        super::win32::set_foreground(target);
    }
}

#[cfg(windows)]
pub(super) fn restore_menu_focus(focused: bool, previous: Option<isize>) {
    if let Some(target) = focus::target(focused, 0, focus::ReturnTo::Previous(previous)) {
        super::win32::set_foreground(target);
    }
}

#[cfg(not(windows))]
pub(super) fn restore_menu_focus(_: bool, _: Option<isize>) {}

#[cfg(windows)]
fn cursor_position() -> Option<(i32, i32)> {
    super::win32::cursor_position()
}

#[cfg(not(windows))]
fn remember_external_foreground() {
    let _ = &LAST_EXTERNAL;
}

#[cfg(not(windows))]
pub(super) fn hand_back_focus() {}

#[cfg(not(windows))]
fn cursor_position() -> Option<(i32, i32)> {
    None
}
