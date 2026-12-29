"""从 proto/astra-pixiv-1229 的 ux-subscribe-mixed 提取到 work/ 下。
基线为 PR #1550 的 4c92f662614d4ddd4ba18e88d662511a85bbd600。
依赖 npm ci --ignore-scripts、Python Playwright、Chromium、ss 与中文字体。
在仓库根目录运行 python -u work/ux-subscribe-mixed/run.py all 或 live。
live 模式按输入的实验名逐项操作，输入 end 结束并清理。截图会覆盖同名 PNG。
"""
import importlib
import os
import re
from pathlib import Path
import shutil
import subprocess as sp
import sys
import tempfile
import traceback

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = Path(sp.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip())
os.chdir(ROOT)
PORT = 14732
BASE = f"http://127.0.0.1:{PORT}/"

def listeners():
    return sp.check_output(["ss", "-H", "-ltnp", f"sport = :{PORT}"], text=True).strip()

def check_profile(path):
    # 只取本次新建的 profile 对应的浏览器 PID，不显示其他进程的命令行。
    flag = ("--user-data-dir=" + str(path)).encode()
    pids = []
    for f in Path("/proc").glob("[0-9]*/cmdline"):
        try:
            args = f.read_bytes().split(bytes([0]))
        except OSError:
            continue
        if flag in args and not any(a.startswith(b"--type=") for a in args):
            pids.append(int(f.parent.name))
    return pids

def run(mode):
    git_dir=Path(sp.check_output(["git", "rev-parse", "--absolute-git-dir"], text=True).strip())
    with tempfile.TemporaryDirectory(prefix="tray-profile-", dir=git_dir) as name, sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(
            name, executable_path=shutil.which("chromium"), headless=True, locale="zh-CN",
            service_workers="block", device_scale_factor=2, viewport={"width":1280, "height":800},
            args=["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
        try:
            pids = check_profile(name)
            print("取证进程",os.getpid(),"本次无头浏览器", pids, ctx.browser.version)
            assert len(pids) == 1
            errors, rejected = [], []
            def local(route):
                if route.request.url.startswith(BASE):
                    route.continue_()
                else:
                    rejected.append(route.request.resource_type)
                    route.abort()
            ctx.route(re.compile(r"^https?://(?!127[.]0[.]0[.]1:14732/)"), local)
            ctx.route_web_socket(re.compile(r"^wss?://(?!127[.]0[.]0[.]1:14732/)"), lambda w: (rejected.append("websocket"), w.close()))
            p = ctx.pages[0]
            def console(m):
                if m.type in ("error", "warning"):
                    print("控制台", m.type, m.text[:200])
                if m.type == "error":
                    errors.append(m.text)
            p.on("console", console)
            p.on("pageerror", lambda e: (print("页面异常",e), errors.append(str(e))))
            p.set_default_timeout(30000)
            import flows
            def execute(phase):
                module = importlib.reload(flows)
                print("开始",phase,"托盘模块",sp.check_output(["git","hash-object","src/pixiv/usePixivTray.ts"],text=True).strip())
                module.run(p, phase, BASE, HERE)
                print("完成",phase,"控制台及页面错误",len(errors),"拦截外部请求",rejected)
                assert not errors and not rejected
                assert len(ctx.pages) == 1
            if mode == "live":
                while True:
                    phase = input("阶段（实验名 / end）> ").strip()
                    if phase == "end":
                        break
                    try:
                        execute(phase)
                    except Exception:
                        traceback.print_exc()
            else:
                execute(mode)
        finally:
            ctx.close()
    assert not Path(name).exists() and not check_profile(name)
    print("已关闭无头浏览器并回收临时 profile")

if __name__ == "__main__":
    mode = sys.argv[1]
    assert mode in ("all", "live")
    assert not listeners(), "14732 已占用"
    srv = sp.Popen(["node",str(HERE/"server.mjs")],stdout=sp.PIPE,text=True)
    try:
        ready = srv.stdout.readline().strip()
        owned = listeners()
        print(ready,owned)
        assert ready == f"READY {srv.pid} {PORT}" and f"pid={srv.pid}," in owned and f"127.0.0.1:{PORT}" in owned
        run(mode)
    finally:
        if srv.poll() is None:
            srv.terminate()
        srv.wait(timeout=20)
        assert not listeners()
        print("已关闭本次 Vite，端口空闲")
