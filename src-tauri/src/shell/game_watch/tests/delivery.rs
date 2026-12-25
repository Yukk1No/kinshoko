//! 真的把 F1、F3、F4 送进前台窗口，看是游戏收到还是快捷键被触发；光标停在一张真的钉图窗口上，再送
//! R、H、Esc，看是游戏收到还是钉图收到。会拿走前台、移动光标并按键，所以默认不跑；只在没人用的桌面
//! （CI 虚拟机）上跑：
//!
//! `cargo nextest run -p kinshoko --lib --run-ignored only -E 'test(the_game_gets_the_keys)' --no-capture`
//!
//! “游戏”是本测试程序的一份副本开出来的普通窗口，只有它的路径写进了测试用的游戏记录；同一个程序的
//! 原件充当普通程序。

use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};

use pin_shell::windows::{WinShell, dispatch_pending};
use pin_shell::{GameInFront, Key, PinId, PinInput, PinKeys, PinShell, ScreenRect};
use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VK_ESCAPE, VK_F1,
    VK_F3, VK_F4, VK_H, VK_R,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetForegroundWindow, GetMessageW,
    GetSystemMetrics, GetWindowThreadProcessId, HWND_MESSAGE, MSG, PostMessageW, RegisterClassW,
    SM_CXSCREEN, SM_CYSCREEN, SetCursorPos, SetForegroundWindow, WM_APP, WM_HOTKEY, WM_KEYDOWN,
    WM_KEYUP, WNDCLASSW, WS_OVERLAPPEDWINDOW, WS_POPUP, WS_VISIBLE,
};

use super::*;

const CHILD: &str = "shell::game_watch::tests::delivery::a_window_that_reports_its_keys";
const FULL_SCREEN: &str = "KINSHOKO_TEST_FULL_SCREEN";
const TAKE_FRONT: u32 = WM_APP + 1;

static HOTKEYS: AtomicU32 = AtomicU32::new(0);
static KEYS: AtomicU32 = AtomicU32::new(0);
static RELEASES: AtomicU32 = AtomicU32::new(0);
/// 钉图收到的按键，含按住时的重复。
static PIN_KEYS: AtomicU32 = AtomicU32::new(0);

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match message {
        WM_HOTKEY => {
            HOTKEYS.fetch_add(1, Ordering::SeqCst);
        }
        WM_KEYDOWN => {
            KEYS.fetch_add(1, Ordering::SeqCst);
        }
        WM_KEYUP => {
            RELEASES.fetch_add(1, Ordering::SeqCst);
        }
        TAKE_FRONT => take_front(hwnd),
        _ => {}
    }
    // SAFETY：参数原样转交。
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

/// 系统平常不让后台程序抢前台；接上前台线程的输入队列后允许。
fn take_front(hwnd: HWND) {
    // SAFETY：只读前台窗口；两次 AttachThreadInput 成对。
    unsafe {
        let front = GetWindowThreadProcessId(GetForegroundWindow(), ptr::null_mut());
        let own = GetCurrentThreadId();
        AttachThreadInput(own, front, 1);
        SetForegroundWindow(hwnd);
        AttachThreadInput(own, front, 0);
    }
}

fn window(parent: HWND, style: u32, width: i32, height: i32) -> HWND {
    let class: Vec<u16> = "KinshokoGameTest\0".encode_utf16().collect();
    // SAFETY：类名在调用期间由本函数持有；重复注册同名类只会失败，不影响已有的。
    unsafe {
        let mut definition: WNDCLASSW = std::mem::zeroed();
        definition.lpfnWndProc = Some(window_proc);
        definition.lpszClassName = class.as_ptr();
        RegisterClassW(&definition);
        CreateWindowExW(
            0,
            class.as_ptr(),
            ptr::null(),
            style,
            0,
            0,
            width,
            height,
            parent,
            ptr::null_mut(),
            ptr::null_mut(),
            ptr::null(),
        )
    }
}

/// 子进程：开一个窗口，按父进程的要求到前台来，或报出收到了几次按键。
#[test]
#[ignore = "opened by the_game_gets_the_keys as another program"]
fn a_window_that_reports_its_keys() {
    let (style, width, height) = if std::env::var_os(FULL_SCREEN).is_some() {
        // SAFETY：无指针参数。
        unsafe {
            (
                WS_POPUP,
                GetSystemMetrics(SM_CXSCREEN),
                GetSystemMetrics(SM_CYSCREEN),
            )
        }
    } else {
        (WS_OVERLAPPEDWINDOW, 640, 480)
    };
    let hwnd = window(ptr::null_mut(), style | WS_VISIBLE, width, height) as isize;
    assert_ne!(hwnd, 0);
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if line == "front" {
                // SAFETY：只投递消息。
                unsafe { PostMessageW(hwnd as HWND, TAKE_FRONT, 0, 0) };
            } else {
                let [keys, releases] = [&KEYS, &RELEASES].map(|n| n.swap(0, Ordering::SeqCst));
                println!("\nkeys {keys} {releases}");
            }
        }
        std::process::exit(0);
    });
    // SAFETY：`msg` 由本函数持有。
    unsafe {
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
            DispatchMessageW(&msg);
        }
    }
}

