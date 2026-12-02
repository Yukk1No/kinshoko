"""探针护栏（guard.py）的单元测试：不启动应用、不注入真实键鼠、不碰真实的锁文件。

python -m unittest discover -s scripts/probe -p "test_*.py"
"""

import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import guard  # noqa: E402

MONITOR = (0, 0, 2560, 1440)
CAPTION_MAXIMIZED = guard.WS_CAPTION | guard.WS_MAXIMIZE
POPUP = 0x80000000  # WS_POPUP：无边框全屏程序的常见样式


def window(rect=MONITOR, style=POPUP, cls="UnityWndClass", pid=4242, monitor=MONITOR):
    return guard.Window(pid, cls, "游戏", rect, monitor, style, "game.exe")


class FullscreenReason(unittest.TestCase):
    def test_borderless_window_covering_the_monitor_is_fullscreen(self):
        reason = guard.fullscreen_reason(window(), 5, set())
        self.assertIn("全屏窗口「游戏」", reason)
        self.assertIn("game.exe", reason)

    def test_window_larger_than_the_monitor_is_fullscreen(self):
        self.assertIsNotNone(guard.fullscreen_reason(window(rect=(-8, -8, 2568, 1448)), 5, set()))

    def test_fullscreen_on_a_second_monitor(self):
        second = (2560, 0, 4480, 1080)
        self.assertIsNotNone(guard.fullscreen_reason(window(rect=second, monitor=second), 5, set()))

    def test_ordinary_window_is_not_fullscreen(self):
        self.assertIsNone(guard.fullscreen_reason(window(rect=(100, 100, 900, 700)), 5, set()))

    def test_maximized_window_above_the_taskbar_is_not_fullscreen(self):
        rect = (-8, -8, 2568, 1400)
        self.assertIsNone(guard.fullscreen_reason(window(rect=rect, style=CAPTION_MAXIMIZED), 5, set()))

    def test_maximized_window_with_auto_hidden_taskbar_is_not_fullscreen(self):
        # 任务栏自动隐藏时工作区等于显示器，带标题栏的最大化窗口外框盖过整个显示器。
        rect = (-8, -8, 2568, 1448)
        self.assertIsNone(guard.fullscreen_reason(window(rect=rect, style=CAPTION_MAXIMIZED), 5, set()))

    def test_desktop_and_taskbar_are_not_fullscreen_programs(self):
        for cls in ("Progman", "WorkerW", "Shell_TrayWnd"):
            with self.subTest(cls=cls):
                self.assertIsNone(guard.fullscreen_reason(window(cls=cls), 5, set()))

    def test_own_fullscreen_window_is_allowed(self):
        # pin_backdrop.py 把自己起的 Edge 切成全屏，框选窗口也铺满屏幕。
        self.assertIsNone(guard.fullscreen_reason(window(pid=7), 3, {7}))

    def test_d3d_fullscreen_or_presentation_mode_is_refused(self):
        normal = window(rect=(100, 100, 900, 700))
        self.assertIn("D3D", guard.fullscreen_reason(normal, 3, set()))
        self.assertIn("演示模式", guard.fullscreen_reason(normal, 4, set()))
        self.assertIn("D3D", guard.fullscreen_reason(None, 3, set()))

    def test_busy_alone_is_not_refused(self):
        # QUNS_BUSY 也包括别的显示器上的全屏视频；前台不是全屏就照常跑。
        self.assertIsNone(guard.fullscreen_reason(window(rect=(100, 100, 900, 700)), 2, set()))

    def test_no_foreground_window(self):
        self.assertIsNone(guard.fullscreen_reason(None, 5, set()))


