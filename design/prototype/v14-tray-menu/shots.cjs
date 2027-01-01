// 出全部 2x 截图：先开 vite（见 README），再 node design/prototype/v14-tray-menu/shots.cjs [名字的一部分]
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

const HOME = "http://127.0.0.1:1435/design/prototype/v14-tray-menu/?review=0&stay";
const OUT = join(__dirname, "../../../docs/prototypes/v14-tray-menu/shots");
const only = process.argv[2] ?? "";
const TMP = mkdtempSync(join(tmpdir(), "tray-shots-"));
const webp = (from, to) =>
  execFileSync("python3", ["-c", "import sys;from PIL import Image;Image.open(sys.argv[1]).convert('RGB').save(sys.argv[2],quality=90,method=4)", from, to]);

const DARK = "&theme=dark&shell=dark";
// 整张桌面：[文件名, 宽, 高, 参数]
const FULL = [
  ["01-桌面-浅色任务栏", 1920, 1080, ""],
  ["02-桌面-深色任务栏-夜间", 1920, 1080, DARK],
  ["03-桌面-任务栏在上", 1440, 810, "&bar=top"],
  ["04-桌面-任务栏在左", 1440, 810, "&bar=left"],
  ["05-桌面-任务栏在右", 1440, 810, `&bar=right${DARK}`],
  ["06-桌面-图标收在溢出面板里", 1440, 810, "&icon=overflow"],
  ["07-桌面-最挤的屏幕", 960, 540, "&screen=960x540&pins=many&news=128"],
  ["08-桌面-两台不同缩放", 1792, 620, "&screen=dual"],
];
// 局部拼图：[文件名, 每行几张, [[标题, 参数, 选做的动作]]]
const hover = (id, wait = 700) => async (page) => { await page.locator(`[data-id="${id}"]`).hover(); await page.waitForTimeout(wait); };
const SHEETS = [
  ["10-指到哪一项就先演一遍", 3, [
    ["平时", ""],
    ["指到“截图”", "", hover("capture")],
    ["指到“钉住剪贴板”", "", hover("clip")],
    ["指到“收起钉图”", "", hover("tuck")],
    ["指到“打开 Kinshoko”", "", hover("open")],
    ["指到“退出”", "", hover("quit")],
  ]],
  ["11-各个状态", 4, [
    ["没有钉图、没有图片、没有新图", "&pins=none&clip=none&news=0"],
    ["钉图已收起", "&pins=tucked"],
    ["已收起，指到“显示钉图”", "&pins=tucked", hover("tuck")],
    ["9 张钉图，快捷键改过", "&pins=many&keys=custom&news=128"],
    ["安全模式开着", "&safe=on", hover("seal", 900)],
    ["安全模式，指到“钉住剪贴板”", "&safe=on", hover("clip")],
    ["退出前正在备份", "&quitting=yes", hover("quit", 900)],
    ["键盘打开", "&key"],
  ]],
  ["12-各个状态-夜间", 4, [
    ["没有钉图、没有图片、没有新图", `&pins=none&clip=none&news=0${DARK}`],
    ["钉图已收起", `&pins=tucked${DARK}`],
    ["指到“收起钉图”", DARK, hover("tuck")],
    ["指到“截图”", DARK, hover("capture")],
    ["安全模式开着", `&safe=on${DARK}`, hover("seal", 900)],
    ["指到“订阅新图”", DARK, hover("news")],
    ["键盘打开", `&key${DARK}`],
    ["英文", `&lang=en${DARK}`],
  ]],
  ["16-两台显示器时的小桌面", 3, [
    ["平时", "&screen=dual"],
    ["指到“钉住剪贴板”", "&screen=dual", hover("clip")],
    ["夜间，指到“收起钉图”", `&screen=dual${DARK}`, hover("tuck")],
  ]],
  ["13-界面日夜与任务栏深浅", 4, [
    ["日间，浅色任务栏", ""],
    ["日间，深色任务栏", "&shell=dark"],
    ["夜间，浅色任务栏", "&theme=dark"],
    ["夜间，深色任务栏", DARK],
  ]],
  ["14-和现状对照", 3, [
    ["现状（仿画，不是真截图）", "&menu=now"],
    ["方案二：原生重排（仿画）", "&menu=native"],
    ["方案一：小桌面", ""],
  ]],
  ["15-翻边", 5, [
    ["任务栏在下", ""],
    ["任务栏在上，整张倒过来", "&bar=top"],
    ["任务栏在左", "&bar=left"],
    ["任务栏在右", "&bar=right"],
    ["图标在“^”里", "&icon=overflow"],
  ]],
];

async function open(browser, w, h, q) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => console.log("页面报错", e.message));
  const key = q.includes("&key") && !q.includes("&keys");
  await page.goto(`${HOME}&open${key ? "=key" : ""}${q}`);
  await page.waitForSelector(".tm[data-ready], .nm");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  return page;
}

