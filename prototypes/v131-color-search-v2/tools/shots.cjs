// 出图：node tools/shots.cjs [01 03 …]，写进 shots/，两倍精度。
// 顺带检查：字体到位、没有报错、文字没有被容器截断、浮层没有伸出窗口。
const { chromium } = require("playwright");
const path = require("node:path");
const root = path.join(__dirname, "..");
const NAMES = { "01": "v2-day", "02": "v2-night", "03": "picker-detail", "04": "color-card-feel", "05": "viewer-eyedropper", "06": "narrow-640", "07": "v1-vs-v2-diff" };
/** 主视角直接拍整个窗口，别的由 boards.html 拼。 */
const WINDOW = { "01": "", "02": "&theme=dark" };
const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(NAMES);

/** 在每一格里跑：找被截断的文字与伸出去的浮层。 */
const inspect = () => {
  const bad = [];
  const loaded = new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replaceAll('"', "")));
  // 色卡特写平时只有数字，不会去载中文字体
  for (const name of location.search.includes("part=card") ? ["Kinshoko Inter"] : ["Kinshoko Inter", "Kinshoko Han"]) if (!loaded.has(name)) bad.push(`字体没有载入：${name}`);
  const seen = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getClientRects().length;
  for (const el of document.querySelectorAll("#app *")) {
    if (el.children.length && ![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    if (!el.textContent.trim() || !seen(el)) continue;
    const r = el.getBoundingClientRect();
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible") bad.push(`截断：${el.className} ${el.textContent.trim().slice(0, 16)}`);
    if (r.right > innerWidth + 1) bad.push(`伸出右边：${el.className} ${el.textContent.trim().slice(0, 16)}`);
  }
  for (const el of document.querySelectorAll(".dot-tip, .say, .pick-card, .search, .strip, .ruler-panel")) {
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth || r.bottom > innerHeight || r.left < 0) bad.push(`浮层出界：${el.className}`);
  }
  return bad;
};

(async () => {
  const browser = await chromium.launch();
  let failed = false;
  await Promise.all(
    want.map(async (id) => {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const single = WINDOW[id];
      if (single !== undefined) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`file://${root}/index.html?embed${single}`);
      } else {
        await page.goto(`file://${root}/boards.html?b=${id}`);
        // 视口外的 iframe 不画，先把视口撑到整张拼版那么大
        await page.setViewportSize(await page.evaluate(() => ({ width: document.body.scrollWidth, height: document.body.scrollHeight })));
      }
      for (const frame of single === undefined ? page.frames().slice(1) : page.frames()) {
        await frame.waitForSelector("html[data-ready]", { timeout: 60000 });
        await frame.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
        for (const line of await frame.evaluate(inspect)) errors.push(`${new URL(frame.url()).search}　${line}`);
      }
      await page.waitForTimeout(1500);
      await (single === undefined ? page.locator("main") : page).screenshot({ path: path.join(root, "shots", `${id}-${NAMES[id]}.png`) });
      if (errors.length) failed = true;
      console.log(`${id} ${NAMES[id]}${errors.length ? `\n  ${[...new Set(errors)].map(decodeURIComponent).join("\n  ")}` : "　没有发现问题"}`);
      await page.close();
    }),
  );
  await browser.close();
  process.exitCode = failed ? 1 : 0;
})();
