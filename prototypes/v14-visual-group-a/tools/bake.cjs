// 把样图画出来：node bake.cjs [图名…]。只依赖环境里的 Playwright。
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
(async () => {
  const names = process.argv.slice(2);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.setContent("<body></body>");
  for (const f of ["paint.js", "scenes.js"]) await page.addScriptTag({ path: path.join(__dirname, f) });
  const all = await page.evaluate(() => Object.keys(window.Scenes));
  for (const name of names.length ? names : all) {
    const t = Date.now();
    const url = await page.evaluate(async (n) => {
      const s = window.Scenes[n];
      const c = window.Paint.layer(s.w, s.h);
      s.paint(c, s.w, s.h, window.Paint.rng(s.seed));
      const blob = await c.canvas.convertToBlob({ type: "image/webp", quality: 0.88 });
      return new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); });
    }, name);
    fs.writeFileSync(path.join(__dirname, "../art", `${name}.webp`), Buffer.from(url.split(",")[1], "base64"));
    console.log(name, Date.now() - t, "ms");
  }
  await browser.close();
})();
