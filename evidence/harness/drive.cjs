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
  const hint = page.frameLocator(".d-hint");
  const t = {
    context, page, app, hint, log,
    wait: (ms) => page.waitForTimeout(ms),
    shot: async (name, settle = 900) => {
      await page.waitForTimeout(settle);
      if (out) { mkdirSync(out, { recursive: true }); await page.screenshot({ path: join(out, `${name}.jpg`), type: "jpeg", quality: 90 }); }
      const seen = await Promise.race([t.clear(), page.waitForTimeout(1500)]).catch(() => null);
      if (seen && (seen.out || seen.under.length)) console.log("  ", name, JSON.stringify(seen));
    },
    /** 教程说到这一句：卡片、红铅笔旁注或走完的对话框。 */
    says: (text) => app.locator(".guide-card[data-placed], .guide-tag, .guide-end").getByText(text, { exact: false }).first().waitFor(),
    button: (name) => app.locator(".guide-card, .guide-end").getByRole("button", { name, exact: true }).click(),
    /** 教程让打的词，照着打。 */
    word: async () => {
      const line = app.locator(".guide-card h2", { hasText: /“.+”/ });
      await line.waitFor();
      return /“(.+?)”/.exec(await line.textContent())[1];
    },
    search: () => app.locator(".search-field input").first(),
    /** 卡片有没有盖住要点的东西、有没有出边。 */
    clear: () => app.locator("body").evaluate(() => {
      const card = document.querySelector(".guide-card[data-placed]")?.getBoundingClientRect();
      if (!card) return null;
      const under = [...document.querySelectorAll(".topbar button, .topbar input, .rail-btn, .k-popup, .wall .card, .viewer-bar button")].filter((one) => {
        const box = one.getBoundingClientRect();
        return box.width && !one.closest(".guide-card") && box.left < card.right && card.left < box.right && box.top < card.bottom && card.top < box.bottom;
      }).map((one) => one.getAttribute("aria-label") || one.className || one.textContent.trim().slice(0, 12));
      return { card: [card.x, card.y, card.width, card.height].map(Math.round), out: card.left < 0 || card.top < 0 || card.right > innerWidth || card.bottom > innerHeight, under };
    }),
    ready: () => app.locator(".rail-foot").waitFor(),
    /** 画师自己的图：示例图以外的几张，从选图窗口里挑。 */
    own: (ids = ["a52", "a19", "a51", "a40", "a12", "a32", "a35"]) =>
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
