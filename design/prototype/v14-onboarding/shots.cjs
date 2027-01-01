// 重拍说明文档里的全部截图（2x，WebP）。先开着开发服务器，再运行：node design/prototype/v14-onboarding/shots.cjs [名字里的一段]
const { chromium } = require("playwright");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const OUT = join(__dirname, "../../../docs/prototypes/v14-onboarding/shots");
const HOME = "http://127.0.0.1:1434/design/prototype/v14-onboarding/";
const wide = { width: 1280, height: 800 };
const small = { width: 640, height: 480 };
const SHOTS = [
  ["01-open", "open"],
  ["02-place", "place"],
  ["03-place-removable", "place-usb"],
  ["04-gather", "gather"],
  ["05-gather-importing", "gather-mid"],
  ["06-gather-done", "gather-done"],
  ["07-find", "find"],
  ["08-find-done", "find-done"],
  ["09-save", "save"],
  ["10-save-done", "save-done"],
  ["11-pin", "pin"],
  ["12-pin-done", "pin-done"],
  ["13-snap", "snap"],
  ["14-snap-frame", "snap-mid"],
  ["15-snap-done", "snap-done"],
  ["16-stay", "stay"],
  ["17-stay-off", "stay-off"],
  ["18-stay-record-key", "stay-mid"],
  ["19-done", "done"],
  ["20-skipped", "app"],
  ["21-skipped-no-library", "app-empty"],
  ["22-settings", "app-settings"],
  ["23-again-index", "index"],
  ["24-again-chapter", "pin&single"],
  ["25-upgraded", "app-upgraded"],
  ["26-first-close", "close"],
  ["30-dark-open", "open&theme=dark"],
  ["31-dark-find", "find&theme=dark"],
  ["32-dark-stay", "stay&theme=dark"],
  ["33-dark-done", "done&theme=dark"],
  ["40-small-open", "open", small],
  ["41-small-place", "place", small],
  ["42-small-find", "find", small],
  ["43-small-stay", "stay", small],
];
/** 动起来才看得到的两刻：上色画到一半，图正从图库飞到画布旁。 */
const MOMENTS = [
  ["50-motion-painting", "find", async (page) => {
    await page.click('[data-target="tag-猫"]');
    await page.waitForTimeout(700);
    await page.click('[data-target="tag-看书"]');
    await page.waitForTimeout(450);
  }],
  ["51-motion-demo", "pin", async (page) => {
    await page.getByRole("button", { name: "看演示" }).click();
    await page.waitForTimeout(1350);
  }],
];

(async () => {
  mkdirSync(OUT, { recursive: true });
  const only = process.argv[2] ?? "";
  const browser = await chromium.launch();
  const jobs = [...SHOTS, ...MOMENTS].filter(([name]) => name.includes(only));
  const work = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [name, at, extra] = job;
      const moving = typeof extra === "function";
      const page = await browser.newPage({ viewport: moving || !extra ? wide : extra, deviceScaleFactor: 2 });
      page.on("pageerror", (error) => console.log(name, error.message));
      await page.goto(`${HOME}?at=${at}${moving ? "" : "&still"}`);
      await page.waitForSelector(at.startsWith("app") ? ".app-main" : ".g", { state: "attached" });
      await page.waitForTimeout(at === "app-settings" ? 3500 : 2200);
      if (moving) await extra(page);
      const png = (await page.screenshot()).toString("base64");
      const webp = await page.evaluate(async (data) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        canvas.getContext("2d").drawImage(bitmap, 0, 0);
        const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.9 })).arrayBuffer());
        let text = "";
        for (let index = 0; index < bytes.length; index += 8192) text += String.fromCharCode(...bytes.subarray(index, index + 8192));
        return btoa(text);
      }, png);
      writeFileSync(join(OUT, `${name}.webp`), Buffer.from(webp, "base64"));
      await page.close();
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  await browser.close();
})();