struct Program {
    child: Child,
    output: BufReader<ChildStdout>,
}

impl Program {
    fn open(exe: &Path, full_screen: bool) -> Self {
        let mut command = Command::new(exe);
        command
            .args([CHILD, "--exact", "--ignored", "--nocapture"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        if full_screen {
            command.env(FULL_SCREEN, "1");
        }
        let mut child = command.spawn().unwrap();
        let output = BufReader::new(child.stdout.take().unwrap());
        let mut program = Self { child, output };
        // 等它答一次，说明窗口已经开好。
        program.keys();
        program
    }

    fn say(&mut self, what: &str) {
        writeln!(self.child.stdin.as_mut().unwrap(), "{what}").unwrap();
    }

    /// 上次问过之后收到几次按下。
    fn keys(&mut self) -> u32 {
        self.presses().0
    }

    /// 上次问过之后收到几次按下、几次松开。
    fn presses(&mut self) -> (u32, u32) {
        self.say("keys");
        loop {
            let mut line = String::new();
            assert_ne!(self.output.read_line(&mut line).unwrap(), 0, "窗口没开起来");
            if let Some(count) = line.trim().strip_prefix("keys ") {
                let (keys, releases) = count.split_once(' ').unwrap();
                return (keys.parse().unwrap(), releases.parse().unwrap());
            }
        }
    }

    fn come_to_front(&mut self) {
        self.say("front");
        let pid = self.child.id();
        until("窗口到前台", || {
            crate::desktop::win32::foreground_window().is_some_and(|(_, front)| front == pid)
        });
    }
}

impl Drop for Program {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn until(what: &str, done: impl Fn() -> bool) {
    let started = Instant::now();
    while !done() {
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "等不到：{what}"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn plain_key(accelerator: &str) -> (u32, i32) {
    let key = match accelerator {
        "F1" => VK_F1,
        "F3" => VK_F3,
        "F4" => VK_F4,
        other => panic!("没有给 {other} 准备按键"),
    };
    (0, i32::from(key))
}

fn send(key: u16, flags: u32) {
    let input = INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    // SAFETY：`input` 由本函数持有，大小与 INPUT 一致。
    let sent = unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) };
    assert_eq!(sent, 1);
}

/// 依次按下松开这些键，等它们送到。
fn press(keys: &[u16]) {
    for &key in keys {
        send(key, 0);
        send(key, KEYEVENTF_KEYUP);
    }
    settle();
}

fn settle() {
    std::thread::sleep(Duration::from_millis(300));
}

/// 依次按下松开 F1、F3、F4，返回触发了几次快捷键。
fn press_all() -> u32 {
    HOTKEYS.store(0, Ordering::SeqCst);
    press(&[VK_F1, VK_F3, VK_F4]);
    HOTKEYS.load(Ordering::SeqCst)
}

/// 上次问过之后钉图收到几次按键。
fn pin_keys() -> u32 {
    PIN_KEYS.swap(0, Ordering::SeqCst)
}

/// 光标下放一张钉图（没有画面，窗口和键盘钩子是真的），停在那里。
fn a_pin_under_the_cursor(game: GameInFront) {
    let (ready, is_ready) = mpsc::channel();
    std::thread::spawn(move || {
        let pin = PinId(1);
        let area = ScreenRect {
            x: 200,
            y: 150,
            width: 200,
            height: 200,
        };
        let mut shell = WinShell::new(|| {}).unwrap();
        let _targets = shell.create(pin).unwrap();
        shell.set_keys(
            PinKeys::new([Key::Letter('R'), Key::Letter('H'), Key::Escape]).yielding_to(game),
        );
        shell.set_key_area(pin, 0, Some(area));
        shell.show(pin, area);
        ready.send(()).unwrap();
        loop {
            dispatch_pending();
            for input in shell.pump() {
                if matches!(input, PinInput::Key { .. }) {
                    PIN_KEYS.fetch_add(1, Ordering::SeqCst);
                }
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    });
    is_ready.recv().unwrap();
    // SAFETY：只传值。
    assert_ne!(unsafe { SetCursorPos(300, 250) }, 0);
}

#[test]
#[ignore = "takes the foreground and presses keys; run on an unattended desktop"]
fn the_game_gets_the_keys() {
    let dir = tempfile::tempdir().unwrap();
    let ordinary_exe = std::env::current_exe().unwrap();
    let game_exe = dir.path().join("game.exe");
    std::fs::copy(&ordinary_exe, &game_exe).unwrap();
    let games = TestGames::new();
    games.add("unnamed", None);

    let (changed, changes) = mpsc::channel();
    let (path, settings_dir) = (games.0.clone(), dir.path().to_owned());
    let game_in_front = GameInFront::default();
    a_pin_under_the_cursor(game_in_front.clone());
    std::thread::spawn(move || {
        let settings = AppSettings::open(&settings_dir).unwrap();
        let hotkeys = SystemHotkeys {
            window: window(HWND_MESSAGE, 0, 0, 0),
            key: plain_key,
        };
        let mut shortcuts = GlobalShortcuts::start(hotkeys, &settings);
        let bindings = shortcuts.bindings(&settings);
        assert!(bindings.iter().all(|b| b.problem.is_none()), "{bindings:?}");
        watch(&path, |in_front| {
            game_in_front.set(in_front);
            shortcuts.set_game_in_front(&settings, in_front);
            let _ = changed.send(in_front);
        });
    });
    std::thread::sleep(Duration::from_millis(500));
    let next = |what: &str| {
        let change = changes.recv_timeout(Duration::from_secs(10));
        println!("{what}: game in front = {change:?}");
        change
    };

    for full_screen in [false, true] {
        println!("--- full screen: {full_screen}");
        let mut ordinary = Program::open(&ordinary_exe, full_screen);
        ordinary.come_to_front();
        // 等过一次复查，全屏状态也已经报出来。
        std::thread::sleep(RECHECK + Duration::from_secs(1));
        let state = crate::tagging::user_notification_state();
        let seen = (press_all(), ordinary.keys());
        println!("ordinary program, {state:?}: (shortcuts, window) = {seen:?}");
        assert_eq!(seen, (3, 0));

        // 第一次玩的游戏：到前台之后 Windows 才记下它，没有前台事件，靠复查认出来。
        let mut game = Program::open(&game_exe, full_screen);
        game.come_to_front();
        games.add("game", Some(game_exe.to_str().unwrap()));
        assert_eq!(next("recorded while in front"), Ok(true));
        let seen = (press_all(), game.keys());
        println!("game: (shortcuts, window) = {seen:?}");
        assert_eq!(seen, (0, 3));

        ordinary.come_to_front();
        assert_eq!(next("switched away"), Ok(false));
        let seen = (press_all(), ordinary.keys(), game.keys());
        println!("switched away: (shortcuts, ordinary, game) = {seen:?}");
        assert_eq!(seen, (3, 0, 0));

        // 来回快切：不管中间漏掉几次，停下时与眼前的窗口一致。
        for _ in 0..8 {
            game.come_to_front();
            ordinary.come_to_front();
        }
        game.come_to_front();
        std::thread::sleep(Duration::from_millis(500));
        let seen = (press_all(), ordinary.keys(), game.keys());
        println!("after quick switches: (shortcuts, ordinary, game) = {seen:?}");
        assert_eq!(seen, (0, 0, 3));

        // 光标一直停在钉图上。
        let on_the_pin = [VK_R, VK_H, VK_ESCAPE];
        while changes.try_recv().is_ok() {}
        press(&on_the_pin);
        let seen = (pin_keys(), game.presses());
        println!("on a pin, game: (pin, (downs, ups)) = {seen:?}");
        assert_eq!(seen, (0, (3, 3)));

        // 在游戏里按住 R，切走后还按着：这一次一直不归钉图，重新按才算。
        send(VK_R, 0);
        settle();
        ordinary.come_to_front();
        assert_eq!(next("switched away with R held"), Ok(false));
        send(VK_R, 0);
        send(VK_R, KEYEVENTF_KEYUP);
        settle();
        let seen = (pin_keys(), game.presses(), ordinary.presses());
        println!("R held out of the game: (pin, game, ordinary) = {seen:?}");
        assert_eq!(seen, (0, (1, 0), (1, 1)));
        press(&on_the_pin);
        let seen = (pin_keys(), ordinary.presses());
        println!("on a pin, ordinary program: (pin, (downs, ups)) = {seen:?}");
        assert_eq!(seen, (3, (0, 0)));

        // 在钉图上按住 R，切进游戏后还按着：钉图不再动作，游戏也收不到半次按键。
        send(VK_R, 0);
        settle();
        game.come_to_front();
        assert_eq!(next("switched to the game with R held"), Ok(true));
        assert_eq!(pin_keys(), 1);
        send(VK_R, 0);
        send(VK_R, KEYEVENTF_KEYUP);
        settle();
        let seen = (pin_keys(), game.presses());
        println!("R held into the game: (pin, game) = {seen:?}");
        assert_eq!(seen, (0, (0, 0)));
        press(&on_the_pin);
        let seen = (pin_keys(), game.presses());
        println!("on a pin, game again: (pin, game) = {seen:?}");
        assert_eq!(seen, (0, (3, 3)));

        drop(game);
        drop(ordinary);
        // 程序退出：取监听最后一次的报告。
        let mut last = None;
        while let Ok(change) = changes.recv_timeout(RECHECK + Duration::from_secs(1)) {
            last = Some(change);
        }
        assert_eq!(last, Some(false));
        let shortcuts = press_all();
        println!("game closed: shortcuts = {shortcuts}");
        assert_eq!(shortcuts, 3);
        CURRENT_USER
            .remove_tree(format!(r"{}\game", games.0))
            .unwrap();
    }
}
