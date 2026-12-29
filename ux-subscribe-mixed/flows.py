"""在正式订阅墙上核实混合选区及退出选择的焦点，使用同一组内存样本。"""
from support import Walk, status, question, choose_dest

def selected(a):
    return a.js("""Array.from(document.querySelectorAll('[role=option][aria-selected=true]'), el=>[
        el.dataset.work, el.dataset.page??null, el.getAttribute('aria-label')])""")

def mark(a,msg):
    print(msg, "选区",selected(a),"焦点",a.active(),"托盘",a.tray.count(),"底栏",a.dock.get_attribute("data-mode"))

def queries(a):
    reads=a.js("""audit.calls.filter(c=>c.command==='subscription_collected' && c.result)
        .flatMap(c=>c.result.filter(i=>['101','102','104'].includes(i.workId))).slice(-6)""")
    print("请求",a.writes(),"回读",reads,"内存账本",a.js("audit.stored"),"未模拟",a.js("[...audit.missing]"))
    assert not a.js("[...audit.missing]")

def mixed(a,other=102):
    a.top()
    a.option(other).click()
    a.w(420)
    mark(a,"先选作品")
    a.B("4 页").first.click()
    a.pages.nth(3).wait_for()
    a.w(720)
    mark(a,"展开角标")
    for idx in (1,3):
        a.pages.nth(idx).click(modifiers=["Control"])
        a.w(420)
        mark(a,"Ctrl 加第 "+str(idx+1)+" 页")
    print("底栏", a.dock.aria_snapshot())
    print("详情",a.p.get_by_role("complementary",name="详情").aria_snapshot()[:820])
    assert sorted((w, p or "-") for w,p,_ in selected(a))==[("101","1"),("101","3"),(str(other),"-")]

def tap(a,name):
    a.tool(name).hover()
    a.w(240)
    a.start()
    a.p.mouse.down()
    a.w(180)
    mark(a,"按下 "+name)
    a.p.mouse.up()
    a.w(570)
    mark(a,"松开和点击")
    return a.trace()

def initial(a):
    a.key("i")
    a.w(640)
    mixed(a)
    a.snap("01-mixed")
    tap(a,"收进图库")
    question(a)
    choose_dest(a)
    a.snap("02-prompt")
    a.start()
    a.dialog.get_by_role("button",name="收进图库",exact=True).click()
    a.w(1600)
    a.trace()
    queries(a)
    a.snap("03-receipt")

def exit_one(a,keyboard=False):
    a.top()
    if a.tray.count():
        a.option(102).click()
        a.w(520)
    a.choose()
    if keyboard:
        a.tab("退出选择")
        a.snap("06-key-focus")
        a.start()
        a.key("Enter")
        a.w(660)
        a.trace()
    else:
        a.snap("04-mouse-before")
        tap(a,"退出选择")
    mark(a,"退出后")
    a.start()
    a.key("Escape")
    a.w(680)
    a.trace()
    mark(a,"Esc 后")
    a.snap("07-key-escape" if keyboard else "05-mouse-escape")
    assert not a.writes()

def exits(a):
    a.visit(dark=True)
    exit_one(a)
    exit_one(a,True)
    queries(a)


def run(p,phase,base,here):
    a=Walk(p,base,here)
    if phase=="start":
        a.visit()
        status(a)
    elif phase=="all":
        a.visit()
        initial(a)
        exits(a)
    elif phase in ("initial","exits","status"):
        globals()[phase](a)
    else:
        raise ValueError(phase)
