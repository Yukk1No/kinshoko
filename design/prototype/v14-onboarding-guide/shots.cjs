// 拍 docs/prototypes/v14-onboarding-guide/shots/ 里的图。先在另一个终端开着原型（start.mjs），再运行：
// node design/prototype/v14-onboarding-guide/shots.cjs [组名…]   组名：main wrong off practice night small；不写就全拍。
// 要能找到 playwright；装在全局时先设 NODE_PATH=$(npm root -g)
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { chromium } = require("playwright");

const OUT = join(__dirname, "../../../docs/prototypes/v14-onboarding-guide/shots");
const URL_ = process.env.URL || "http://127.0.0.1:1435/";
mkdirSync(OUT, { recursive: true });

async function open(browser, query = "", size = { width: 1280, height: 800 }) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, locale: "zh-CN" });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  await page.goto(URL_ + query);
  const app = page.frameLocator(".d-app-page");
  const wait = (ms) => page.waitForTimeout(ms);
  const t = {
    page, app, wait,
    shot: async (name, settle = 1100) => {
      await wait(settle);
      await page.screenshot({ path: join(OUT, `${name}.jpg`), type: "jpeg", quality: 90 });
    },
    bar: (text) => page.locator(".g-bar").getByText(text, { exact: true }).click(),
    /** 三张程序画的图，充当画师自己的图。 */
    own: () =>
      page.evaluate(() =>
        [["蓝山", "#93c0ee", "#435a9a", "#1b2659"], ["夕照", "#ffc089", "#b8534f", "#652650"], ["青山", "#dfeecb", "#7fa765", "#33573f"]].map(([name, sky, far, near]) => {
          const canvas = document.createElement("canvas");
          canvas.width = 960;
          canvas.height = 720;
          const pen = canvas.getContext("2d");
          const shape = (color, points) => {
            pen.fillStyle = color;
            pen.beginPath();
            for (const [x, y] of points) pen.lineTo(x, y);
            pen.fill();
          };
          shape(sky, [[0, 0], [960, 0], [960, 720], [0, 720]]);
          pen.fillStyle = "#fff3c4";
          pen.beginPath();
          pen.arc(610, 220, 105, 0, 7);
          pen.fill();
          shape(far, [[0, 560], [235, 180], [430, 420], [610, 300], [960, 620], [960, 720], [0, 720]]);
          shape(near, [[0, 400], [600, 590], [960, 430], [960, 720], [0, 720]]);
          return { name: `${name}.png`, mimeType: "image/png", data: canvas.toDataURL("image/png").split(",")[1] };
        }),
      ).then((list) => list.map(({ data, ...one }) => ({ ...one, buffer: Buffer.from(data, "base64") }))),
    drag: async (from, to) => {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 8 });
      await page.mouse.up();
    },
    palette: () => app.locator('button[aria-label="按颜色找"]:visible').click(),
    close: () => app.locator('.k-win-btn[aria-label="关闭"]').click(),
    /** 把钉图拖到画旁边。 */
    place: async (to) => {
      const box = await page.locator(".d-pin").first().boundingBox();
      await t.drag([box.x + 60, box.y + 60], to);
    },
    pinShot: () => page.frameLocator("iframe[title=capture]").locator('button[aria-label*="钉"]').first().click(),
    begin: async () => {
      await page.waitForSelector(".g-page.is-open");
      await wait(900);
      await page.click("text=开始");
      await wait(1800);
    },
  };
  return t;
}

