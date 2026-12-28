from playwright.sync_api import sync_playwright
import os,tempfile,shutil
from pathlib import Path
base="http://127.0.0.1:14732/"
Path("png").mkdir(exist_ok=True)
profile=tempfile.mkdtemp(prefix="ks-sub-")
print(profile)
pw=sync_playwright().start()
ctx=pw.chromium.launch_persistent_context(profile,executable_path=shutil.which("chromium"),headless=True,device_scale_factor=2,locale="zh-CN",service_workers="block",args=["--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(base) else (print("拦截",r.request.url),r.abort()))
p=ctx.pages[0]
p.on("console",lambda m:print(m.type,m.text[:300]))
p.on("pageerror",lambda e:print("错误",e))
p.set_default_timeout(25000)
w=p.wait_for_timeout
js=p.evaluate
key=p.keyboard.press
L=p.locator
T=lambda n:p.get_by_text(n,exact=True)
B=lambda n:p.get_by_role("button",name=n,exact=True)
O=p.get_by_role("option")
D=p.get_by_role("dialog")
def snap(n):
 w(320)
 p.screenshot(path="png/"+n+".png")
 print(n,js("[...audit.missing]"))
def body():print(L('body').inner_text()[:700])
def aria():print(L("body").aria_snapshot()[:1600])
def go(case="regular",x=1280,y=800):
 p.set_viewport_size(dict(width=x,height=y))
 p.goto(base+"design/prototype/main-window-material/?variant=now&deep&bar=0&case="+case,timeout=90000)
 B("订阅").click(timeout=110000)
 w(1800)
try:exec(Path("steps.py").read_text(),globals())
finally:
 ctx.close()
 pw.stop()
 shutil.rmtree(profile)
 print("已移除",not os.path.exists(profile))
