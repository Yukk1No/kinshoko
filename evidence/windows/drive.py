"""在真的 Windows 上把教程从头走到尾：系统级鼠标键盘，gdigrab 录屏。

用法：python drive.py <kinshoko.exe> <图片目录> <画的目录> <输出目录>
网页内容只通过 WebView2 的调试端口读位置和文字，不从那里点；所有操作都由 SendInput 发给系统。
"""
import ctypes, ctypes.wintypes as w, json, os, subprocess, sys, time, traceback, urllib.request, winreg
from pathlib import Path
import websocket, imageio_ffmpeg, uiautomation as auto
from PIL import Image, ImageGrab

EXE, PICS, ART, OUT = (Path(one).resolve() for one in sys.argv[1:5])
OUT.mkdir(parents=True, exist_ok=True)
u = ctypes.windll.user32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
facts, started = [], time.time()
def note(text):
    line = f"{time.time() - started:6.1f}s {text}"; facts.append(line); print(line, flush=True)
    (OUT / "log.txt").write_text("\n".join(facts), encoding="utf-8")

# ---- 鼠标和键盘 ----
class MI(ctypes.Structure): _fields_ = [("dx", w.LONG), ("dy", w.LONG), ("data", w.DWORD), ("flags", w.DWORD), ("time", w.DWORD), ("extra", ctypes.c_size_t)]
class KI(ctypes.Structure): _fields_ = [("vk", w.WORD), ("scan", w.WORD), ("flags", w.DWORD), ("time", w.DWORD), ("extra", ctypes.c_size_t)]
class IU(ctypes.Union): _fields_ = [("mi", MI), ("ki", KI)]
class INPUT(ctypes.Structure): _fields_ = [("type", w.DWORD), ("u", IU)]
def mouse(flags, data=0):
    e = INPUT(0, IU(mi=MI(0, 0, data & 0xFFFFFFFF, flags, 0, 0))); u.SendInput(1, ctypes.byref(e), ctypes.sizeof(e))
def key(vk, up=False):
    e = INPUT(1, IU(ki=KI(vk, u.MapVirtualKeyW(vk, 0), 2 if up else 0, 0, 0))); u.SendInput(1, ctypes.byref(e), ctypes.sizeof(e))
def press(*vks):
    for one in vks: key(one); time.sleep(0.03)
    for one in reversed(vks): key(one, True); time.sleep(0.03)
def cursor():
    p = w.POINT(); u.GetCursorPos(ctypes.byref(p)); return p.x, p.y
def glide(x, y, ms=550):
    sx, sy = cursor(); t0 = time.time(); p = 0
    while p < 1:
        p = min(1, (time.time() - t0) * 1000 / ms); e = 4 * p ** 3 if p < .5 else 1 - (-2 * p + 2) ** 3 / 2
        W, H = u.GetSystemMetrics(0), u.GetSystemMetrics(1); X, Y = sx + (x - sx) * e, sy + (y - sy) * e
        ev = INPUT(0, IU(mi=MI(int(X * 65535 / (W - 1)) + 1, int(Y * 65535 / (H - 1)) + 1, 0, 0x8001, 0, 0))); u.SendInput(1, ctypes.byref(ev), ctypes.sizeof(ev)); time.sleep(.008)
def click(x, y): glide(x, y); time.sleep(.15); mouse(2); time.sleep(.06); mouse(4)
def drag(a, b, ms=900): glide(*a); time.sleep(.15); mouse(2); time.sleep(.1); glide(*b, ms); time.sleep(.1); mouse(4)
def paste(text):
    subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value $env:CLIP"], env={**os.environ, "CLIP": text}, check=True); press(0x11, 0x56)

# ---- 窗口 ----
def windows():
    found = []
    def each(h, _):
        pid = w.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(pid))
        if pid.value in pids() and u.IsWindowVisible(h) and not u.IsIconic(h):
            c, o = w.RECT(), w.POINT(0, 0); u.GetClientRect(h, ctypes.byref(c)); u.ClientToScreen(h, ctypes.byref(o))
            t = ctypes.create_unicode_buffer(200); u.GetWindowTextW(h, t, 200)
            k = ctypes.create_unicode_buffer(200); u.GetClassNameW(h, k, 200)
            cloak = w.DWORD(); ctypes.windll.dwmapi.DwmGetWindowAttribute(h, 14, ctypes.byref(cloak), 4)
            if c.right > 8 and c.bottom > 8 and not cloak.value:
                found.append(dict(h=h, x=o.x, y=o.y, w=c.right, hgt=c.bottom, title=t.value, cls=k.value, top=bool(u.GetWindowLongW(h, -20) & 8)))
        return True
    u.EnumWindows(ctypes.WINFUNCTYPE(ctypes.c_bool, w.HWND, w.LPARAM)(each), 0); return found
def pids(): return {proc.pid}
def front():
    h = u.GetForegroundWindow(); t = ctypes.create_unicode_buffer(200); u.GetWindowTextW(h, t, 200); return h, t.value