class InjectionChecksForeground(unittest.TestCase):
    def setUp(self):
        self.sent = []
        for name in ("_keybd", "_mouse", "_cursor"):
            patcher = mock.patch.object(guard, name, lambda *a, name=name: self.sent.append((name, *a)))
            patcher.start()
            self.addCleanup(patcher.stop)
        sleep = mock.patch.object(guard.time, "sleep")
        sleep.start()
        self.addCleanup(sleep.stop)
        guard._PRESSED.clear()
        self.addCleanup(guard._PRESSED.clear)

    def foreground(self, win, quns=5):
        for name, value in (("read_foreground", win), ("read_quns", quns)):
            patcher = mock.patch.object(guard, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_fullscreen_foreground_refuses_before_any_input(self):
        self.foreground(window())
        for inject in (lambda: guard.key(guard.VK_CAPTURE), lambda: guard.move(10, 10),
                       lambda: guard.mouse(0x0002), lambda: guard.mouse(0x0800, 120)):
            with self.subTest(inject=inject), self.assertRaises(guard.Refused) as refused:
                inject()
            self.assertIn("不注入键鼠", str(refused.exception))
        self.assertEqual(self.sent, [])

    def test_releases_still_go_through(self):
        # 按下之后前台才变成全屏时也要松开，免得留下按住的键或鼠标键。
        self.foreground(window())
        guard.key_up(guard.VK_CAPTURE)
        guard.mouse(0x0004)
        self.assertEqual([s[0] for s in self.sent], ["_keybd", "_mouse"])

    def test_refusal_mid_drag_releases_the_button_first(self):
        self.foreground(window(rect=(100, 100, 900, 700)))
        guard.mouse(0x0002)  # LEFTDOWN
        guard.key_down(guard.VK_CAPTURE)
        self.sent.clear()
        self.foreground(window())
        with self.assertRaises(guard.Refused):
            guard.move(50, 50)
        self.assertCountEqual(self.sent, [("_mouse", 0x0004, 0), ("_keybd", guard.VK_CAPTURE, guard.KEYUP)])
        self.assertEqual(guard._PRESSED, {})

    def test_released_buttons_are_not_released_again(self):
        self.foreground(window(rect=(100, 100, 900, 700)))
        guard.mouse(0x0002)
        guard.mouse(0x0004)
        guard.key(guard.VK_CAPTURE)
        self.sent.clear()
        guard.release_all()
        self.assertEqual(self.sent, [])

    def test_ordinary_foreground_lets_input_through(self):
        self.foreground(window(rect=(100, 100, 900, 700)))
        guard.key(guard.VK_PIN_CLIPBOARD)
        guard.move(10, 20)
        self.assertEqual(self.sent, [("_keybd", 0x7D, 0), ("_keybd", 0x7D, guard.KEYUP), ("_cursor", 10, 20)])


class ReadersSmoke(unittest.TestCase):
    """真实的 Win32 读取只读不写：CI 上也能跑，确认签名与返回值的形状。"""

    def test_readers_return_the_expected_shapes(self):
        window = guard.read_foreground()
        self.assertTrue(window is None or isinstance(window, guard.Window))
        self.assertIsInstance(guard.read_quns(), int)
        self.assertIsInstance(guard.siw_windows(), list)
        if window is not None:
            guard.fullscreen_reason(window, guard.read_quns(), set())


class InputLockTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "input.lock"

    def hold_in_child(self):
        code = (f"import sys; sys.path.insert(0, {str(Path(guard.__file__).parent)!r}); import guard; "
                f"guard.InputLock({str(self.path)!r}).acquire('holder.py'); print('ready', flush=True); "
                "sys.stdin.read()")
        child = subprocess.Popen([sys.executable, "-c", code], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 text=True)
        self.addCleanup(lambda: (child.kill(), child.wait(), child.stdin.close(), child.stdout.close()))
        self.assertEqual(child.stdout.readline().strip(), "ready")
        return child

    def test_second_probe_is_refused_with_the_holder_named(self):
        child = self.hold_in_child()
        with self.assertRaises(guard.Refused) as refused:
            guard.InputLock(self.path).acquire("second.py")
        message = str(refused.exception)
        self.assertIn("输入锁被占用", message)
        self.assertIn("holder.py", message)
        self.assertIn(str(child.pid), message)

    def test_killed_holder_leaves_no_dead_lock(self):
        child = self.hold_in_child()
        child.kill()
        child.wait()
        # 系统在进程结束后放锁；给它一点时间，不必等探针自己收尾。
        deadline = time.time() + 5
        while True:
            try:
                lock = guard.InputLock(self.path).acquire("after-crash.py")
                break
            except guard.Refused:
                if time.time() > deadline:
                    raise
                time.sleep(0.1)
        with lock:
            self.assertEqual(json.loads(self.path.read_text(encoding="utf-8"))["probe"], "after-crash.py")

    def test_release_lets_the_next_probe_in(self):
        with guard.InputLock(self.path).acquire("first.py"):
            with self.assertRaises(guard.Refused):
                guard.InputLock(self.path).acquire("second.py")
        with guard.InputLock(self.path).acquire("second.py"):
            pass

    def test_begin_holds_the_lock_then_checks_the_foreground(self):
        with mock.patch.object(guard, "read_foreground", return_value=window()), \
                mock.patch.object(guard, "read_quns", return_value=5), \
                mock.patch.object(guard, "_LOCKS", []) as held:
            with self.assertRaises(guard.Refused) as refused:
                guard.begin("capture_pin.py", guard.InputLock(self.path))
            self.assertIn("全屏", str(refused.exception))
            held[0].release()

    def test_all_probes_share_one_lock_file(self):
        self.assertEqual(guard.InputLock().path, guard.LOCK_PATH)
        for probe in ("capture_pin.py", "edge_restore.py", "pin_backdrop.py", "pin_device_loss.py"):
            with self.subTest(probe=probe):
                source = (Path(guard.__file__).parent / probe).read_text(encoding="utf-8")
                self.assertIn(f'guard.begin("{probe}")', source)
                self.assertNotIn("InputLock(", source)


class IsolatedLaunch(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.root = Path(self.dir.name)

    def test_shortcuts_avoid_the_installed_apps_keys(self):
        self.assertEqual(set(guard.SHORTCUTS), {"capture", "pinClipboard", "hideAllPins"})
        self.assertTrue({"F1", "F3", "F4"}.isdisjoint(guard.SHORTCUTS.values()))
        vk_f1 = 0x70
        for name, vk in (("capture", guard.VK_CAPTURE), ("pinClipboard", guard.VK_PIN_CLIPBOARD),
                         ("hideAllPins", guard.VK_HIDE_ALL_PINS)):
            with self.subTest(name=name):
                self.assertEqual(guard.SHORTCUTS[name], f"F{vk - vk_f1 + 1}")

    def test_settings_carry_the_shortcuts_and_extra_fields(self):
        guard.write_settings(self.root, runLog=True)
        settings = json.loads((self.root / "settings.json").read_text(encoding="utf-8"))
        self.assertEqual(settings, {"shortcuts": guard.SHORTCUTS, "runLog": True})

    def test_probe_data_is_a_fresh_temp_dir_with_settings(self):
        data = guard.probe_data()
        self.addCleanup(lambda: (data / "settings.json").unlink() or data.rmdir())
        self.assertTrue(data.name.startswith("kinshoko-probe-"))
        self.assertEqual(json.loads((data / "settings.json").read_text(encoding="utf-8"))["shortcuts"],
                         guard.SHORTCUTS)

    def test_env_isolates_data_and_skips_autostart(self):
        env = guard.app_env(self.root, KINSHOKO_PIN_LOSE_DEVICE_MS=4000)
        self.assertEqual(env["KINSHOKO_DATA_DIR"], str(self.root))
        self.assertEqual(env["KINSHOKO_SKIP_AUTOSTART"], "1")
        self.assertEqual(env["KINSHOKO_PIN_LOSE_DEVICE_MS"], "4000")

    def test_launch_stays_in_the_tray(self):
        self.assertEqual(guard.launch_args(Path("k.exe")), ["k.exe", "--autostart"])
        self.assertEqual(guard.instance_title(), "dev.kinshoko.pintest-siw")

    def test_default_identifier_build_is_refused(self):
        exe = self.root / "kinshoko.exe"
        exe.write_bytes(b"MZ...dev.kinshoko...")
        with self.assertRaises(guard.Refused) as refused:
            guard.check_test_build(exe)
        self.assertIn("抢单实例", str(refused.exception))
        exe.write_bytes(b"MZ...dev.kinshoko.pintest...")
        guard.check_test_build(exe)

    def test_started_rejects_an_app_with_another_identifier(self):
        app = mock.Mock(pid=5)
        app.poll.return_value = None
        with mock.patch.object(guard, "siw_windows", return_value=[(5, "dev.kinshoko-siw")]):
            with self.assertRaises(guard.Refused) as refused:
                guard.started(app)
        self.assertIn("dev.kinshoko-siw", str(refused.exception))
        app.kill.assert_called_once()
        with mock.patch.object(guard, "siw_windows", return_value=[(9, "dev.kinshoko-siw"), (5, guard.instance_title())]):
            self.assertTrue(guard.started(app))
        with mock.patch.object(guard, "siw_windows", return_value=[(9, "dev.kinshoko-siw")]):
            self.assertFalse(guard.started(app))

    def test_launch_refuses_a_leftover_test_instance(self):
        exe = self.root / "kinshoko.exe"
        exe.write_bytes(b"dev.kinshoko.pintest")
        with mock.patch.object(guard, "instance_windows", return_value=[99]), \
                mock.patch.object(guard.subprocess, "Popen") as popen:
            with self.assertRaises(guard.Refused) as refused:
                guard.launch(exe, self.root)
        self.assertIn("进程 99", str(refused.exception))
        popen.assert_not_called()

    def test_app_that_exits_at_once_is_reported(self):
        app = mock.Mock(returncode=0)
        app.poll.return_value = 0
        with self.assertRaises(guard.Refused):
            guard.started(app)


if __name__ == "__main__":
    unittest.main()
