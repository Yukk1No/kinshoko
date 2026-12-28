"""真实订阅页操作。每次均用模拟账号，App 外部请求由 run.py 拦截。"""
import subprocess as sp

BASE_TRAY = "4bca2dc1d028d29fc7daa773df7d8d10a53e450c"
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
    def press(self,name="收进图库",keep=True):
        self.tool(name).hover()
        self.w(280)
        self.start()
        self.p.mouse.down()
        self.w(150)
        if keep:
            self.assert_selection()
        self.p.mouse.up()
        self.w(640)
        seq=self.trace()
        assert any(e[0]=="pointerdown" and e[2]==name and e[-1] for e in seq)
        assert any(e[0]=="pointerup" and e[-1] for e in seq)
        assert any(e[0]=="click" and e[2]==name and e[-1] for e in seq)==keep
    def lost(self):
        assert self.tray.count()==0 and self.dialog.count()==0 and not self.writes()
        assert self.dock.get_attribute("data-mode")=="cruise"

def before(a):
    assert sp.check_output(["git","hash-object","src/pixiv/usePixivTray.ts"],text=True).strip()==BASE_TRAY
    a.visit()
    a.choose(inspect=True)
    a.snap("A01-light-selected")
    a.press(keep=False)
    a.snap("A02-light-mouse")
    a.lost()
    a.choose()
    a.tab()
    a.snap("A03-light-tab")
    a.start()
    a.key("Enter")
    a.w(580)
    a.trace()
    a.snap("A04-light-enter")
    a.lost()
    a.key("i")
    a.resize(True)
    a.choose()
    a.snap("A05-light-small-selected")
    a.press("收到别处…",keep=False)
    a.snap("A06-light-small-elsewhere")
    a.lost()
    a.visit(dark=True,small=True,remember=True)
    a.choose()
    a.snap("A07-dark-small-selected")
    a.start()
    a.tool().click()
    a.w(620)
    a.trace()
    a.snap("A08-dark-small-mouse")
    a.lost()
    a.resize(False)
    a.choose(inspect=True)
    a.tab()
    a.snap("A09-dark-tab")
    a.start()
    a.key("Enter")
    a.w(680)
    a.trace()
    a.snap("A10-dark-enter")
    a.lost()

def run(p,phase,base,here):
    a=Walk(p,base,here)
    if phase=="before":
        before(a)
    elif phase=="after":
        after(a)
    elif phase in ("light","small","dark","keys","edges","entries","switch","blur","single","double","contrast","firstdouble"):
        globals()[phase](a)
    elif phase=="status":
        status(a)
    else:
        raise ValueError(phase)
def status(a):
    print(a.p.url, a.p.locator("body").inner_text(timeout=10000)[:200])
    print(a.js("({ready:document.readyState,ver:document.title,mode:window.audit?.mode,calls:window.audit?.calls.slice(-12).map(x=>x.command),loaded:performance.getEntriesByType('resource').length})"))
    print(a.dock.count(),a.tray.count(),a.pages.count(),a.active())
    print(a.p.locator("body").aria_snapshot()[:410])
    print(a.writes() if a.js("!!window.audit") else [])
    print(a.js("window.events?.slice(-12)"))
    if a.dock.count():print(a.dock.aria_snapshot())
    if a.dialog.count():print(a.dialog.first.aria_snapshot()[:610])

FIXED_TRAY = "29db8f938b37f22f405c22a474bd5418f01afd5d"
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

def confirm(a,double=False):
    b=a.dialog.get_by_role("button",name="收进图库",exact=True)
    if double:
        b.dblclick(delay=40)
    else:
        b.click()
    a.w(540)

def check_call(a,n=1,again=False,remembered=True,indices=None):
    indices = indices or [1,3]
    cols=a.cols()
    print("核对调用",a.writes())
    assert len(cols)==n
    for c in cols:
        assert c["args"]["work"]=="101"
        assert c["args"]["selection"]==dict(kind="pages",pages=indices,again=again)
        assert c["args"]["destination"]==DEST
    assert len(a.writes())==n+(0 if remembered else 1)
    if not remembered:
        assert [c["args"]["destination"] for c in a.writes() if c["command"]=="remember_pixiv_destination"]==[DEST]
    assert a.js("audit.memory")==DEST
    assert not a.js("[...audit.missing]")

