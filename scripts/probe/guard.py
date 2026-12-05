"""scripts/probe 四个探针共用的护栏（#209）：输入锁、前台全屏检查与隔离启动。

- 输入锁：同一时间只让一个探针动键鼠。用操作系统的文件锁（`msvcrt.locking`），进程退出、被结束或
  崩溃时系统自动放锁，不会留下死锁；锁文件开头记着占用者，被占用时立即退出并说明是谁。
- 前台全屏检查：启动时和每次注入键鼠前看一眼前台窗口。前台是别的程序的全屏窗口（游戏、全屏视频、
  演示）时立即退出，不等它退出全屏，也不把键鼠送过去。探针自己起的进程（应用、测试图窗口、测试用
  Edge）不算“别的程序”：它们全屏正是探针要测的。
- 隔离启动：应用要用测试实例的 identifier（`PROBE_IDENTIFIER`）构建，单实例锁与已装的 Kinshoko 不同；
  数据放在临时目录（`KINSHOKO_DATA_DIR`，WebView2 配置也在里面），`settings.json` 把三个全局快捷键
  换成 F13～F15，不和已装的 Kinshoko 抢 F1／F3／F4。探针按的也是这三个键。

只用标准库，不碰 DPI 设置：单元测试（`test_guard.py`）直接导入这个文件。
"""

import ctypes
import json
import os
import subprocess
import tempfile
import time
from ctypes import wintypes
from dataclasses import dataclass
from pathlib import Path

# 测试实例的 identifier：`npx tauri build --no-bundle --config '{"identifier":"dev.kinshoko.pintest"}'`。
PROBE_IDENTIFIER = "dev.kinshoko.pintest"
# 测试实例的全局快捷键（settings.json 的 `shortcuts`）与探针按的虚拟键码。
# F13～F15 键盘上一般没有，单键不用修饰键：探针中途退出也不会留下按住的 Ctrl／Alt。
SHORTCUTS = {"capture": "F13", "pinClipboard": "F14", "hideAllPins": "F15"}
VK_CAPTURE, VK_PIN_CLIPBOARD, VK_HIDE_ALL_PINS = 0x7C, 0x7D, 0x7E

LOCK_PATH = Path(tempfile.gettempdir()) / "kinshoko-probe-input.lock"
# 锁住文件末尾之外的一个字节：开头的占用者说明仍然读得到（Windows 的字节锁是强制锁）。
LOCK_OFFSET = 1 << 20

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
shell32 = ctypes.windll.shell32

# 桌面与任务栏铺满显示器，但不是全屏程序。
SHELL_CLASSES = {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"}
WS_CAPTION, WS_MAXIMIZE = 0x00C00000, 0x01000000
# SHQueryUserNotificationState：独占全屏的 D3D 程序、演示模式。
QUNS_FULLSCREEN = {3: "有独占全屏的 D3D 程序（多半是游戏）", 4: "开着演示模式"}


class Refused(SystemExit):
    """护栏拒绝继续：以非零退出码结束探针，消息打印到标准错误。"""


# ── 输入锁 ────────────────────────────────────────────────────────────────


class InputLock:
    """探针共用的输入锁。`acquire` 拿不到时立即抛 `Refused`，不等待。"""

    def __init__(self, path=LOCK_PATH):
        self.path = Path(path)
        self.fd = None

    def acquire(self, probe):
        import msvcrt

        fd = os.open(self.path, os.O_RDWR | os.O_CREAT | os.O_BINARY)
        os.lseek(fd, LOCK_OFFSET, os.SEEK_SET)
        try:
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        except OSError:
            os.close(fd)
            raise Refused(f"输入锁被占用：{self.holder()}。等它跑完再试（锁文件 {self.path}）。") from None
        os.lseek(fd, 0, os.SEEK_SET)
        os.ftruncate(fd, 0)
        info = {"probe": probe, "pid": os.getpid(), "since": time.strftime("%Y-%m-%d %H:%M:%S")}
        os.write(fd, json.dumps(info, ensure_ascii=False).encode("utf-8"))
        self.fd = fd
        return self

    def release(self):
        import msvcrt

        if self.fd is None:
            return
        os.lseek(self.fd, LOCK_OFFSET, os.SEEK_SET)
        msvcrt.locking(self.fd, msvcrt.LK_UNLCK, 1)
        os.close(self.fd)
        self.fd = None

    def holder(self):
        """锁文件里记的占用者；读不到时只说有别的探针。"""
        try:
            info = json.loads(self.path.read_bytes().decode("utf-8"))
            return f"{info['probe']}（进程 {info['pid']}，{info['since']} 开始）正在动键鼠"
        except (OSError, ValueError, KeyError):
            return "另一个探针正在动键鼠"

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.release()


# ── 前台全屏检查 ──────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Window:
    """前台窗口：所属进程、类名、标题、外框与所在显示器（左、上、右、下，同一坐标系）、窗口样式。"""

    pid: int
    cls: str
    title: str
    rect: tuple
    monitor: tuple
    style: int
    process: str = ""


def fullscreen_reason(window, quns, own_pids):
    """前台是别的程序的全屏窗口时返回原因，否则 None。`window` 为 None 表示没有前台窗口。

    铺满整个显示器（含任务栏那一条）才算全屏。带标题栏的最大化窗口不算：任务栏自动隐藏时它的外框
    也会盖过显示器。桌面、任务栏与探针自己的进程不算。"""
    if window is not None and window.pid in own_pids:
        return None
    if quns in QUNS_FULLSCREEN:
        return f"Windows 报告{QUNS_FULLSCREEN[quns]}"
    if window is None or window.cls in SHELL_CLASSES:
        return None
    (l, t, r, b), (ml, mt, mr, mb) = window.rect, window.monitor
    if not (l <= ml and t <= mt and r >= mr and b >= mb):
        return None
    if window.style & WS_MAXIMIZE and window.style & WS_CAPTION == WS_CAPTION:
        return None
    who = "，".join(x for x in (window.cls, window.process, f"进程 {window.pid}") if x)
    return f"前台是全屏窗口「{window.title}」（{who}）"


class _MonitorInfo(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT),
                ("dwFlags", wintypes.DWORD)]


