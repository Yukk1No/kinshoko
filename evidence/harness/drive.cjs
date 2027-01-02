// 取证脚本共用的手：打开替身桌面，像画师一样点。
const { mkdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");
const catalog = require("./art/catalog.json");
const URL_ = process.env.URL || "http://127.0.0.1:1435/";

async function open(browser, { query = "?fresh", size = { width: 1440, height: 900 }, scale = 2, out, video, dark } = {}) {
  const context = await browser.newContext({
    viewport: size, deviceScaleFactor: scale, locale: "zh-CN", colorScheme: dark ? "dark" : "light",
    ...(video && { recordVideo: { dir: video, size } }),
  });
  const page = await context.newPage();
  const log = [];
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && log.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => log.push("PAGEERROR " + String(e).slice(0, 300)));
  page.setDefaultTimeout(12000);
  await page.goto(URL_ + query);
  const app = page.frameLocator(".d-app-page");
  const strip = page.frameLocator(".d-strip");
  const t = {
    context, page, app, strip, log,
    wait: (ms) => page.waitForTimeout(ms),
    shot: async (name, settle = 900) => {
      await page.waitForTimeout(settle);
      if (out) { mkdirSync(out, { recursive: true }); await page.screenshot({ path: join(out, `${name}.jpg`), type: "jpeg", quality: 90 }); }
    },
    says: (text) => strip.getByText(text, { exact: false }).first().waitFor(),
    button: (name) => strip.getByRole("button", { name, exact: true }).click(),
    ready: () => app.locator(".rail-foot").waitFor(),
    /** 画师自己的图：示例图以外的几张，从选图窗口里挑。 */
    own: (ids = ["a19", "a40", "a12", "a23", "a35", "a50"]) =>
      ids.map((id) => ({ name: catalog.find((one) => one.id === id).name.replace(/\.jpg$/, ".webp"), mimeType: "image/webp", buffer: readFileSync(join(__dirname, "art", `${id}.webp`)) })),
    pick: async (ids) => {
      await app.locator(".k-import").first().click();
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), app.locator("[role=menuitem]").first().click()]);
      await chooser.setFiles(t.own(ids));
    },
    drag: async (from, to, steps = 12) => {
      await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps }); await page.mouse.up();
    },
  };
  return t;
}
module.exports = { open, chromium };
