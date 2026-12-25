//! 用真实的 Windows 接口核对，不改前台、不送按键：游戏记录写在本测试自己的注册表项里，快捷键换成
//! 几乎没人用的组合键。真的把按键送进前台窗口的一条默认不跑，见 [`delivery`]。
#![allow(unsafe_code)]

use std::ptr;
use std::sync::mpsc;
use std::time::Instant;

use kinshoko_core::{AppSettings, GlobalShortcuts, HotkeyFailure, HotkeyRegistrar, ShortcutAction};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT, RegisterHotKey, UnregisterHotKey, VK_F13,
    VK_F14, VK_F15,
};

use super::*;

mod delivery;

/// 本测试自己的游戏记录，离开作用域时删掉。
struct TestGames(String);

impl TestGames {
    fn new() -> Self {
        Self(format!(
            r"Software\KinshokoGameTest-{}",
            uuid::Uuid::new_v4()
        ))
    }

    fn add(&self, name: &str, exe: Option<&str>) {
        let game = CURRENT_USER.create(format!(r"{}\{name}", self.0)).unwrap();
        game.set_u32("Type", 1).unwrap();
        if let Some(exe) = exe {
            game.set_string(GAME_EXE, exe).unwrap();
        }
    }
}

impl Drop for TestGames {
    fn drop(&mut self) {
        let _ = CURRENT_USER.remove_tree(&self.0);
    }
}

#[test]
fn games_are_read_from_the_records_that_name_a_program() {
    let games = TestGames::new();
    assert!(known_games(&games.0).is_empty(), "记录不在时为空");
    games.add("a", Some(r"D:\某游戏\Game.exe"));
    games.add("b", None);
    games.add("c", Some(r"C:\other.exe"));

    let mut found = known_games(&games.0);
    found.sort();
    assert_eq!(found, [r"C:\other.exe", r"D:\某游戏\Game.exe"]);

    // 游戏记录随时会变，每次都读当时的。
    games.add("b", Some(r"C:\new.exe"));
    assert_eq!(known_games(&games.0).len(), 3);
}

/// 系统的全局热键表。平常把 F1、F3、F4 换成不会有人用的组合键，测试时不影响电脑上的其他程序。
struct SystemHotkeys {
    /// 按下时收 `WM_HOTKEY` 的窗口，由注册的线程建立；为空时发给线程。
    window: HWND,
    key: fn(&str) -> (u32, i32),
}

const MODS: u32 = MOD_CONTROL | MOD_ALT | MOD_SHIFT;

fn stand_in(accelerator: &str) -> i32 {
    i32::from(match accelerator {
        "F1" => VK_F13,
        "F3" => VK_F14,
        "F4" => VK_F15,
        other => panic!("没有给 {other} 准备替代键"),
    })
}

fn register(window: HWND, mods: u32, key: i32) -> bool {
    // SAFETY：窗口为空或由本线程建立；由同一线程注销，线程结束时系统也会收回。
    unsafe { RegisterHotKey(window, key, mods | MOD_NOREPEAT, key as u32) != 0 }
}

impl HotkeyRegistrar for SystemHotkeys {
    fn register(&mut self, _: ShortcutAction, accelerator: &str) -> Result<(), HotkeyFailure> {
        let (mods, key) = (self.key)(accelerator);
        register(self.window, mods, key)
            .then_some(())
            .ok_or(HotkeyFailure::Taken)
    }

    fn unregister(&mut self, accelerator: &str) {
        // SAFETY：只传值。
        unsafe { UnregisterHotKey(self.window, (self.key)(accelerator).1) };
    }
}

/// 别的程序（另一个线程，系统按线程区分）此刻能不能占到这个键。只试一下，线程结束时系统收回。
fn another_program_can_take(key: i32) -> bool {
    std::thread::spawn(move || register(ptr::null_mut(), MODS, key))
        .join()
        .unwrap()
}

/// 系统只把没人注册的键送给前台程序。让出期间系统的热键表里没有我们的键，离开后又有了。
#[test]
fn the_system_holds_none_of_our_keys_while_a_game_is_in_front() {
    // 热键表全系统共用：别的工作区同时跑这条时轮流来。进程结束时系统放开文件锁。
    let turn = std::fs::File::create(std::env::temp_dir().join("kinshoko-hotkey-test.lock"));
    let turn = turn.unwrap();
    turn.lock().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let settings = AppSettings::open(dir.path()).unwrap();
    let keys = ["F1", "F3", "F4"].map(stand_in);
    let hotkeys = SystemHotkeys {
        window: ptr::null_mut(),
        key: |accelerator| (MODS, stand_in(accelerator)),
    };
    let mut shortcuts = GlobalShortcuts::start(hotkeys, &settings);
    assert_eq!(keys.map(another_program_can_take), [false; 3]);

    shortcuts.set_game_in_front(&settings, true);
    assert_eq!(keys.map(another_program_can_take), [true; 3]);

    shortcuts.set_game_in_front(&settings, false);
    assert_eq!(keys.map(another_program_can_take), [false; 3]);

    // 让出期间被别的程序占走一个：离开后只有它标出原因，对方放开后下一次就恢复。
    shortcuts.set_game_in_front(&settings, true);
    let (release, wait) = mpsc::channel::<()>();
    let (taken, is_taken) = mpsc::channel();
    let other = std::thread::spawn(move || {
        taken
            .send(register(ptr::null_mut(), MODS, keys[0]))
            .unwrap();
        let _ = wait.recv();
    });
    assert!(is_taken.recv().unwrap());
    shortcuts.set_game_in_front(&settings, false);
    let problems = |shortcuts: &GlobalShortcuts<SystemHotkeys>| {
        let bindings = shortcuts.bindings(&settings);
        bindings.into_iter().map(|b| b.problem).collect::<Vec<_>>()
    };
    assert_eq!(
        problems(&shortcuts),
        [Some(HotkeyFailure::Taken), None, None]
    );
    drop(release);
    other.join().unwrap();
    shortcuts.set_game_in_front(&settings, true);
    shortcuts.set_game_in_front(&settings, false);
    assert_eq!(problems(&shortcuts), [None, None, None]);
}

/// 画画时一直开着，两秒一次的复查不能费事。
#[test]
fn one_look_at_the_foreground_is_cheap() {
    let games = TestGames::new();
    for i in 0..100 {
        games.add(&i.to_string(), Some(r"D:\some\game\folder\game.exe"));
    }
    let started = Instant::now();
    for _ in 0..20 {
        let _ = (
            front_window(),
            crate::tagging::user_notification_state(),
            known_games(&games.0),
        );
    }
    let each = started.elapsed() / 20;
    println!("one look: {each:?}");
    assert!(each < Duration::from_millis(100), "{each:?}");
}