for _f, _res, _args in [
    (user32.GetForegroundWindow, wintypes.HWND, []),
    (user32.MonitorFromWindow, wintypes.HANDLE, [wintypes.HWND, wintypes.DWORD]),
    (user32.GetMonitorInfoW, wintypes.BOOL, [wintypes.HANDLE, ctypes.POINTER(_MonitorInfo)]),
    (user32.GetWindowLongW, ctypes.c_long, [wintypes.HWND, ctypes.c_int]),
    (kernel32.OpenProcess, wintypes.HANDLE, [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]),
    (kernel32.QueryFullProcessImageNameW, wintypes.BOOL,
     [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]),
    (kernel32.CloseHandle, wintypes.BOOL, [wintypes.HANDLE]),
]:
    _f.restype, _f.argtypes = _res, _args


def _rect(r):
    return (r.left, r.top, r.right, r.bottom)


def _process_name(pid):
    handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ""
    try:
        size = wintypes.DWORD(1024)
        buf = ctypes.create_unicode_buffer(size.value)
        ok = kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size))
        return Path(buf.value).name if ok else ""
    finally:
        kernel32.CloseHandle(handle)


def window_pid(hwnd):
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def read_foreground():
    """前台窗口；没有前台窗口（锁屏、切换中）时为 None。"""
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return None
    pid = window_pid(hwnd)
    if pid in OWN_PIDS:  # 自己的窗口不必再查外框（每次注入键鼠前都要走这里）
        return Window(pid, "", "", (0, 0, 0, 0), (0, 0, 0, 0), 0)
    cls, title = ctypes.create_unicode_buffer(256), ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, cls, 256)
    user32.GetWindowTextW(hwnd, title, 256)
    r = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    info = _MonitorInfo(cbSize=ctypes.sizeof(_MonitorInfo))
    user32.GetMonitorInfoW(user32.MonitorFromWindow(hwnd, 2), ctypes.byref(info))  # MONITOR_DEFAULTTONEAREST
    style = user32.GetWindowLongW(hwnd, -16) & 0xFFFFFFFF  # GWL_STYLE
    return Window(pid, cls.value, title.value, _rect(r), _rect(info.rcMonitor), style, _process_name(pid))


def read_quns():
    state = ctypes.c_int()
    shell32.SHQueryUserNotificationState(ctypes.byref(state))
    return state.value


# 探针自己起的进程：它们的窗口在前台或全屏都不拦。
OWN_PIDS = {os.getpid()}


def own(pid):
    """把探针自己起的进程（应用、测试用 Edge）记为自己人。"""
    OWN_PIDS.add(pid)


def check_foreground():
    """前台是别的程序的全屏窗口时立即抛 `Refused`。"""
    window = read_foreground()
    quns = 0 if window is not None and window.pid in OWN_PIDS else read_quns()
    reason = fullscreen_reason(window, quns, OWN_PIDS)
    if reason:
        release_all()
        raise Refused(f"不注入键鼠：{reason}。先让它退出全屏或切到别的窗口再跑。")


# ── 注入键鼠：每次先查前台 ────────────────────────────────────────────────

KEYUP = 0x0002
# mouse_event 的按下标志与对应的松开标志。
BUTTON_UP = {0x0002: 0x0004, 0x0008: 0x0010, 0x0020: 0x0040}
# 按下还没松开的键与鼠标键：拒绝时先松开，免得别的程序收到一直按着的键（例如拖到一半）。
_PRESSED = {}


def _keybd(vk, flags):
    user32.keybd_event(vk, 0, flags, 0)