def receipt(a,n=1,again=False,remembered=True,indices=None):
    check_call(a,n,again,remembered,indices)
    assert a.cols()[-1]["result"]["collected"]==len(indices or [1,3])
    assert a.js("audit.stored.length")==3
    assert a.js("audit.stored.at(-1)")==dict(workId="101",**DEST,pages=indices or [1,3])
    print("本地模拟账本",a.js("audit.stored"))

def light(a):
    a.visit()
    a.choose(inspect=True)
    a.snap("B01-light-selected")
    a.press()
    question(a)
    a.snap("B02-light-mouse")
    cancel(a)
    a.assert_selection()
    assert a.active()=="收进图库"
    assert a.js("audit.memory")==None
    # 从页卡重复真实 Tab 路线，滚动到墙底仍按原选区确认。
    a.pages.nth(3).focus()
    a.tab()
    a.snap("B03-light-tab")
    a.start()
    a.key("Enter")
    a.w(650)
    a.trace()
    question(a)
    a.snap("B04-light-enter")
    choose_dest(a)
    a.snap("B05-light-destination")
    a.js("audit.wait('collect101')")
    a.start()
    confirm(a)
    a.trace()
    check_call(a,remembered=False)
    assert a.js("audit.stored.length")==2
    a.js("audit.release('collect101')")
    a.w(930)
    receipt(a,remembered=False)
    print("回到墙前",a.tray.count(),a.dock.get_attribute("data-mode"),a.active())
    a.top()
    a.pages.nth(3).wait_for(timeout=12000)
    a.assert_selection()
    a.snap("B06-light-saved")
    assert a.tool("再收一次").count()==1

def small(a):
    a.visit(small=True)
    a.choose()
    a.snap("B07-light-small-selected")
    a.press("收到别处…")
    question(a)
    a.snap("B08-light-small-elsewhere")
    cancel(a,"取消")
    a.assert_selection()
    assert a.js("audit.memory")==None
    a.tool("收到别处…").click()
    question(a)
    choose_dest(a)
    confirm(a)
    a.w(630)
    receipt(a,again=True,remembered=False)
    a.assert_selection()
    a.snap("B09-light-small-saved")

def dark(a):
    a.visit(dark=True,small=True,remember=True)
    a.choose()
    a.snap("B10-dark-small-selected")
    a.js("audit.fail.collect101=1")
    a.start()
    a.tool().click()
    a.w(640)
    a.trace()
    check_call(a)
    assert a.cols()[0]["error"]["reason"]["code"]=="network"
    assert a.js("audit.stored.length")==2
    a.assert_selection()
    a.snap("B11-dark-small-error")
    a.js("audit.wait('collect101')")
    a.start()
    a.tool().dblclick(delay=45)
    a.w(480)
    a.trace()
    check_call(a,2)
    assert a.tool().is_disabled()
    assert a.tool("收到别处…").is_disabled()
    assert a.js("audit.stored.length")==2
    a.snap("B12-dark-small-busy")
    a.js("audit.release('collect101')")
    a.w(1010)
    receipt(a,n=2)
    a.assert_selection()
    a.snap("B13-dark-small-retry")
    assert a.tool("再收一次").count()==1