def describe(): return "; ".join(f"[{o['title']}|{o['cls']}|{o['x']},{o['y']} {o['w']}x{o['hgt']}{' 置顶' if o['top'] else ''}]" for o in windows())

# ---- 读网页 ----
def pages():
    try: return [p for p in json.load(urllib.request.urlopen("http://127.0.0.1:9222/json", timeout=3)) if p["type"] == "page"]
    except OSError: return []
def ev(name, js):
    for p in pages():
        path = p["url"].split("?")[0].split("#")[0].rstrip("/")
        is_main = not path.endswith(".html") or path.endswith("index.html")
        if (name == "main" and is_main) or (name != "main" and path.endswith(f"{name}.html")):
            try:
                s = websocket.create_connection(p["webSocketDebuggerUrl"], timeout=5, suppress_origin=True)
                s.send(json.dumps(dict(id=1, method="Runtime.evaluate", params=dict(expression=js, returnByValue=True))))
                while True:
                    r = json.loads(s.recv())
                    if r.get("id") == 1: break
                s.close(); return r["result"]["result"].get("value")
            except Exception as e: note(f"读 {name} 失败：{e}")
    return None
def until(what, fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        r = fn()
        if r: return r
        time.sleep(.2)
    raise TimeoutError(f"等不到：{what}；教程条：{strip()!r}；窗口：{describe()}")
def strip(): return ev("guide", "document.querySelector('.guide-strip')?.innerText.replace(/\\s+/g,' ') ?? null")
def says(text, seconds=25):
    got = until(f"教程条说“{text}”", lambda: (s := strip()) and text in s and s, seconds); note(f"教程条：{got}"); return got
def spot(name, sel, seconds=15):
    js = "(()=>{const e=[...document.querySelectorAll(%s)].find(e=>{const r=e.getBoundingClientRect();return r.width>2&&r.height>2%s});if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,innerWidth,innerHeight,devicePixelRatio]})()"
    css, _, text = sel.partition("::")
    found = until(f"{name} 里的 {sel}", lambda: ev(name, js % (json.dumps(css), f"&&e.textContent.includes({json.dumps(text)})" if text else "")), seconds)
    x, y, iw, ih, dpr = found
    hit = until(f"{name} 的窗口 {iw*dpr:.0f}x{ih*dpr:.0f}", lambda: next((o for o in windows() if abs(o["w"] - iw * dpr) < 4 and abs(o["hgt"] - ih * dpr) < 4), None), 8)
    return hit["x"] + x * dpr, hit["y"] + y * dpr
def tap(name, sel): click(*spot(name, sel)); note(f"点 {name} {sel}")
def button(text): tap("guide", f"button::{text}")
n = 0
def shot(name):
    global n
    time.sleep(.9); n += 1; ImageGrab.grab().save(OUT / f"{n:02d}-{name}.png"); note(f"截图 {n:02d}-{name}；前台 {front()[1]!r}；{describe()}")

# ---- 开始 ----
subprocess.run(["powershell", "-NoProfile", "-Command", "(New-Object -ComObject Shell.Application).MinimizeAll()"])
art = subprocess.Popen([sys.executable, str(Path(__file__).with_name("canvas.py")), str(ART)]); time.sleep(2)
env = {**os.environ, "KINSHOKO_INTERFACE_LANG": os.environ.get("LANG_UI", "zh-CN"), "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": "--remote-debugging-port=9222"}
def autostart():
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run") as k:
        try: return winreg.QueryValueEx(k, "Kinshoko")[0]
        except OSError: return None
note(f"屏幕 {u.GetSystemMetrics(0)}x{u.GetSystemMetrics(1)}，缩放 {u.GetDpiForSystem() / 96:.0%}")
rec = subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-v", "error", "-f", "gdigrab", "-framerate", "24", "-draw_mouse", "1", "-i", "desktop", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", str(OUT / "raw.mkv")], stdin=subprocess.PIPE)
def stop_recording():
    if rec.poll() is not None: return
    try: rec.stdin.write(b"q"); rec.stdin.flush(); rec.wait(20)
    except Exception as e: note(f"录屏收尾：{e}"); rec.kill()
proc = subprocess.Popen([str(EXE)], env=env)
code = 0
def overflow():
    for name in ("Show Hidden Icons", "显示隐藏的图标"):
        b = auto.ButtonControl(searchDepth=8, SubName=name)
        if b.Exists(2, .3): return b
    return auto.ButtonControl(searchDepth=8, RegexName="(?i).*hidden icons.*|.*隐藏.*图标.*")
