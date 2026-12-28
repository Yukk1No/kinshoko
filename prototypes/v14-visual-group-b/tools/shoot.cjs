// 重拍截图：NODE_PATH=$(npm root -g) node tools/shoot.cjs [编号…]，不写编号就全拍
const path = require("node:path");
const { chromium } = require("playwright");
const { serve } = require("./serve.cjs");
const SHOTS = {
  "01-scheme3-day": "v=3&view=color",
  "02-scheme3-night": "v=3&view=color&theme=dark",
  "03-scheme4-day": "v=4&view=color",
  "04-scheme4-night": "v=4&view=color&theme=dark&rel=any&tol=0.05",
  "05-eyedropper-and-color-card": 5,
  "06-scheme3-image-search-and-drop": 6,
  "07-scheme4-image-search-and-drop": 7,
  "08-narrow-640": 8,
};
(async () => {
  const pick = process.argv.slice(2);
  const { url, close } = await serve();
  const b = await chromium.launch();
  /** 拍一个窗口；clip 只要其中一块，k 是放大倍数。 */
  const win = async (q, w = 1440, h = 900, clip, k = 1) => {
    const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 * k });
    p.on("pageerror", (e) => { console.error(q, e.message); process.exitCode = 1; });
    await p.goto(`${url}?bar=0&still&${q}`);
    await p.waitForSelector("body[data-ready]", { timeout: 60000 });
    if (!(await p.evaluate(() => document.fonts.check('13px "Kinshoko Han"', "图")))) throw new Error("字体没有加载");
    const png = await p.screenshot({ clip });
    await p.close();
    return png;
  };
  const { writeFileSync } = require("node:fs");
  for (const [name, s] of Object.entries(SHOTS).filter(([k]) => !pick.length || pick.includes(k.slice(0, 2)))) {
    const out = path.join(__dirname, `../shots/${name}.png`);
    if (typeof s === "string") writeFileSync(out, await win(s));
    else {
      const p = await b.newPage({ viewport: { width: 2720, height: 1000 }, deviceScaleFactor: 2 });
      await p.goto(url.replace("index.html", `tools/sheet.html?n=${s}`));
      const panes = await p.$$eval(".pane", (l) => l.map((e) => ({ q: e.dataset.q, box: e.dataset.box.split(",").map(Number) })));
      const shot = await Promise.all(panes.map(({ q, box: [w, h, x, y, cw, ch, k] }) => win(q, w, h, { x, y, width: cw, height: ch }, k)));
      for (const [i, png] of shot.entries())
        await p.evaluate(async ([i, src]) => { const m = new Image(); m.src = src; await m.decode(); document.querySelectorAll(".pane")[i].append(m); }, [i, `data:image/png;base64,${png.toString("base64")}`]);
      const { width, height } = await p.locator("body").boundingBox();
      await p.setViewportSize({ width: Math.ceil(width), height: Math.ceil(height) });
      await p.evaluate(() => document.fonts.ready.then(() => new Promise((ok) => setTimeout(ok, 500))));
      await p.screenshot({ path: out });
      await p.close();
    }
    console.log(name);
  }
  await b.close();
  close();
})();