def keys(a):
    a.visit(dark=True,remember=True)
    a.choose(inspect=True)
    a.tab()
    a.snap("B14-dark-tab")
    # 在空格弹起前把焦点移开，不能触发收图。
    a.start()
    a.p.keyboard.down("Space")
    a.key("Tab")
    a.p.keyboard.up("Space")
    a.w(450)
    a.trace()
    assert not a.writes() and a.dialog.count()==0 and a.tray.count()==1
    assert a.active()!="收进图库"
    a.key("Shift+Tab")
    assert a.active()=="收进图库"
    a.js("audit.wait('collect101')")
    a.start()
    a.key("Enter")
    a.key("Enter")
    a.w(440)
    ev=a.trace()
    assert any(e[0]=="keydown" and e[1]=="Enter" and e[-1] for e in ev)
    assert any(e[0]=="click" and e[2]=="收进图库" and e[-1] for e in ev)
    check_call(a)
    assert a.tool().is_disabled()
    assert a.dialog.count()==0 and a.tray.count()==1
    a.js("audit.release('collect101')")
    a.w(940)
    receipt(a)
    a.snap("B15-dark-enter")
    a.top()
    a.assert_selection()
    assert a.tool("再收一次").count()==1

def edges(a):
    a.visit()
    a.choose(inspect=True)
    blur(a)
    a.tool("退出选择").click()
    a.w(650)
    assert a.tray.count()==1 and a.dock.get_attribute("data-mode")=="cruise"
    assert not a.writes()
    print("退出选择保留托盘")
    a.pick()
    a.key("Escape")
    a.w(560)
    assert a.tray.count()==1 and a.dock.get_attribute("data-mode")=="cruise"
    assert a.pages.evaluate_all("a=>a.every(x=>x.ariaSelected!=='true')")
    a.key("Escape")
    a.w(630)
    a.lost()
    print("两次 Esc 后焦点",a.active())
    assert a.option(101).evaluate("x=>x===document.activeElement")
    a.choose()
    a.tray.click(position={"x":6,"y":40})
    a.w(600)
    assert a.tray.count()==1 and a.dock.get_attribute("data-mode")=="cruise"
    a.pick()
    assert a.js("""() => {
        const el = document.elementFromPoint(62,218);
        return !!el?.closest('[data-wall-scroller]') && !el.closest('[data-wall-item],[data-wall-tray],[data-wall-control]');
    }""")
    a.p.mouse.click(62,218)
    a.w(600)
    a.lost()
    print("托盘内空白只清选区，墙面空白关托盘")
    a.choose()
    a.option(102).click()
    a.w(600)
    a.lost()
    assert a.option(102).get_attribute("aria-selected")=="true"
    a.choose()
    a.tool("退出选择").click()
    a.w(600)
    a.start()
    a.tool("推荐").click()
    a.w(620)
    a.trace()
    assert a.tray.count()==0 and not a.writes()
    assert not a.js("[...audit.missing]")
    print("切换作品和去处均关闭托盘")

def entry(a,source,label):
    print("入口",source,label)
    a.assert_selection()
    if source=="底栏":
        a.tool(label).click()
    elif source=="详情":
        panel=a.p.get_by_role("complementary",name="详情")
        if label=="收到别处…":
            panel.get_by_role("button",name="更多操作").click()
            a.menu(label).click()
        else:
            panel.get_by_role("button",name=label,exact=True).click()
    else:
        a.pages.nth(3).click(button="right")
        a.menu(label).click()

def entries(a):
    a.visit()
    a.choose(inspect=True)
    cases=[(s,t) for s in ("详情","右键","底栏") for t in ("收进图库","收到别处…")]
    for source,label in cases:
        entry(a,source,label)
        question(a)
        cancel(a)
    a.assert_selection()
    assert not a.writes() and not a.js("[...audit.missing]")
    print("多页操作入口 6/6，取消均未写入")
    # 固定同一网络故障，便于保持页码、账本、作品不变并对照每一步写入。
    a.js("audit.fail.collect101=6")
    for i,(source,label) in enumerate(cases):
        entry(a,source,label)
        elsewhere=label=="收到别处…"
        if i==0 or elsewhere:
            a.dialog.wait_for()
            assert len(a.cols())==i
            if i==0:
                choose_dest(a)
            confirm(a)
        a.w(860)
        cols=a.cols()
        print("网络故障",len(cols),cols[-1] if cols else None)
        assert len(cols)==i+1 and cols[-1]["error"]["reason"]["code"]=="network"
        args=cols[-1]["args"]
        assert args["work"]=="101" and args["destination"]==DEST
        assert args["selection"]==dict(kind="pages",pages=[1,3],again=elsewhere)
        assert len(a.writes())==i+2
        assert a.js("audit.stored.length")==2
        a.assert_selection()
    assert a.js("audit.memory")==DEST and not a.js("[...audit.missing]")
    print("6/6 都只发原选区，失败后可重试")