def _mouse(flags, data):
    user32.mouse_event(flags, 0, 0, data, 0)


def _cursor(x, y):
    user32.SetCursorPos(int(x), int(y))


def key_down(vk):
    check_foreground()
    _keybd(vk, 0)
    _PRESSED[("key", vk)] = lambda: _keybd(vk, KEYUP)


def key_up(vk):
    _PRESSED.pop(("key", vk), None)
    _keybd(vk, KEYUP)  # 松开不拦：拦了会留下按住的键


def key(vk):
    key_down(vk)
    time.sleep(0.03)
    key_up(vk)


def mouse(flags, data=0):
    """mouse_event 的按钮与滚轮；松开按钮不拦，理由同 `key_up`。"""
    ups = [up for up in BUTTON_UP.values() if flags & up]
    if not ups:
        check_foreground()
    _mouse(flags, data)
    for up in ups:
        _PRESSED.pop(("mouse", up), None)
    for down, up in BUTTON_UP.items():
        if flags & down and not flags & up:
            _PRESSED[("mouse", up)] = lambda up=up: _mouse(up, 0)


def release_all():
    """松开探针按下还没松开的键与鼠标键。"""
    while _PRESSED:
        _PRESSED.popitem()[1]()


def move(x, y):
    check_foreground()
    _cursor(x, y)
    time.sleep(0.02)


# ── 隔离启动 ──────────────────────────────────────────────────────────────


def begin(probe, lock=None):
    """探针开头调用：拿输入锁（进程结束前一直持有），再查一次前台。"""
    held = (lock or InputLock()).acquire(probe)
    _LOCKS.append(held)
    check_foreground()
    return held


_LOCKS = []


def probe_data(**settings):
    """临时数据目录，`settings.json` 写好测试实例的快捷键与 `settings` 里的其他设置。"""
    data = Path(tempfile.mkdtemp(prefix="kinshoko-probe-"))
    write_settings(data, **settings)
    return data


def write_settings(data, **settings):
    path = Path(data) / "settings.json"
    path.write_text(json.dumps({"shortcuts": SHORTCUTS, **settings}, ensure_ascii=False), encoding="utf-8")
    return path


def app_env(data, **extra):
    """测试实例的环境变量：临时数据目录、不登记开机自启，加上 `extra`。"""
    return dict(os.environ, KINSHOKO_DATA_DIR=str(data), KINSHOKO_SKIP_AUTOSTART="1",
                **{k: str(v) for k, v in extra.items()})


def instance_title():
    """单实例插件的隐藏窗口标题（`<identifier>-siw`）。"""
    return f"{PROBE_IDENTIFIER}-siw"


def check_test_build(exe):
    """exe 是用测试实例 identifier 构建的：配置随代码编进 exe，identifier 以原文出现在里面。"""
    exe = Path(exe)
    if not exe.is_file():
        raise Refused(f"找不到 {exe}")
    if PROBE_IDENTIFIER.encode() not in exe.read_bytes():
        raise Refused(
            f"{exe} 不是测试实例构建：用默认 identifier 启动会和本机装着的 Kinshoko 抢单实例。先跑 "
            f"npx tauri build --no-bundle --config '{{\"identifier\":\"{PROBE_IDENTIFIER}\"}}'"
        )


def siw_windows():
    """各个 Kinshoko 进程的单实例窗口：(所属进程, 标题)。"""
    found = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, _):
        text = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, text, 256)
        if text.value.startswith("dev.kinshoko") and text.value.endswith("-siw"):
            found.append((window_pid(hwnd), text.value))
        return True

    user32.EnumWindows(visit, 0)
    return found


def instance_windows():
    """测试实例的单实例窗口所属的进程。"""
    return [owner for owner, title in siw_windows() if title == instance_title()]


def launch_args(exe):
    return [str(exe), "--autostart"]


def launch(exe, data, **extra_env):
    """启动测试实例（托盘常驻，不开主窗口）。返回 Popen；调用方再等 `started(app)`。"""
    check_test_build(exe)
    left = instance_windows()
    if left:
        raise Refused(f"已有测试实例在运行（进程 {', '.join(map(str, left))}），多半是上次探针没收尾，先结束它。")
    check_foreground()
    app = subprocess.Popen(launch_args(exe), env=app_env(data, **extra_env))
    own(app.pid)
    return app


def started(app):
    """测试实例的单实例窗口出现了，说明应用已启动。进程已经退出、或单实例窗口不是测试实例的时立即报错。"""
    if app.poll() is not None:
        raise Refused(f"应用启动后立即退出了（退出码 {app.returncode}）")
    titles = [title for owner, title in siw_windows() if owner == app.pid]
    if titles and instance_title() not in titles:
        app.kill()
        raise Refused(f"启动的应用单实例窗口是 {titles[0]}，不是测试实例的 {instance_title()}")
    return bool(titles)

# ci path validation: probe guard
