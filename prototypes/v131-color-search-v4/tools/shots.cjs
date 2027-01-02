// 出图：node tools/shots.cjs [01 03 …]，写进 shots/，两倍精度。
// 顺带检查：字体到位、没有报错、文字没有被容器截断、浮层没有伸出窗口。
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const NAMES = { "01": "v4-day", "02": "v4-night", "03": "picker-detail", "04": "selection-mark-options", "05": "narrow-640", "06": "v3-vs-v4-diff" };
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
  for (const el of document.querySelectorAll(".ruler-tip, .drop-card, .drop-live, .search, .strip, .ruler-panel")) {
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth || r.bottom > innerHeight || r.left < 0) bad.push(`浮层出界：${el.className}`);
  }
  return bad;
};

/** 每一格单独开一页拍，再放回拼版：内嵌页挤在一张大图里拍，会有没画完的。 */
/** v3 是第三轮的原型，只拍来对照，它自己的问题不算在这里。clip 和 zoom：只拍一小块，按放大后的精度重新画。 */
const shoot = async (browser, query, width, height, errors, v3 = false, clip = null, zoom = 1) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 * zoom });
  page.on("pageerror", (e) => errors.push(`${query}　${e.message}`));
  await page.goto(`file://${v3 ? path.join(root, "../v131-color-search-v3") : root}/index.html?${query}`);
  await page.waitForSelector("html[data-ready]", { timeout: 60000 });
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
  await page.waitForTimeout(500);
  const view = new URLSearchParams(query).get("view");
  if (!v3) for (const line of await page.evaluate(inspect)) errors.push(`${query}　${line}`);
  if (!v3 && view && !(await page.locator(".drop-card, .drop-live").count())) errors.push(`${query}　取色的牌子没有出来`);
  const png = await page.screenshot(clip ? { clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3] } } : {});
  await page.close();
  return png;
};

(async () => {
  const browser = await chromium.launch();
  let failed = false;
  for (const id of want) {
    const errors = [];
    const out = path.join(root, "shots", `${id}-${NAMES[id]}.png`);
    if (WINDOW[id] !== undefined) fs.writeFileSync(out, await shoot(browser, `embed${WINDOW[id]}`, 1440, 900, errors));
    else {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
      await page.route(/index\.html/, (r) => r.abort());
      await page.goto(`file://${root}/boards.html?b=${id}`);
      const frames = await page.$$eval("iframe", (all) => all.map((f) => ({ query: new URL(f.src).search.slice(1), v3: f.src.includes("search-v3/"), w: +f.width, h: +f.height, clip: f.dataset.clip?.split(",").map(Number) ?? null, zoom: +(f.dataset.zoom ?? 1) })));
      const pngs = [];
      for (let i = 0; i < frames.length; i += 6) pngs.push(...(await Promise.all(frames.slice(i, i + 6).map((f) => shoot(browser, f.query, f.w, f.h, errors, f.v3, f.clip, f.zoom)))));
      for (const [i, png] of pngs.entries())
        await page.evaluate(async ([at, src]) => {
          const old = document.querySelectorAll("iframe")[at];
          const box = old.closest(".cut");
          const img = Object.assign(new Image(box?.clientWidth ?? +old.width, box?.clientHeight ?? +old.height), { src });
          await img.decode();
          old.after(img);
          old.hidden = true;
          old.style.display = "none";
        }, [i, `data:image/png;base64,${png.toString("base64")}`]);
      await page.setViewportSize(await page.evaluate(() => ({ width: document.body.scrollWidth, height: document.body.scrollHeight })));
      await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
      await page.locator("main").screenshot({ path: out });
      await page.close();
    }
    if (errors.length) failed = true;
    console.log(`${id} ${NAMES[id]}${errors.length ? `\n  ${[...new Set(errors)].map((e) => decodeURIComponent(e)).join("\n  ")}` : "　没有发现问题"}`);
  }
  await browser.close();
  process.exitCode = failed ? 1 : 0;
})();