def switch(a):
    a.visit(remember=True)
    a.choose(inspect=True)
    a.js("audit.wait('collect101')")
    a.tool().click()
    check_call(a)
    a.option(102).click()
    a.w(650)
    assert a.tray.count()==0 and a.option(102).get_attribute("aria-selected")=="true"
    a.js("audit.release('collect101')")
    a.w(980)
    receipt(a)
    assert a.option(102).get_attribute("aria-selected")=="true"
    assert a.tray.count()==0 and a.dock.get_attribute("data-mode")=="cruise"
    a.snap("B16-switch")

def blur(a):
    # 先在按键区按下，移出后再放开，不能触发收图。
    a.tool().hover()
    a.start()
    a.p.mouse.down()
    a.p.mouse.move(310,95,steps=3)
    a.p.mouse.up()
    a.w(650)
    a.trace()
    a.assert_selection()
    assert not a.writes() and a.dialog.count()==0

def single(a):
    a.visit(dark=True,small=True,remember=True)
    a.choose()
    a.pages.nth(1).click()
    a.w(620)
    assert a.dock.get_by_role("toolbar",name="已选 1 页").count()==1
    a.tab()
    a.start()
    a.key("Space")
    a.w(920)
    a.trace()
    receipt(a,indices=[1])
    assert a.tool("再收一次").count()==1
    assert a.tray.count()==1

def firstdouble(a):
    # 第一次没有记忆时双击底栏，只能进入选择位置，不能写入。
    a.visit()
    a.choose(inspect=True)
    a.start()
    a.tool().dblclick(delay=40)
    a.w(760)
    a.trace()
    print("底栏双击后", a.dialog.count(), a.tray.count(), a.dock.get_attribute("data-mode"))
    assert not a.writes() and a.tray.count()==1
    question(a)
    cancel(a)
    a.assert_selection()
    assert not a.js("[...audit.missing]")

def contrast(a):
    # 与键盘打开的弹窗保持同一滚动位置。从详情打开，完全不按底栏。
    double(a, via_detail=True)

def double(a,via_detail=False):
    # 和底栏本身的二次按下分开记录。在实际对话框上双击确认，核对第二击的命中位置。
    a.visit(remember=True)
    a.choose(inspect=True)
    a.tab()
    if via_detail:
        panel=a.p.get_by_role("complementary",name="详情")
        panel.get_by_role("button",name="更多操作").click()
        a.menu("收到别处…").click()
    else:
        a.key("ArrowRight")
        a.w(500)
        assert a.active()=="收到别处…"
        a.key("Enter")
    question(a)
    a.w(580)
    a.js("audit.wait('collect101')")
    a.start()
    confirm(a,True)
    a.trace()
    check_call(a,again=True)
    a.js("audit.release('collect101')")
    a.w(960)
    receipt(a,again=True)
    print("确认双击后的选择",a.dock.get_attribute("data-mode"),a.tray.count(),a.active(),
          a.js("Array.from(document.querySelectorAll('[role=option][aria-selected=true]'),e=>e.getAttribute('aria-label'))"))
    a.snap("B18-detail-confirm" if via_detail else "B17-double-confirm")

def after(a):
    assert sp.check_output(["git","hash-object","src/pixiv/usePixivTray.ts"],text=True).strip()==FIXED_TRAY
    light(a)
    small(a)
    dark(a)
    keys(a)
    edges(a)
    entries(a)
    switch(a)
    single(a)
    double(a)
    contrast(a)
    firstdouble(a)
