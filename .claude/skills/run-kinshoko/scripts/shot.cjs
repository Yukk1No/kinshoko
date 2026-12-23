// 给样本后端上的界面截一张图：node shot.cjs <输出.png> [查询参数] [依次点击的按钮名…]
// 要先开着 SKILL.md 里的 vite 服务器。用环境里已有的 Playwright（云端会话自带），不列进 package.json。
const { chromium } = require("playwright");

const [out, query = "", ...clicks] = process.argv.slice(2);
if (!out) {
  console.error('usage: node shot.cjs <out.png> ["theme=dark&inspector=1"] [button name ...]');
  process.exit(2);
}

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", (error) => console.log("page error:", error.message));
    page.on("console", (message) => {
      if (!["error", "warning"].includes(message.type())) return;
      console.log(`${message.type()}:`, message.text());
    });
    await page.goto(
      `http://127.0.0.1:1431/design/prototype/main-window-material/?variant=now&deep&bar=0${query ? `&${query}` : ""}`,
    );
    await page.locator("#root button").first().waitFor();
    await page.waitForLoadState("networkidle");
    for (const name of clicks) {
      await page.getByRole("button", { name, exact: true }).first().click({ timeout: 5000 });
      await page.waitForTimeout(600);
    }
    await page.waitForTimeout(600);
    await page.screenshot({ path: out });
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
