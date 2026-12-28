"""在本仓库根目录用 git archive origin/proto/astra-pixiv-1229 ux-subscribe-fix | tar -x -C work 提取脚本（先 mkdir -p work）。
修复前基线 6c55a298ed911ebf5e281c157e2dea8002972737，运行 python -u work/ux-subscribe-fix/run.py before。
业务提交 4c92f662614d4ddd4ba18e88d662511a85bbd600，运行 python -u work/ux-subscribe-fix/run.py after。
用 bash work/ux-subscribe-fix/evidence.sh 生成总览和原像素局部。分支内已附原始截图，重跑会覆盖同名文件。
live 模式在单个无头浏览器里手动分步运行同样的取证流程，输入 end 收尾。
依赖 npm ci --ignore-scripts、Python Playwright、Chromium、ss 与中文字体。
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
                    phase = input("阶段（before / after / end）> ").strip()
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
    assert mode in ("before", "after", "live")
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
