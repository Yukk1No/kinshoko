// 教程卡的每一幕排成一页：node evidence/harness/cards.cjs [输出目录]
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");
const out = process.argv[2] ?? join(__dirname, "../shots");
const base = process.env.URL ?? "http://127.0.0.1:1435/";
const PAGES = [["80-every-card", ""], ["81-every-card-night", "theme=dark"], ["82-every-card-english", "lang=en"]];
(async () => {
  mkdirSync(out, { recursive: true });
  const b = await chromium.launch();
  await Promise.all(PAGES.map(async ([name, query]) => {
    const p = await b.newPage({ viewport: { width: 1256, height: 900 }, deviceScaleFactor: 2 });
    await p.goto(`${base}evidence/harness/cards.html?${query}`);
    await p.waitForSelector(".guide-card"); await p.waitForTimeout(2000);
    const bad = await p.evaluate(() => [...document.querySelectorAll(".guide-card")].flatMap((card) => {
      const cut = [...card.querySelectorAll("h2, p, small, label, button")].filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => `截断：${one.textContent}`);
      return card.offsetHeight > card.parentElement.offsetHeight ? [...cut, `太高 ${card.offsetHeight}：${card.querySelector("h2").textContent}`] : cut;
    }));
    await p.locator("#root > div").screenshot({ path: join(out, `${name}.jpg`), type: "jpeg", quality: 90 });
    console.log(name, bad.length ? bad.join("；") : "没有截断");
  }));
  await b.close();
})();