const groups = {
  async main(browser) {
    const t = await open(browser);
    const { page, app, wait, shot } = t;
    await page.waitForSelector(".g-page.is-open");
    await shot("01-first-open");
    await page.click("text=开始");
    await shot("02-add", 2400);
    await app.locator(".k-import").click();
    await shot("03-add-menu", 700);
    const files = await t.own();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), app.locator("[role=menuitem]", { hasText: "图片" }).first().click()]);
    await chooser.setFiles(files);
    await shot("05-add-confirm", 1500);
    await app.locator("button", { hasText: "开始导入" }).click();
    await shot("06-find", 2600);
    await t.palette();
    await shot("07-find-palette", 1400);
    await app.locator('.preset[aria-label^="樱粉，"]').click();
    await shot("08-pin-choose", 1700);
    await app.locator(".card").first().click();
    await shot("09-pin-key");
    await page.keyboard.press("p");
    await shot("10-pin-floating");
    await t.close();
    await shot("11-pin-move", 1500);
    await t.place([160, 130]);
    await shot("12-shot", 1300);
    await page.keyboard.press("F1");
    await wait(1100);
    await t.drag([800, 95], [1010, 300]);
    await shot("13-shot-select", 600);
    await t.pinShot();
    await shot("14-call-back", 1500);
    await page.click(".d-traybtn");
    await shot("15-call-back-icon");
    await page.click(".d-trayicon");
    await shot("16-all-done", 1400);
    await t.bar("去画画");
    await shot("17-finish", 1700);
    await page.locator(".g-end").getByText("好了", { exact: true }).click();
    await shot("18-drawing");
  },
  async wrong(browser) {
    const t = await open(browser, "?at=pin");
    const { page, app, wait, shot } = t;
    await wait(3600);
    await app.locator(".card").nth(1).click();
    await wait(600);
    await page.keyboard.press("o");
    await shot("20-wrong-key", 500);
    await app.locator('.rail-btn[aria-label="设置"]').click();
    await shot("21-wrong-page", 2000);
    await t.bar("带我回去");
    await wait(500);
    await app.locator('.k-win-btn[aria-label="最小化"]').click();
    await shot("22-window-away", 1600);
    await page.click('.d-tasks [aria-label="Kinshoko 窗口"]');
    await wait(500);
    await page.reload();
    await shot("23-come-back-later", 5600);
    await page.keyboard.press("p");
    await wait(700);
    await t.close();
    await wait(600);
    await t.place([160, 130]);
    await wait(500);
    await page.keyboard.press("F1");
    await wait(1000);
    await page.keyboard.press("Escape");
    await shot("24-shot-cancelled", 900);
    await page.mouse.move(220, 180);
    await page.keyboard.press("Escape");
    await shot("25-pin-closed-undo", 700);
    // 还没找图就先钉了一张：教程跟着走到钉图；刷新回来还在这一件。
    const a = await open(browser, "?at=find");
    await a.wait(3400);
    await a.app.locator(".card").nth(1).click();
    await a.shot("26-picked-before-finding", 800);
    await a.page.keyboard.press("p");
    await a.shot("27-pinned-before-finding", 900);
    await a.page.reload();
    await a.shot("28-pinned-come-back", 5600);
    // 一张图都没放就跳过。
    const n = await open(browser);
    await n.begin();
    await n.bar("跳过这件");
    await n.shot("29-skipped-no-pictures", 900);
  },
  async off(browser) {
    const t = await open(browser);
    const { page, app, wait, shot } = t;
    await page.waitForSelector(".g-page.is-open");
    await wait(900);
    await page.click("text=跳过教程");
    await shot("30-skipped", 2600);
    await app.locator('.rail-btn[aria-label="设置"]').click();
    await shot("31-settings", 1000);
    await app.locator("button", { hasText: "打开教程" }).click();
    await shot("32-tutorial-list");
    const u = await open(browser, "?at=upgraded");
    await u.shot("33-upgraded-no-popup", 4200);
    await u.app.locator('.rail-btn[aria-label="设置"]').click();
    await u.wait(900);
    await u.app.locator('[role=switch][aria-label="关闭后留在右下角"]').click();
    await u.page.keyboard.press("Escape");
    await u.wait(500);
    await u.close();
    await u.shot("34-closed-quits", 1000);
  },
  async practice(browser) {
    // 从清单里单独练一件：结果留在眼前，不出结束页。
    const t = await open(browser, "?at=done");
    await t.wait(3400);
    await t.app.locator('.rail-btn[aria-label="设置"]').click();
    await t.wait(900);
    await t.app.locator("button", { hasText: "打开教程" }).click();
    await t.wait(900);
    await t.page.click("text=找一张图");
    await t.wait(900);
    await t.palette();
    await t.wait(1200);
    await t.app.locator('.preset[aria-label^="青，"]').click();
    await t.shot("35-practice-find-result", 1500);
  },
  async night(browser) {
    const t = await open(browser, "?theme=dark");
    const { page, app, wait, shot } = t;
    await page.waitForSelector(".g-page.is-open");
    await shot("40-night-first-open");
    await page.click("text=开始");
    await wait(1900);
    await t.bar("手边没图，用示例图");
    await shot("41-night-find", 1900);
    await t.palette();
    await wait(900);
    await app.locator('.preset[aria-label^="肤色，"]').click();
    await wait(1200);
    await app.locator(".card").first().click();
    await shot("42-night-pin-key");
    await page.keyboard.press("p");
    await wait(700);
    await t.close();
    await wait(600);
    await t.place([160, 130]);
    await shot("43-night-shot", 1300);
    await page.keyboard.press("F1");
    await wait(1100);
    await t.drag([800, 95], [1010, 300]);
    await shot("44-night-shot-select", 600);
    await t.pinShot();
    await wait(900);
    await page.click(".d-traybtn");
    await wait(400);
    await page.click(".d-trayicon");
    await wait(900);
    await t.bar("去画画");
    await shot("45-night-finish", 1700);
  },
  async small(browser) {
    // 窗口缩到最小（640 × 480），屏幕照常大。
    const t = await open(browser);
    await t.begin();
    await t.bar("手边没图，用示例图");
    await t.wait(1300);
    const box = await t.page.locator(".d-app").boundingBox();
    await t.drag([box.x + box.width - 2, box.y + box.height - 2], [300, 200]);
    await t.shot("50-min-window-find");
    await t.palette();
    await t.wait(900);
    await t.app.locator(".preset").first().click();
    await t.shot("51-min-window-pin", 1500);
    await t.app.locator('.rail-btn[aria-label="设置"]').click();
    await t.wait(900);
    await t.app.locator("button", { hasText: "打开教程" }).scrollIntoViewIfNeeded();
    await t.shot("52-min-window-settings", 900);
    // 整块屏幕只有 640 × 480。
    const s = await open(browser, "", { width: 640, height: 480 });
    await s.page.waitForSelector(".g-page.is-open");
    await s.shot("53-min-screen-first-open");
    await s.page.click("text=开始");
    await s.wait(1900);
    await s.bar("手边没图，用示例图");
    await s.wait(1300);
    await s.palette();
    await s.wait(900);
    await s.app.locator(".preset").first().click();
    await s.shot("54-min-screen-pin", 1500);
  },
};

(async () => {
  const names = process.argv.slice(2);
  const browser = await chromium.launch();
  for (const name of names.length ? names : Object.keys(groups)) await groups[name](browser);
  await browser.close();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
