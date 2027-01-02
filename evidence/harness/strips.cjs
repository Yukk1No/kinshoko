// 教程条的每一幕排成一页：node evidence/harness/strips.cjs [输出目录]
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");
const out = process.argv[2] ?? join(__dirname, "../shots");
const base = process.env.URL ?? "http://127.0.0.1:1435/";
const PAGES = [["80-every-strip", ""], ["81-every-strip-night", "theme=dark"], ["82-every-strip-short-screen", "low"], ["83-every-strip-english", "lang=en"]];
(async () => {
  mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  await Promise.all(PAGES.map(async ([name, query]) => {
    const low = query === "low";
    const p = await b.newPage({ viewport: { width: 1316, height: low ? 1270 : 2060 }, deviceScaleFactor: 2 });
    await p.goto(`${base}evidence/harness/strips.html?${query}`);
    await p.waitForSelector(low ? "iframe" : ".guide-strip"); await p.waitForTimeout(low ? 9000 : 2000);
    const cut = [];
    for (const frame of p.frames()) cut.push(...await frame.evaluate(() => [...document.querySelectorAll(".guide-say :is(h1, p, small, label), .guide-note")].filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => one.textContent)));
    await p.screenshot({ path: join(out, `${name}.jpg`), type: "jpeg", quality: 90 });
    console.log(name, cut.length ? `截断：${cut}` : "没有截断");
  }));
  await b.close();
})();
