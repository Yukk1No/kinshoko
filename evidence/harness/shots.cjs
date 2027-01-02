// 逐步截图：node evidence/harness/shots.cjs <段名> [输出目录]。段与段互不依赖，可以同时跑。
const { join } = require("node:path");
const { open, chromium } = require("./drive.cjs");
const out = process.argv[3] ?? join(__dirname, "../shots");
const SCALE = Number(process.env.SCALE ?? 2);
const capture = (t) => t.page.frameLocator("iframe[title=capture]");
const begin = async (t) => { await t.ready(); await t.app.getByRole("button", { name: /开始教程|Start tutorial/ }).click(); };
const pinOf = (t, at = 0) => t.page.locator(".d-pin").nth(at);
const movePin = async (t, at, to) => {
  const box = await pinOf(t, at).boundingBox();
  await t.drag([box.x + box.width / 2, box.y + 40], [to[0] + box.width / 2, to[1] + 40]);
};
/** 滚轮缩小再拖到图库窗口右边，画的旁边。 */
const placePin = async (t) => {
  const box = await pinOf(t).boundingBox();
  await t.page.mouse.move(box.x + box.width / 2, box.y + 60);
  for (let i = 0; i < 40 && (await pinOf(t).boundingBox()).width > 300; i++) { await t.page.mouse.wheel(0, 120); await t.wait(40); }
  await movePin(t, 0, [1150, 470]);
  await t.page.mouse.move(700, 790);
};
/** 等启动画面散开。 */
const opened = async (t, name) => { await t.app.getByRole("button", { name }).waitFor(); await t.app.locator(".startup-splash").first().waitFor({ state: "detached" }); await t.wait(500); };
const frame = async (t, from, to) => { await t.wait(700); await t.drag(from, to); await t.wait(300); };

