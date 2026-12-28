"""Run from the worktree root. Only one loopback listener and one ephemeral profile."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
from contextlib import contextmanager
import psutil
from playwright.sync_api import expect, sync_playwright
from PIL import Image

here = Path(__file__).resolve().parent
os.chdir(here.parents[1])
host = "127.0.0.1"
with socket.socket() as free:
    free.bind((host, 0))
    port = free.getsockname()[1]
assert port not in (31460, 50002)
if not __debug__:
    raise RuntimeError("Run without -O to keep the assertions active")
base = f"http://{host}:{port}/proto/astra-tags-1229/?variant=now&bar=0"
events = []


def log(*args):
    events.append(list(args))
    print(*args, flush=True)


def owners():
    return [(c.laddr.ip, c.pid) for c in psutil.net_connections("tcp") if c.laddr.port == port and c.status == "LISTEN"]


@contextmanager
def session():
    global p
    assert not owners()
    with socket.socket() as probe:
        probe.bind((host, port))
    with tempfile.TemporaryDirectory(prefix=".ux-", dir=Path(".").resolve()) as tmp:
        profile = Path(tmp) / "profile"
        env = {**os.environ, "TMPDIR": tmp}
        node = subprocess.Popen(["node", "node_modules/vite/bin/vite.js", "--config", "design/prototype/main-window-material/vite.config.ts", "--host", host, "--port", str(port), "--strictPort"],
            env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            for line in node.stdout:
                print(line.strip())
                if f"{host}:{port}" in line:
                    break
            assert owners() == [(host, node.pid)], owners()
            log("Vite", node.pid, owners())
            threading.Thread(target=lambda: node.stdout.read(), daemon=True).start()
            with sync_playwright() as pw:
                ctx = pw.chromium.launch_persistent_context(str(profile), executable_path=shutil.which("chromium"),
                    headless=True, env=env, device_scale_factor=2, viewport={"width": 1280, "height": 800},
                    locale="zh-CN", args=["--disable-background-networking", "--disable-sync", "--disable-default-apps", "--no-first-run"])
                try:
                    browser = [c for c in psutil.Process().children(recursive=True) if c.name() == "chromium" and
                        f"--user-data-dir={profile}" in c.cmdline() and not any(a.startswith("--type=") for a in c.cmdline())]
                    assert len(browser) == 1
                    log("headless", browser[0].pid, ctx.browser.version, profile.parent.name)
                    p = ctx.pages[0]
                    p.set_default_timeout(7000)
                    p.on("console", lambda m: log("console", m.type, m.text[:500]))
                    p.on("pageerror", lambda e: log("pageerror", str(e)[:500]))
                    p.on("response", lambda r: log("http", r.status, r.url) if r.status >= 400 else None)
                    ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(f"http://{host}:{port}/") else r.abort())
                    yield
                finally:
                    ctx.close()
                    assert not browser[0].is_running()
                    log("browser closed", browser[0].pid)
        finally:
            node.terminate()
            node.wait(timeout=10)
            assert not owners()
            log("Vite closed", node.pid, owners())
    assert not os.path.exists(tmp)
    log("profile removed", not profile.exists())


def visit(width=1280, height=800, theme="light", lang="zh-CN"):
    p.set_viewport_size({"width": width, "height": height})
    p.goto(base + f"&theme={theme}&lang={lang}", wait_until="load", timeout=60000)
    p.wait_for_timeout(900)


def wait(ms=500):
    p.wait_for_timeout(ms)


def role(kind, name):
    return p.get_by_role(kind, name=name, exact=True)


def btn(name):
    return role("button", name)


def item(name):
    return role("menuitem", name)


def text(name):
    return p.get_by_text(name, exact=True)


def key(name):
    p.keyboard.press(name)


def js(code):
    return p.evaluate(code)


def start(w=1280, h=800, theme="light", lang="zh-CN"):
    visit(w, h, theme, lang)
    p.locator(".search").first.wait_for(state="attached", timeout=30000)
    p.locator(".startup-splash").wait_for(state="hidden", timeout=15000)
    wait(550)


def dialog():
    return p.locator(".smart-folder-dialog")


def field():
    return dialog().get_by_role("combobox")


def name():
    return dialog().get_by_role("textbox")


def count():
    return dialog().locator(".smart-folder-count")


def chip():
    return dialog().locator(".is-condition")


def card(i):
    return dialog().locator(".smart-folder-tag").nth(i)


def new():
    btn("工作参考 的操作").first.click(timeout=15000)
    item("新建智能文件夹…").click()
    card(0).wait_for()
    expect(field()).to_be_focused()
    expect(btn("新建")).to_be_disabled()


def fault(op, what):
    js(f"lab.faults.{op}='{what}'")


def release(op):
    js(f"lab.release('{op}')")


def input_ids():
    return js("lab.calls.filter(x=>x.op==='workspace_resolve').at(-1).args.input.conditions.map(c=>c.any.map(t=>t.id))")


def current_ids():
    return js("lab.saved.at(-1).query.conditions.map(c=>c.any.map(t=>t.id))")


def record(label):
    """Save resolved IDs, condition trees, writes and missing IPC for one page."""
    assert not js("[...lab.missing]")
    evidence.append(dict(label=label, calls=js("lab.calls.splice(0)"), saved=js("lab.saved"), missing=js("[...lab.missing]")))


def snap(label, compare=False, clip=None):
    """Capture viewport and optional live element bounds. Never resize a PNG."""
    p.mouse.move(6, 6)
    wait(650)
    assert not js("[...lab.missing]")
    assert js("devicePixelRatio===2")
    assert js("[...document.querySelectorAll('.smart-folder-outcome img')].every(i=>i.complete&&i.naturalWidth>0)")
    info = js("""() => ({width:innerWidth,height:innerHeight,theme:document.documentElement.dataset.theme,
    focus:document.activeElement.getAttribute('aria-label')||document.activeElement.innerText?.slice(0,55),
    title:document.querySelector('.smart-folder-name')?.value,
    dialog:document.querySelector('.smart-folder-dialog')?.innerText,
    options:[...document.querySelectorAll('[role=option]:not(.wall-card)')].map(o=>o.innerText).filter(Boolean)})""")
    evidence.append(dict(label=label, info=info))
    if stage != "before" and not compare:
        return
    path = output / (label + ".png")
    p.screenshot(path=path, scale="device")
    with Image.open(path) as im:
        assert im.size == (info['width'] * 2, info['height'] * 2)
    if clip:
        box = p.locator(clip).bounding_box()
        assert box['y'] >= 0 and box['y'] + box['height'] <= info['height']
        p.screenshot(path=output / (label + "-detail.png"), clip=box, scale="device")
    log("captured", label, info["focus"])


def rows():
    return p.locator('[role=listbox]:not([aria-label="图片墙"]) [role=option]')


def choose(word, index=1):
    field().fill(word)
    rows().nth(index).click()
    expect(field()).to_have_value("")


def close():
    dialog().wait_for(state="hidden")
    wait(400)


def desktop():
    start()
    new()
    snap("01-common", True, ".smart-folder-tags")
    if stage != "before":
        expect(btn("作者：千夏 8 张")).to_have_count(1)
        expect(btn("角色：千夏 8 张")).to_have_count(1)
    else:
        expect(btn("千夏 8 张")).to_have_count(2)
    card(2).click()
    expect(count()).to_have_text("当前符合 8 张")
    expect(field()).to_be_focused()
    expect(name()).to_have_value("千夏")
    assert input_ids() == [["char"]]
    snap("02-preview", True)
    field().fill("薄雾")
    expect(rows()).to_have_count(3)
    key("ArrowDown")
    key("ArrowDown")
    snap("03-source")
    key("Enter")
    expect(count()).to_have_text("当前符合 1 张")
    assert input_ids() == [["char"], ["mist2"]]
    key("Backspace")
    expect(count()).to_have_text("当前符合 8 张")
    name().fill("千夏的逆光练习")
    fault("preview", "hold")
    choose("逆光")
    expect(count()).to_contain_text("…")
    snap("04-wait")
    release("preview")
    expect(count()).to_have_text("当前符合 4 张")
    assert input_ids() == [["char"], ["rim"]]
    fault("create_smart_folder", "fail")
    btn("新建").click()
    text("无法新建：图库暂时无法访问").wait_for()
    expect(name()).to_have_value("千夏的逆光练习")
    snap("05-write-failed")
    btn("新建").click()
    close()
    assert current_ids() == [["char"], ["rim"]]
    assert js("lab.calls.filter(c=>c.op==='create_smart_folder').length") == 2
    row = p.locator('[data-folder-id="S2"]').first
    row.click(button="right")
    item("编辑条件…").click()
    expect(count()).to_have_text("当前符合 4 张")
    dialog().get_by_role("button", name="去掉这个条件").last.click()
    expect(count()).to_have_text("原 4 张 → 现 8 张")
    snap("06-edit")
    key("Backspace")
    expect(btn("保存")).to_be_disabled()
    expect(name()).to_have_value("千夏的逆光练习")
    card(0).wait_for()
    snap("07-cleared", True)
    field().fill("千夏")
    expect(rows()).to_have_count(3)
    key("Escape")
    expect(field()).to_have_value("")
    expect(dialog()).to_be_visible()
    key("Escape")
    close()
    assert current_ids() == [["char"], ["rim"]]
    p.locator("button.search-lead").first.click()
    btn("编辑条件…").click()
    expect(count()).to_have_text("当前符合 4 张")
    expect(chip()).to_have_count(2)
    snap("08-restored")
    key("Backspace")
    expect(count()).to_have_text("原 4 张 → 现 8 张")
    fault("edit_smart_folder", "fail")
    btn("保存").click()
    text("无法保存：图库暂时无法访问").wait_for()
    expect(count()).to_have_text("原 4 张 → 现 8 张")
    assert current_ids() == [["char"], ["rim"]]
    fault("edit_smart_folder", "hold")
    btn("保存").click()
    expect(btn("保存")).to_be_disabled()
    key("Enter")
    wait(200)
    assert js("lab.calls.filter(x=>x.op==='edit_smart_folder').length") == 2
    release("edit_smart_folder")
    close()
    assert current_ids() == [["char"]]
    record("desktop")


def group():
    start(1280, 800, "dark")
    btn("标签分组").click()
    any_button = btn("按“光线”任一标签查找")
    any_button.click()
    expect(any_button).to_have_attribute("aria-pressed", "true")
    snap("09-group")
    any_button.click()
    expect(any_button).to_have_attribute("aria-pressed", "false")
    expect(btn("存为智能文件夹")).to_have_count(0)
    any_button.click()
    key("Escape")
    trace_focus()
    btn("存为智能文件夹").click()
    item("存为智能文件夹").click()
    item("工作参考").click()
    name().wait_for()
    expect(count()).to_have_text("当前符合 18 张")
    expect(chip()).to_have_count(1)
    snap("10-any")
    focus_probe("submenu")
    try_typing("submenu")
    btn("排除这个条件").click()
    expect(count()).to_have_text("当前符合 6 张")
    btn("不再排除这个条件").click()
    expect(count()).to_have_text("当前符合 18 张")
    btn("保存").click()
    close()
    assert current_ids() == [["rim", "soft", "side"]]
    record("group")


def enter_library():
    btn("工作参考（24 张）").first.click(timeout=15000)
    p.locator('[data-folder-id="F1"]').first.wait_for()


def narrow():
    start(640, 480, "dark")
    if not btn("工作参考（24 张）").first.is_visible():
        btn("图片与文件夹").click()
    enter_library()
    p.locator('[data-folder-id="F1"]').first.click(button="right")
    item("新建智能文件夹…").click()
    card(0).wait_for()
    expect(field()).to_be_focused()
    snap("11-small", True)
    for i in range(4):
        key("Tab")
    expect(card(2)).to_be_focused()
    snap("12-focus", True)
    key("Tab")
    expect(card(3)).to_be_focused()
    snap("12b-long", True)
    key("Shift+Tab")
    expect(card(2)).to_be_focused()
    key("Enter")
    expect(count()).to_have_text("当前符合 8 张")
    expect(chip()).to_contain_text("角色：千夏")
    role("radio", "仅「车站」内").click()
    expect(count()).to_have_text("当前符合 4 张")
    field().fill("千夏")
    expect(rows()).to_have_count(3)
    snap("13-choices")
    rows().nth(1).click()
    expect(count()).to_have_text("这里暂时没有符合的图")
    expect(dialog().locator(".smart-folder-rescue")).to_have_count(1)
    expect(dialog().get_by_role("button", name="去掉“")).to_have_count(2)
    expect(name()).to_have_value("千夏 千夏")
    snap("14-empty", True, ".smart-folder-bench")
    if stage in ("after", "trial-paired"):
        # Read both positions in the same frame, after the dialog height transition.
        top = dialog().locator(".smart-folder-removals button").evaluate_all(
            "buttons => buttons.map(button => button.getBoundingClientRect().top)")
        assert len(top) == 2 and top[0] == top[1], top
    btn("整个图库有 3 张，切到整个图库").click()
    expect(chip()).to_have_count(2)
    expect(count()).to_have_text("当前符合 3 张")
    snap("14b-whole", True)
    role("radio", "仅「车站」内").click()
    expect(count()).to_have_text("这里暂时没有符合的图")
    if stage != "before":
        btn("去掉“作者：千夏”，有 4 张").click()
    else:
        expect(btn("去掉“千夏”，有 4 张")).to_have_count(2)
        btn("去掉“千夏”，有 4 张").last.click()
    expect(field()).to_be_focused()
    expect(count()).to_have_text("当前符合 4 张")
    expect(chip()).to_contain_text("角色：千夏")
    snap("15-kept", True)
    btn("新建").click()
    close()
    assert current_ids() == [["char"]]
    assert js("lab.saved.at(-1).scope.id") == "F1"
    record("narrow")


def reads():
    start(640, 480)
    new()
    fault("workspace_candidates", "hold")
    field().fill("千夏")
    wait(300)
    expect(rows()).to_have_count(1)
    field().fill("薄雾")
    expect(rows()).to_have_count(3)
    release("workspace_candidates")
    wait(250)
    expect(rows().last).to_contain_text("haze")
    key("Escape")
    fault("workspace_candidates", "fail")
    field().fill("千夏")
    wait(400)
    expect(rows()).to_have_count(1)
    snap("16-candidate-failure")
    key("Escape")
    field().fill("不存在的词")
    wait(400)
    expect(rows()).to_have_count(1)
    snap("17-no-match")
    key("Escape")
    name().fill("角色动作参考")
    fault("preview", "fail")
    choose("千夏", 2)
    expect(count()).to_have_text("暂时无法读取")
    snap("18-preview-failure")
    btn("精确查找").click()
    expect(btn("精确查找")).to_have_attribute("aria-pressed", "true")
    # Same resolved tree may reuse the failed read. Change the actual term set.
    choose("逆光")
    expect(count()).to_have_text("当前符合 4 张")
    expect(name()).to_have_value("角色动作参考")
    snap("19-read-again")
    key("Backspace")
    expect(count()).to_have_text("当前符合 8 张")
    fault("preview", "hold")
    choose("夜景")
    expect(count()).to_contain_text("…")
    btn("取消").click()
    close()
    release("preview")
    new()
    expect(name()).to_have_value("")
    expect(chip()).to_have_count(0)
    expect(btn("新建")).to_be_disabled()
    btn("取消").click()
    close()
    record("reads")


def more_entries():
    start(1000, 620)
    enter_library()
    p.locator('[data-folder-id="S1"]').first.click(button="right")
    item("新建智能文件夹…").click()
    expect(role("radio", "仅「逆光习作」内")).to_have_attribute("aria-checked", "true")
    card(0).wait_for()
    choose("千夏", 1)
    expect(count()).to_have_text("当前符合 4 张")
    expect(chip()).to_contain_text("作者：千夏")
    btn("取消").click()
    close()
    assert js("lab.saved.length") == 1
    box = role("combobox", "查找参考图")
    box.fill("千夏")
    rows().nth(1).click()
    trace_focus()
    btn("存为智能文件夹").click()
    item("存为智能文件夹…").click()
    expect(count()).to_have_text("当前符合 8 张")
    expect(chip()).to_contain_text("作者：千夏")
    wait(800)
    focus_probe("direct")
    try_typing("direct")
    # Reopen a fresh draft to keep the focus probe out of the two-item query.
    btn("取消").click()
    close()
    btn("存为智能文件夹").click()
    item("存为智能文件夹…").click()
    expect(count()).to_have_text("当前符合 8 张")
    field().fill("千夏")
    expect(rows()).to_have_count(3)
    key("ArrowDown")
    key("ArrowDown")
    key("Alt+Enter")
    expect(chip()).to_have_count(1)
    expect(count()).to_have_text("当前符合 13 张")
    snap("20-two-any")
    btn("保存").click()
    close()
    assert current_ids() == [["art", "char"]]
    record("more_entries")


def trace_focus():
    js("""() => {
        const start=performance.now();
        window.focusLog=[];
        document.addEventListener('focusin', ({target}) => {
            focusLog.push({ms:Math.round(performance.now()-start), node:target.tagName,
                label:target.getAttribute('aria-label'), css:target.className,
                inside:!!target.closest('.smart-folder-dialog')});
        }, true);
    }""")


def focus_probe(entry):
    state = js("""() => {const a=document.activeElement;return {
        tag:a.tagName, name:a.getAttribute('aria-label'), css:a.className,
        inside:!!a.closest('.smart-folder-dialog'),selected:a.value?.slice(a.selectionStart,a.selectionEnd)}}""")
    log("settled focus", entry, state)
    evidence.append(dict(entry=entry, focus=state, sequence=js("focusLog")))


def try_typing(entry):
    old = name().input_value()
    key("q")
    wait(150)
    log("key q", entry, old, name().input_value())
    if name().input_value() != old:
        name().fill(old)


def common_states():
    # Same two libraries. L2 is connected with no images.
    start(640, 480)
    fault("smart_folder_common_tags", "hold")
    btn("工作参考 的操作").first.click()
    item("新建智能文件夹…").click()
    expect(field()).to_be_focused()
    expect(card(0)).to_have_count(0)
    snap("21-common-loading")
    release("smart_folder_common_tags")
    card(0).wait_for()
    fault("smart_folder_common_tags", "fail")
    btn("精确查找").click()
    expect(card(0)).to_have_count(0)
    snap("22-common-failed")
    btn("精确查找").click()
    card(0).wait_for()
    key("Escape")
    close()
    btn("私人收藏 的操作").first.press("Enter")
    item("新建智能文件夹…").click()
    expect(dialog().locator(".smart-folder-outcome[data-none]")).to_have_count(1)
    expect(btn("新建")).to_be_disabled()
    snap("23-common-empty")
    key("Escape")
    close()
    record("common_states")


def isolated_empty():
    # Start without the error notification left over from the previous library.
    start(640, 480)
    btn("私人收藏 的操作").first.click()
    item("新建智能文件夹…").click()
    expect(dialog().locator(".smart-folder-outcome[data-none]")).to_have_count(1)
    expect(btn("新建")).to_be_disabled()
    expect(p.locator(".k-toast")).to_have_count(0)
    snap("23b-empty-clean", True)
    key("Escape")
    close()
    record("isolated_empty")


def english():
    start(640, 480, "dark", "en")
    btn("Actions for 工作参考").first.click()
    item("New smart folder…").click()
    card(0).wait_for()
    expect(field()).to_be_focused()
    snap("24-en", True)
    if stage == "after":
        # A two-character name must not split at the end of an English prefix.
        lines = card(2).locator(".smart-folder-tag-name").evaluate("""node => {
            const text = node.firstChild;
            const range = document.createRange();
            range.setStart(text, text.length-2);
            range.setEnd(text, text.length);
            return new Set([...range.getClientRects()].map(rect => rect.y)).size;
        }""")
        assert lines == 1, ("千夏 split across lines", lines)
        btn("Character: 千夏 8 images").click()
    else:
        card(2).click()
    expect(count()).to_have_text("8 images match now")
    assert input_ids() == [["char"]]
    key("Escape")
    close()
    record("english")


def run():
    global stage, output, evidence
    stage = sys.argv[1]
    assert stage in ("before", "after", "trial-all", "trial-paired", "before-empty")
    output = Path(sys.argv[2]) if len(sys.argv) > 2 else here / "replay" / stage
    source = Path("src/library/SmartFolderOutcome.tsx")
    baseline = "41a40afc7d9dd808114535515678c30e6657e065"
    css = Path("src/library/smart-folder-dialog.css")

    def original(f):
        return subprocess.check_output(["git", "show", baseline + ":" + str(f)])

    def digest(data):
        return hashlib.sha256(data).hexdigest()

    old_component = digest(original(source))
    old_style = digest(original(css))
    final_component = "c015c9202f483fb2256eda73c9a850d5a5c582ea806382c2b447a5657d7d148d"
    final_style = "a826fbfd4b115c210d971c0b29ff7770fe5b3f8ec4770a887adb2f3fc382da90"
    all_labels = "5f4b7efae74a52e12b9a56dd335f98d62fd07f96c05aa16d72460b7f6036b379"
    expected = {
        "before": (old_component, old_style),
        "before-empty": (old_component, old_style),
        "after": (final_component, final_style),
        "trial-all": (all_labels, old_style),
        "trial-paired": (final_component, old_style),
    }
    observed = (digest(source.read_bytes()), digest(css.read_bytes()))
    assert observed == expected[stage], (stage, observed)
    evidence = []
    log("source", stage, *observed)
    log("fixture", digest((here / "fixture.js").read_bytes()))
    output.mkdir(parents=True, exist_ok=False)
    log("port", port)
    try:
        flows = (desktop, group, narrow, reads, more_entries, common_states, english)
        if stage == "before-empty":
            flows = (isolated_empty,)
        if stage == "trial-all":
            flows = (desktop, narrow)
        if stage == "trial-paired":
            flows = (english,)
        with session():
            for flow in flows:
                log("flow", flow.__name__)
                flow()
        assert not [e for e in events if e[0] in ("pageerror", "http") or e[:2] == ["console", "error"]]
        log("PASS", stage)
    finally:
        (output / "events.json").write_text(json.dumps(events, ensure_ascii=False, indent=2))
        (output / "evidence.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    run()