async function full(browser, [name, w, h, q]) {
  const page = await open(browser, w, h, q);
  const raw = join(TMP, `${name}.png`);
  await page.screenshot({ path: raw });
  webp(raw, join(OUT, `${name}.webp`));
  await page.close();
  console.log(name);
}

async function sheet(browser, [name, columns, cells]) {
  const shots = await Promise.all(cells.map(async ([title, q, act]) => {
    // 两台显示器的画面按窗口宽度缩放，给足宽度才是原大。
    const [W, H] = q.includes("dual") ? [3584, 1300] : [1440, 810];
    const page = await open(browser, W, H, q);
    if (act) await act(page);
    const b = await page.locator(".tm, .nm").first().boundingBox();
    // 一样大的取景框，把图标和任务栏带进来。
    const [w, h] = [376, 452];
    const x = Math.min(Math.max(0, b.x + b.width / 2 - w / 2), W - w);
    const y = Math.min(Math.max(0, b.y + b.height / 2 - h / 2 + (q.includes("bar=top") ? -24 : 24)), H - h);
    const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
    await page.close();
    return [title, `data:image/png;base64,${png.toString("base64")}`];
  }));
  const page = await browser.newPage({ viewport: { width: columns * 392 + 24, height: 400 }, deviceScaleFactor: 2 });
  await page.goto("http://127.0.0.1:1435/design/prototype/v14-tray-menu/art/CREDITS.md").catch(() => {});
  await page.setContent(`<style>
    @font-face { font-family: Han; src: url("http://127.0.0.1:1435/fonts/SourceHanSansSC-VF.ttf.woff2"); font-weight: 250 900; }
    body { margin: 0; padding: 20px; display: grid; grid-template-columns: repeat(${columns}, 376px); gap: 20px 16px; background: #fff; font: 500 14px/20px Han; color: #2b2747; }
    figure { margin: 0 } figcaption { margin-bottom: 8px } img { display: block; width: 376px; border-radius: 6px }
  </style>${shots.map(([t, src]) => `<figure><figcaption>${t}</figcaption><img src="${src}"></figure>`).join("")}`);
  await page.evaluate(() => document.fonts.load("500 14px Han", "现状"));
  await page.evaluate(() => document.fonts.ready);
  const raw = join(TMP, `${name}.png`);
  await page.screenshot({ path: raw, fullPage: true });
  webp(raw, join(OUT, `${name}.webp`));
  await page.close();
  console.log(name);
}

/** 一段动图：打开，依次指到每一项，收起钉图。实时截的，帧率不高，只看动作的走向。 */
async function motion(browser) {
  const page = await open(browser, 1440, 810, "&x");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  const frames = [];
  const clip = { x: 980, y: 300, width: 460, height: 510 };
  const start = Date.now();
  let on = true;
  const film = (async () => {
    while (on) {
      const at = Date.now() - start;
      const file = join(TMP, `f${String(frames.length).padStart(3, "0")}.png`);
      await page.screenshot({ path: file, clip });
      frames.push([file, at]);
    }
  })();
  const to = async (id, rest = 900) => { await page.locator(`[data-id="${id}"]`).hover(); await page.waitForTimeout(rest); };
  await page.waitForTimeout(300);
  await page.locator(".tb-right .tb-tray").nth(1).click({ button: "right" });
  await page.waitForTimeout(700);
  for (const id of ["capture", "clip", "tuck", "quit", "open"]) await to(id);
  await to("seal", 200);
  await page.locator('[data-id="seal"]').click();
  await page.waitForTimeout(1100);
  await page.locator('[data-id="tuck"]').click();
  await page.waitForTimeout(1200);
  on = false;
  await film;
  execFileSync("python3", ["-c", `
import sys,json
from PIL import Image
fs=json.loads(sys.argv[1]);im=[Image.open(f).convert("RGB") for f,_ in fs]
d=[max(20,b[1]-a[1]) for a,b in zip(fs,fs[1:])]+[800]
im[0].save(sys.argv[2],save_all=True,append_images=im[1:],duration=d,loop=0,quality=80,method=3)`, JSON.stringify(frames), join(OUT, "20-动图.webp")]);
  await page.close();
  console.log(`20-动图 ${frames.length} 帧`);
}

(async () => {
  const browser = await chromium.launch();
  try {
    const jobs = [...FULL.map((s) => [s[0], () => full(browser, s)]), ...SHEETS.map((s) => [s[0], () => sheet(browser, s)])].filter(([n]) => n.includes(only));
    await Promise.all(Array.from({ length: 3 }, async () => { for (let job; (job = jobs.shift()); ) await job[1](); }));
    if ("20-动图".includes(only)) await motion(browser);
  } finally {
    await browser.close();
    rmSync(TMP, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