def centre(c): r = c.BoundingRectangle; return (r.left + r.right) // 2, (r.top + r.bottom) // 2
def tray():
    """和画师一样：先在任务栏右边找，没有就点 ^。"""
    def seek():
        for root in auto.GetRootControl().GetChildren():
            if root.ClassName not in ("Shell_TrayWnd", "TopLevelWindowForOverflowXamlIsland", "NotifyIconOverflowWindow"): continue
            for c, _ in auto.WalkControl(root, maxDepth=12):
                # 任务栏中间的程序按钮也叫 Kinshoko，只认通知区的图标。
                if "Kinshoko" in (c.Name or "") and (root.ClassName != "Shell_TrayWnd" or "NotifyItem" in c.AutomationId): return c
    c = seek()
    if not c: click(*centre(overflow())); note("点任务栏的 ^"); time.sleep(1.2); shot("tray"); c = until("右下角的 Kinshoko 图标", seek, 8)
    note(f"右下角图标：{c.Name!r} {c.ClassName}"); click(*centre(c))
try:
    spot("main", ".guide-open button::开始教程", 60); time.sleep(2); shot("first-open")
    tap("main", ".guide-open button::开始教程"); says("先放几张图"); shot("import")
    h, _ = front(); g = next(o for o in windows() if o["hgt"] < 140 and o["w"] > 500); click(g["x"] + 300, g["y"] + g["hgt"] - 8); time.sleep(.4)
    note(f"点教程条空白处：前台窗口{'没变' if front()[0] == h else '变了 → ' + front()[1]}")
    tap("main", ".k-btn::导入图片"); time.sleep(2.5); shot("file-picker")
    paste(str(PICS)); press(0x0D); time.sleep(1.5); paste(" ".join(f'"{p.name}"' for p in sorted(PICS.iterdir()))); time.sleep(.4); press(0x0D)
    says("开始导入"); shot("import-confirm"); tap("main", "button::开始导入")
    says("点调色盘", 60); shot("find"); tap("main", ".color-btn"); says("试试"); shot("colour"); tap("main", ".preset:not([data-none])")
    says("选一张"); shot("pick"); tap("main", ".wall .card"); says("按 P"); shot("press-p")
    before = {o["h"] for o in windows()}; press(0x50); says("拖到画旁边")
    pin = until("钉图窗口", lambda: next((o for o in windows() if o["h"] not in before and o["w"] > 60), None), 10); note(f"钉图窗口 {pin}"); shot("pinned")
    def now(): return next((o for o in windows() if o["h"] == pin["h"]), pin)
    glide(pin["x"] + pin["w"] // 2, pin["y"] + pin["hgt"] // 2)
    for _ in range(14):
        if now()["w"] < 420: break
        mouse(0x0800, -120); time.sleep(.12)
    o = now(); drag((o["x"] + o["w"] // 2, o["y"] + o["hgt"] // 2), (1560, 760)); says("框一块屏幕"); shot("capture")
    press(0x70); time.sleep(1.2); shot("capture-open"); drag((460, 330), (800, 540)); time.sleep(.9); shot("capture-bar")
    tap("capture", "button[aria-label*='钉']"); says("关闭后留在右下角"); shot("choices"); note(f"拨开关之前，开机启动：{autostart()}")
    button("选好了"); says("点右上角的"); shot("close"); note(f"选好之后（没拨开机启动）：{autostart()}")
    tap("main", ".k-win-btn.is-close"); says("再把图库打开"); shot("closed"); note(f"关窗后进程还在：{proc.poll() is None}")
    tray(); says("五步都会了"); shot("done"); button("完成"); time.sleep(1.5); shot("finished"); note("走完")
    # 走完以后：设置里重开一步、最小化图库、退出再启动。录屏到这里为止，下面只截图。
    stop_recording()
    tap("main", ".rail-foot .rail-btn:last-child"); time.sleep(1); shot("settings")
    ev("main", "[...document.querySelectorAll('.k-set-row')].find(r=>r.textContent.includes('新手教程')).querySelector('button').dataset.probe='guide'")
    tap("main", "[data-probe=guide]")
    time.sleep(1); shot("settings-guide")
    tap("main", "button[aria-label='练一次：钉图']"); says("选一张"); tap("main", ".k-win-btn"); says("先把图库打开"); shot("minimized")
    for c, _ in auto.WalkControl(auto.PaneControl(ClassName="Shell_TrayWnd"), maxDepth=12):
        if "Kinshoko" in (c.Name or "") and "NotifyItem" not in c.AutomationId: note(f"任务栏按钮：{c.Name!r}"); click(*centre(c)); break
    says("选一张"); shot("restored")
except Exception:
    code = 1; note(traceback.format_exc()); 
    try: shot("stuck"); note(str(ev("main", "document.body.innerText.slice(0,600)"))); note(str([p["url"] for p in pages()]))
    except Exception as e: note(str(e))
finally:
    stop_recording()
    proc.kill(); art.kill()
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-v", "error", "-i", str(OUT / "raw.mkv"), "-c:v", "libx264", "-preset", "medium", "-crf", "22", "-movflags", "+faststart", str(OUT / "first-run-windows.mp4")])
    (OUT / "raw.mkv").unlink(missing_ok=True)
sys.exit(code)
