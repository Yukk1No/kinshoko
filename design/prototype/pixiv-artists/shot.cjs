// 截订阅画师页：node design/prototype/pixiv-artists/shot.cjs <输出.png> [查询参数] [宽x高] [动作…]
// 动作：hover=<CSS 选择器>、click=<选择器>、focus=<选择器>、press=<按键>、type=<文字>、wait=<毫秒>。要先开着 vite.config.ts 的服务器。
const { chromium } = require("playwright");

const [out, query = "", view = "1280x800", ...steps] = process.argv.slice(2);
const [width, height] = view.split("x").map(Number);

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    page.on("pageerror", (error) => console.log("page error:", error.message));
    page.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log(m.text().slice(0, 300)));
    await page.goto(`http://127.0.0.1:1432/design/prototype/pixiv-artists/?${query}`);
    await page.locator(".pw-dir-card").first().waitFor({ timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => [...document.querySelectorAll(".pw-dir-card img")].slice(0, 30).every((i) => i.complete), null, { timeout: 45000 });
    await page.waitForFunction(() => !document.querySelector(".startup-splash"));
    await page.waitForTimeout(500);
    for (const step of steps) {
      const at = step.indexOf("=");
      const [verb, rest] = [step.slice(0, at), step.slice(at + 1)];
      if (verb === "wait") await page.waitForTimeout(Number(rest));
      else if (verb === "press") await page.keyboard.press(rest);
      else if (verb === "type") await page.keyboard.type(rest);
      else await page.locator(rest).first()[verb]({ timeout: 5000 });
      if (verb !== "wait") await page.waitForTimeout(500);
    }
    await page.screenshot({ path: out });
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
