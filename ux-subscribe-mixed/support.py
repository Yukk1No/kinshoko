"""真实订阅页操作。每次均用模拟账号，App 外部请求由 run.py 拦截。"""


DEST = {"libraryId":"L2", "folderId":"G2"}
TRACE = """() => {
 window.events = [];
 for (const type of ["keydown","keyup","pointerdown","pointerup","pointercancel","click","focusout"]) {
   window.addEventListener(type,e=>{
     const b = e.target.closest("button");
     events.push([type, e.key || "", b?.getAttribute("aria-label") || b?.innerText || e.target.closest("[data-wall-item]")?.getAttribute("aria-label") || e.target.tagName,
       document.querySelector(".pw-dock")?.dataset.mode,
       document.querySelectorAll("[data-wall-tray]").length, document.querySelector("[role=toolbar]")?.getAttribute("aria-label"),
       e.isTrusted]);
   },true);
 }
}"""
WRITES = """audit.calls.filter(c=>['subscription_collect','subscription_set_bookmark','remember_pixiv_destination','subscription_set_follow','remember_subscription_destination'].includes(c.command))"""

class Walk:
    def __init__(self,p,base,here):
        self.p, self.base = p,base
        self.out = here / "png"
        self.out.mkdir(exist_ok=True)
        self.js, self.w, self.key = p.evaluate,p.wait_for_timeout,p.keyboard.press
        self.B = lambda name:p.get_by_role("button",name=name,exact=True)
        self.T = lambda text:p.get_by_text(text,exact=True)
        self.tray = p.locator("[data-wall-tray]")
        self.pages = p.locator(".is-tray-page")
        self.dock = p.locator(".pw-dock")
        self.dialog = p.get_by_role("dialog",name="收进哪里",exact=True)
        self.option = lambda i:p.locator('[role=option][data-work="'+str(i)+'"]').first
        self.tool = lambda name="收进图库":self.dock.get_by_role("button",name=name,exact=True)
        self.active = lambda:self.js("document.activeElement.getAttribute('aria-label')||document.activeElement.tagName")
        self.writes = lambda:self.js(WRITES)
        self.cols = lambda:[c for c in self.writes() if c["command"]=="subscription_collect"]
        self.menu = lambda name:p.get_by_role("menuitem",name=name,exact=True)
    def snap(self,name):
        print("截取",name)
        self.w(380)
        self.p.screenshot(path=str(self.out/(name+".png")),scale="device")
        print(name, self.p.viewport_size, "焦点", self.active(), "托盘", self.tray.count(),
              "对话框", self.dialog.count(), "底栏", self.dock.inner_text().strip()[:30],
              "未模拟",self.js("[...audit.missing]"))
        assert self.js("[...audit.missing]")==[]
    def resize(self,small):
        self.p.set_viewport_size(dict(width=640,height=480) if small else dict(width=1280,height=800))
        self.w(650)
    def visit(self,dark=False,small=False,remember=False):
        self.resize(small)
        url=self.base+"design/prototype/main-window-material/?variant=now&deep&bar=0&case=regular"
        print("加载",url, dark,small,remember)
        self.p.goto(url+("&theme=dark" if dark else "")+("&remember" if remember else ""),timeout=150000)
        print("打开订阅")
        self.B("订阅").click(timeout=120000)
        print("等待图集")
        self.option(101).wait_for(timeout=90000)
        self.p.wait_for_function("audit.calls.some(c=>c.command==='subscription_collected' && c.result)",timeout=60000)
        self.w(800)
        print("进入作品墙")
        self.js(TRACE)
        assert self.js("audit.memory")== (DEST if remember else None)
        assert not self.writes()
    def top(self):
        self.p.mouse.move(180,270)
        self.p.mouse.wheel(0,-8000)
        self.w(700)
    def choose(self,inspect=False):
        print("展开托盘")
        self.top()
        self.option(101).click()
        if inspect:
            self.key("i")
            self.w(700)
        self.key("Enter")
        self.pages.nth(3).wait_for()
        self.w(720)
        self.pick()
    def pick(self):
        self.pages.nth(1).click()
        self.pages.nth(3).click(modifiers=["Control"])
        self.w(600)
        self.assert_selection()
    def assert_selection(self):
        assert self.tray.count()==1
        assert self.dock.get_by_role("toolbar",name="已选 2 页").count()==1
        assert self.pages.evaluate_all("a=>a.filter(x=>x.ariaSelected==='true').map(x=>x.dataset.page)")==["1","3"]
    def tab(self,name="收进图库"):
        target=self.tool(name)
        for n in range(70):
            self.key("Tab")
            if target.evaluate("el=>el===document.activeElement"):
                print("Tab 到",name,n+1)
                self.w(580)
                return
        raise AssertionError("Tab 未到达 "+name)
    def start(self):
        self.js("events.length=0")
    def trace(self):
        events=self.js("events.slice(-20)")
        print("事件",events,"写入",self.writes())
        return events
def question(a):
    a.dialog.wait_for()
    assert a.dialog.count()==1 and a.tray.count()==1
    assert a.p.get_by_role("dialog",name="收进哪里").count()==1
    assert not a.writes()
    print("确认前",a.dialog.aria_snapshot()[:430])
    print("弹窗预览",a.dialog.locator("img").evaluate_all("a=>a.map(i=>i.src.split('/').at(-1))"))

def cancel(a,button=None):
    if button:
        a.dialog.get_by_role("button",name=button,exact=True).click()
    else:
        a.key("Escape")
    a.dialog.wait_for(state="detached")
    a.w(560)
    print("返回焦点",a.active())
    assert not a.writes()
    assert a.tray.count()==1 and a.dock.get_attribute("data-mode")=="selection"

def choose_dest(a):
    for label,text in (("图库","私人收藏"),("文件夹","质感")):
        a.dialog.get_by_role("combobox",name=label).click()
        a.T(text).last.click()
        a.p.locator("[role=dialog][data-closed]").last.wait_for(state="detached")
        a.w(490)
    assert not a.writes()
    print("选好目标",a.dialog.aria_snapshot()[:400])

def status(a):
    print(a.p.url, a.p.locator("body").inner_text(timeout=10000)[:200])
    print(a.js("({ready:document.readyState,ver:document.title,mode:window.audit?.mode,calls:window.audit?.calls.slice(-12).map(x=>x.command),loaded:performance.getEntriesByType('resource').length})"))
    print(a.dock.count(),a.tray.count(),a.pages.count(),a.active())
    print(a.p.locator("body").aria_snapshot()[:410])
    print(a.writes() if a.js("!!window.audit") else [])
    print(a.js("window.events?.slice(-12)"))
    if a.dock.count():print(a.dock.aria_snapshot())
    if a.dialog.count():print(a.dialog.first.aria_snapshot()[:610])
