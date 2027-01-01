// 量菜单的硬规则：整个留在屏幕里、不滚动、不截字，键盘与关闭，安全模式不露图。
// 先开 vite（见 README），再 node design/prototype/v14-tray-menu/check.cjs。一项不过退出码为 1。
const { chromium } = require("playwright");
const HOME = "http://127.0.0.1:1435/design/prototype/v14-tray-menu/?review=0&stay";
let bad = 0;
const say = (ok, name, more = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "通过" : "不过"}  ${name}${more ? `  ${more}` : ""}`);
};

async function positions() {
  const { placeMenu } = await import("./place.ts");
  let count = 0;
  const wrong = [];
  // 物理像素：常见屏幕与缩放，含左边、上边的第二台（坐标为负）。
  const screens = [[1920, 1080, 1], [1920, 1080, 1.25], [1920, 1080, 1.5], [1920, 1080, 2], [2560, 1440, 1.5], [3840, 2160, 2], [3840, 2160, 3], [1366, 768, 1], [1080, 1920, 1]];
  for (const [w, h, scale] of screens)
    for (const [ox, oy] of [[0, 0], [-w, -300], [1920, 400]])
      for (const side of ["bottom", "top", "left", "right"])
        for (const hidden of [false, true])
          for (const menuH of [240, 300, 340]) {
            const bar = 48 * scale;
            const screen = { x: ox, y: oy, w, h };
            const work = hidden ? screen : {
              x: ox + (side === "left" ? bar : 0), y: oy + (side === "top" ? bar : 0),
              w: w - (side === "left" || side === "right" ? bar : 0), h: h - (side === "top" || side === "bottom" ? bar : 0),
            };
            const flat = side === "bottom" || side === "top";
            const [iw, ih] = flat ? [32 * scale, 40 * scale] : [40 * scale, 32 * scale];
            for (let at = 0; at <= (flat ? w - iw : h - ih); at += 24 * scale) {
              const icon = {
                x: flat ? ox + at : side === "left" ? ox + 4 * scale : ox + w - 4 * scale - iw,
                y: flat ? (side === "top" ? oy + 4 * scale : oy + h - 4 * scale - ih) : oy + at,
                w: iw, h: ih,
              };
              const size = { w: 264 * scale, h: menuH * scale };
              const p = placeMenu(icon, screen, work, size, scale);
              count++;
              const inside = p.x >= ox && p.y >= oy && p.x + size.w <= ox + w && p.y + size.h <= oy + h;
              const clear = p.x >= icon.x + icon.w || p.x + size.w <= icon.x || p.y >= icon.y + icon.h || p.y + size.h <= icon.y;
              if (!inside || !clear) wrong.push({ w, h, scale, side, hidden, at, menuH, inside, clear });
            }
          }
  say(!wrong.length, "位置", `${count} 种屏幕、缩放、任务栏与图标位置，都整个留在屏幕里、不盖住图标 ${wrong.length ? JSON.stringify(wrong.slice(0, 3)) : ""}`);
}

const STATES = ["", "&news=0&pins=none&clip=none", "&news=128&keys=custom&quitting=yes", "&pins=tucked&safe=on", "&lang=en", "&lang=en&news=128&keys=custom&pins=none&clip=none", "&pins=many&theme=dark&shell=dark"];
async function layouts(browser) {
  const jobs = [];
  for (const [w, h] of [[1920, 1080], [960, 540]])
    for (const bar of ["bottom", "top", "left", "right"]) for (const icon of ["bar", "overflow"]) for (const s of STATES) jobs.push([w, h, `&bar=${bar}&icon=${icon}${s}`]);
  const total = jobs.length;
  let tallest = 0;
  const wrong = [];
  await Promise.all(Array.from({ length: 6 }, async () => {
    const page = await browser.newPage();
    for (let job; (job = jobs.pop()); ) {
      const [w, h, q] = job;
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`${HOME}&open${q}`);
      await page.waitForSelector(".tm[data-ready]");
      await page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations < 9).map((a) => a.finished.catch(() => {}))]));
      const r = await page.evaluate(() => {
        const el = document.querySelector(".tm");
        const b = el.getBoundingClientRect();
        const cut = [...el.querySelectorAll(".k-label, .tm-kbd, .tm-count")].filter((x) => {
          const r = x.getBoundingClientRect();
          const host = x.closest("button").getBoundingClientRect();
          return x.scrollWidth > x.clientWidth + 1 || r.right > host.right - 4;
        }).map((x) => x.textContent);
        const over = [...el.querySelectorAll(".tm-row > *")].some((x) => x.getBoundingClientRect().right > b.right - 7);
        const scroll = [el, ...el.querySelectorAll("*")].some((x) => /auto|scroll/.test(getComputedStyle(x).overflow));
        return { h: b.height, inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, cut, over, scroll };
      });
      tallest = Math.max(tallest, r.h);
      if (!r.inside || r.cut.length || r.over || r.scroll) wrong.push({ w, h, q, ...r });
    }
  }));
  say(!wrong.length, "排版", `${total} 种状态，1920×1080 与 960×540；最高 ${tallest} px，没有滚动，没有截字 ${wrong.length ? JSON.stringify(wrong.slice(0, 4)) : ""}`);
}

async function keyboard(browser) {
  for (const bar of ["bottom", "top"]) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.goto(`${HOME}&bar=${bar}`);
    const tray = page.locator(".tb-right .tb-tray").nth(1);
    await tray.focus();
    await page.keyboard.press("Shift+F10");
    await page.waitForSelector(".tm[data-ready]");
    const now = () => page.evaluate(() => document.activeElement?.dataset?.id ?? null);
    const first = await now();
    const seen = new Set([first]);
    for (let i = 0; i < 6; i++) { await page.keyboard.press("ArrowRight"); seen.add(await now()); }
    say(first === "capture" && seen.size === 7, `键盘（任务栏在${bar === "top" ? "上" : "下"}）`, `先落在“截图”，方向键走到全部 ${seen.size} 项`);
    await page.keyboard.press("Home");
    const home = await now();
    await page.keyboard.press("ArrowDown");
    say(home === (bar === "top" ? "capture" : "open") && (await now()) === (bar === "top" ? "tuck" : "news"), "次序照看到的上下走", `Home 到 ${home}，再向下到 ${await now()}`);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".tm", { state: "detached" });
    say(true, "Esc 关掉");
    await tray.focus();
    await page.keyboard.press("Shift+F10");
    await page.waitForSelector(".tm[data-ready]");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".shooting");
    say((await page.locator(".tm").count()) === 0, "回车选中", "菜单先收起，再开始截图");
    await page.close();
  }
}

async function pointer(browser) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto(HOME);
  const tray = page.locator(".tb-right .tb-tray").nth(1);
  const openIt = async () => { await page.waitForTimeout(450); await tray.click({ button: "right" }); await page.waitForSelector(".tm[data-ready]"); };
  const gone = () => page.waitForSelector(".tm", { state: "detached" }).then(() => true);
  await openIt();
  say((await page.evaluate(() => document.activeElement?.className)) === "tm", "鼠标打开时没有哪一项先亮着");
  await page.mouse.click(600, 400);
  say(await gone(), "点别处关掉");
  await openIt();
  await tray.click({ button: "right" });
  await page.waitForTimeout(300);
  say((await page.locator(".tm").count()) === 0, "再按一次右键关掉，不重新打开");
  await openIt();
  await page.locator('[data-id="seal"]').click();
  await page.waitForTimeout(700);
  const urls = await page.evaluate(() => [...document.querySelectorAll(".tm *")].map((x) => getComputedStyle(x).backgroundImage).join(" "));
  say((await page.locator(".tm").count()) === 1 && !/pin-spell|a26/.test(urls), "安全模式", "切换后菜单不收；范围内的钉图和剪贴板图都不在菜单里");
  await page.locator('[data-id="tuck"]').click();
  await gone();
  await openIt();
  say((await page.locator('[data-id="tuck"] .k-label').textContent()) === "显示钉图", "收起后换成“显示钉图”");
  await page.locator('[data-id="quit"]').click();
  await gone();
  await page.waitForTimeout(200);
  say((await page.locator(".pin").count()) === 0 && (await page.locator(".tb-right .tray-icon").count()) === 0, "退出", "钉图和图标都没了");
  await page.close();

  // 右键到这一帧画出来，只量页面自己，不含窗口的显示。
  const timed = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await timed.goto(HOME);
  await timed.waitForTimeout(500);
  const ms = [];
  for (let i = 0; i < 12; i++) {
    ms.push(await timed.evaluate(() => new Promise((done) => {
      const el = document.querySelectorAll(".tb-right .tb-tray")[1];
      const t = performance.now();
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => done(performance.now() - t); c.port2.postMessage(0); });
    })));
    await timed.keyboard.press("Escape");
    await timed.waitForTimeout(500);
  }
  ms.sort((a, b) => a - b);
  console.log(`参考  页面里从右键到画出来：中位 ${ms[6].toFixed(1)} ms，最慢 ${ms[11].toFixed(1)} ms（云端 Linux Chromium，不含建窗与显示窗口）`);
}

(async () => {
  const launched = await chromium.launch();
  const browser = {
    newPage: async (options) => {
      const page = await launched.newPage(options);
      page.setDefaultTimeout(8000);
      page.on("pageerror", (error) => say(false, "页面报错", error.message));
      return page;
    },
    close: () => launched.close(),
  };
  try {
    await positions();
    await Promise.all([layouts(browser), keyboard(browser)]);
    // 单独量：里面有计时。
    await pointer(browser);
  } finally {
    await browser.close();
  }
  process.exitCode = bad ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
