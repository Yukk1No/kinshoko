// 开发时看一眼：node tools/peek.cjs 输出.png "v=3&view=color" [宽 高 倍数]
const { chromium } = require("playwright");
const { serve } = require("./serve.cjs");
(async () => {
  const [out, query, w = 1440, h = 900, k = 1] = process.argv.slice(2);
  const { url, close } = await serve();
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +k });
  p.on("pageerror", (e) => console.error("页面出错", e.stack));
  p.on("console", (m) => m.type() === "error" && console.error(m.text()));
  await p.goto(`${url}?bar=0&still&${query}`);
  await p.waitForSelector("body[data-ready]", { timeout: 20000 });
  await p.screenshot({ path: out });
  await b.close();
  close();
})();