const SECTIONS = {
  /** 从第一次打开到结束，用画师自己的图，每一步一张。 */
  async main(b) {
    const t = await open(b, { scale: SCALE, out });
    const { app, page } = t;
    await opened(t, "开始教程");
    await t.shot("01-first-open", 1500);
    await begin(t); await t.says("先放几张图"); await t.shot("02-add");
    await app.locator(".k-import").first().click(); await t.says("选“图片”"); await t.shot("03-add-menu");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), app.locator("[role=menuitem]").first().click()]);
    await chooser.setFiles(t.own()); await t.says("开始导入"); await t.shot("04-add-confirm");
    await app.getByRole("button", { name: "开始导入" }).click(); await t.says("正在导入"); await t.shot("05-add-busy", 250);
    await t.says("点调色盘"); await t.shot("06-find");
    await app.locator(".color-btn").click(); await t.says("试试"); await t.shot("07-find-color");
    await app.locator(".preset:not([data-none])").first().click(); await t.says("选一张"); await t.shot("08-pin-pick");
    await app.locator(".wall .card").first().click(); await t.says("按 P"); await t.shot("09-pin-key");
    await page.keyboard.press("p"); await t.says("拖到画旁边"); await t.shot("10-pin-move");
    await placePin(t); await t.says("框一块屏幕"); await t.shot("11-screenshot");
    await page.keyboard.press("F1"); await frame(t, [400, 318], [610, 446]); await t.shot("12-screenshot-frame", 400);
    await capture(t).locator('button[aria-label*="钉"]').first().click(); await t.says("关闭后留在右下角"); await t.shot("13-stay-settings");
    await t.button("选好了"); await t.says("点右上角的"); await t.shot("14-stay-close");
    await app.locator(".k-win-btn.is-close").click(); await t.says("再把图库打开"); await t.shot("15-stay-closed");
    await page.click(".d-traybtn"); await t.shot("16-stay-tray");
    await page.click(".d-trayicon"); await t.says("五步都会了"); await t.shot("17-end", 2600);
    await t.button("完成"); await t.shot("18-after");
    return t;
  },
  /** 走错和抢先做。 */
  async wrong(b) {
    const t = await open(b, { scale: SCALE, out, query: "?at=find" });
    const { app, page } = t;
    await t.says("点调色盘");
    const input = app.locator(".search-field input").first();
    await input.fill("dragon"); await t.says("按回车"); await t.shot("20-find-typed");
    await input.press("Enter"); await t.says("没有找到"); await t.shot("21-find-none");
    await app.locator(".k-btn", { hasText: "清除条件" }).click(); await t.says("点调色盘"); await t.wait(1500);
    await app.locator(".wall .card").nth(2).dblclick(); await t.says("按 P"); await t.shot("22-viewer-also-works", 1500);
    await page.keyboard.press("Escape"); await t.wait(900);
    await app.locator(".wall .card").nth(1).click(); await t.says("按 P");
    await app.locator(".wall .card").nth(1).press("o"); await t.says("刚才按的是"); await t.shot("23-wrong-key");
    await app.locator(".wall .card").nth(1).press("p"); await t.says("拖到画旁边"); await t.shot("24-pinned-before-finding");
    const box = await pinOf(t).boundingBox();
    await page.mouse.click(box.x + 60, box.y + 60); await page.keyboard.press("Escape");
    await t.strip.getByText("刚才把钉图关掉了").waitFor(); await t.shot("25-pin-closed");
    await app.locator(".wall .card").nth(1).press("p"); await t.says("拖到画旁边"); await t.button("放这里就行"); await t.says("框一块屏幕");
    await page.keyboard.press("F1"); await t.wait(700); await page.keyboard.press("Escape"); await t.says("刚才取消了截图"); await t.shot("26-screenshot-canceled");
    await page.keyboard.press("F1"); await frame(t, [250, 250], [480, 420]);
    await capture(t).locator('button[aria-label*="复制"]').first().click(); await t.says("刚才点的是复制"); await t.shot("27-screenshot-copied");
    return t;
  },
  /** 走开、关窗、中途退出再回来。 */
  async back(b) {
    const t = await open(b, { scale: SCALE, out, query: "?at=find" });
    const { app, page } = t;
    await t.says("点调色盘");
    await app.locator(".rail-foot .rail-btn").last().click(); await t.says("关掉这个窗口"); await t.shot("30-away-settings");
    await t.button("带我回去"); await t.says("点调色盘");
    await app.locator(".k-win-btn.is-close").click(); await t.says("先把图库打开"); await t.shot("31-closed-midway");
    await page.reload(); await t.says("接着上次的做"); await t.shot("32-resume-next-launch", 2200);
    await t.button("跳过这步"); await t.says("选一张"); await t.shot("33-step-skipped");
    await t.button("收起教程"); await app.getByText("教程收起来了").waitFor(); await t.shot("34-closed-early");
    return t;
  },
  /** 跳过教程、老用户、设置。 */
  async settings(b) {
    const t = await open(b, { scale: SCALE, out });
    const { app } = t;
    await t.ready(); await app.getByRole("button", { name: "跳过教程" }).click(); await t.shot("40-skipped", 1500);
    await app.locator(".rail-foot .rail-btn").last().click(); await app.getByText("新手教程").first().waitFor(); await t.shot("41-settings-general");
    await app.locator(".k-set-row", { hasText: "新手教程" }).getByRole("button").first().click(); await t.shot("42-settings-guide");
    const scroll = (to) => app.locator("body").evaluate((_, to) => { const view = [...document.querySelectorAll(".k-dialog *")].filter((one) => one.contains(document.querySelector(".guide-credits")) && /auto|scroll/.test(getComputedStyle(one).overflowY) && one.scrollHeight > one.clientHeight).at(-1); view.scrollTop = to; }, to);
    await scroll(430); await t.shot("43-settings-features"); await scroll(900); await t.shot("43b-settings-features-more"); await scroll(9999); await t.shot("44-settings-credits"); await scroll(0);
    await app.getByRole("button", { name: "练一次：截图" }).click(); await t.says("框一块屏幕"); await t.shot("45-practise-one");
    await t.page.keyboard.press("F1"); await frame(t, [400, 318], [610, 446]);
    await capture(t).locator('button[aria-label*="钉"]').first().click(); await t.says("这步会了"); await t.shot("46-practised");
    const old = await open(b, { scale: SCALE, out, query: "?at=old" });
    await old.ready(); await old.app.locator(".wall .card").first().waitFor(); await old.shot("47-upgraded-user-sees-nothing", 2500);
    return t;
  },
  /** 示例图，夜间。 */
  async night(b) {
    const t = await open(b, { scale: SCALE, out, query: "?fresh&theme=dark", dark: true });
    const { app, page } = t;
    await opened(t, "开始教程"); await t.shot("50-night-first-open", 1500);
    await begin(t); await t.says("先放几张图"); await t.button("用示例图"); await t.says("示例图放好了"); await t.shot("51-night-samples", 1500);
    await app.locator(".color-btn").click(); await t.says("试试"); await t.shot("52-night-find-color");
    await app.locator(".preset:not([data-none])").first().click(); await t.says("选一张");
    await app.locator(".wall .card").first().click(); await t.says("按 P"); await page.keyboard.press("p"); await t.says("拖到画旁边");
    await placePin(t); await t.says("框一块屏幕");
    await page.keyboard.press("F1"); await frame(t, [400, 318], [610, 446]);
    await capture(t).locator('button[aria-label*="钉"]').first().click(); await t.says("关闭后留在右下角"); await t.shot("53-night-stay-settings");
    await t.strip.getByRole("switch").first().click(); await t.says("关掉就退出"); await t.button("选好了"); await t.says("以后点"); await t.shot("54-night-quits-on-close");
    return t;
  },
  async english(b) {
    const t = await open(b, { scale: SCALE, out, query: "?fresh&lang=en" });
    const { app, page } = t;
    await opened(t, "Start tutorial"); await t.shot("60-english-first-open", 1500);
    await begin(t); await t.says("Add a few pictures"); await t.button("Use samples"); await t.says("Samples are in"); await t.shot("61-english-find", 1500);
    await app.locator(".wall .card").nth(1).click(); await t.says("Press P"); await page.keyboard.press("p"); await t.says("next to your canvas"); await t.shot("62-english-pin");
    await placePin(t); await t.says("frame part"); await t.button("Skip this"); await t.says("Keep running"); await t.shot("63-english-stay-settings");
    await t.button("Done"); await t.says("Click ×"); await t.shot("64-english-close");
    await app.locator(".rail-foot .rail-btn").last().click(); await app.locator(".k-set-row", { hasText: "Tutorial" }).getByRole("button").first().click(); await t.shot("65-english-settings-guide");
    return t;
  },
  /** 最小的窗口（640 × 480），和 1366 × 768 在 125% 缩放下的屏幕：教程条只有 62 高。 */
  async small(b) {
    const t = await open(b, { scale: SCALE, out, size: { width: 1092, height: 614 } });
    const { app, page } = t;
    await opened(t, "开始教程"); await t.shot("70-short-screen-first-open", 1500);
    await begin(t); await t.says("先放几张图"); await t.shot("71-short-screen-add");
    await t.button("用示例图"); await t.says("点调色盘"); await t.button("跳过这步"); await t.button("跳过这步"); await t.button("跳过这步"); await t.says("关闭后留在右下角"); await t.shot("72-short-screen-stay-settings");
    await page.evaluate(() => window.__guideHost.world.change((draft) => void (draft.frame = { x: 20, y: 0, w: 640, h: 480 })));
    await t.button("选好了"); await t.shot("73-smallest-window");
    const s = await open(b, { scale: SCALE, out, size: { width: 720, height: 614 } });
    await opened(s, "开始教程"); await s.shot("74-smallest-window-first-open", 1500);
    return t;
  },
};
(async () => {
  const names = (process.argv[2] ?? Object.keys(SECTIONS).join()).split(",");
  const b = await chromium.launch();
  for (const name of names) {
    try {
      const t = await SECTIONS[name](b);
      const bad = t.log.filter((line) => !/favicon|DevTools|ResizeObserver/.test(line));
      console.log(name, "走完", bad.length ? `\n  ${bad.slice(0, 6).join("\n  ")}` : "");
    } catch (error) {
      console.log(name, "失败", String(error).slice(0, 500));
      for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: `/tmp/fail-${name}.png` }).catch(() => {});
      process.exitCode = 1;
    }
  }
  await b.close();
})();
