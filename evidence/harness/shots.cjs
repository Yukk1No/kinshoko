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
/** 框住墙上第二张图的一块：钉出来有东西看。 */
const onPicture = async (t) => { const box = await t.app.locator(".wall .card").nth(1).boundingBox(); return [[box.x + 12, box.y + 30], [box.x + box.width - 12, box.y + 30 + Math.min(150, box.height - 50)]]; };
/** 截图钉图挪到右上角，不盖住后面要看的东西。 */
const clearShot = (t) => movePin(t, 1, [1170, 120]);
const frame = async (t, from, to) => { await t.wait(700); await t.drag(from, to); await t.wait(300); };

/** 照教程说的词找图。 */
const find = async (t) => { const word = await t.word(); if (!(await t.search().isVisible())) { await t.app.locator(".search-find").first().click(); await t.wait(400); } await t.search().fill(word); await t.search().press("Enter"); return word; };
const settingsIcon = (t) => t.app.locator(".rail-foot .rail-btn").last();
const guideRow = (t, name) => t.app.locator(".k-set-row", { hasText: name }).getByRole("button").first();
/** 设置页滚到某一组。 */
const scrollTo = (t, selector) => t.app.locator(selector).first().evaluate((one) => one.scrollIntoView({ block: "start" }));
const resize = (t, frame) => t.page.evaluate((frame) => window.__guideHost.world.change((draft) => void (Object.assign(draft, { frame, ...(frame.w < 500 && { settings: { ...draft.settings, wallDensity: 130 } }) }))), frame);

const SECTIONS = {
  /** 从第一次打开到结束，用画师自己的图，每一步一张。 */
  async main(b) {
    const t = await open(b, { scale: SCALE, out });
    const { app, page } = t;
    await opened(t, "开始教程"); await t.shot("01-first-open", 1500);
    await begin(t); await t.says("先放几张图"); await t.shot("02-add");
    await app.locator(".k-import").first().click(); await t.says("选“图片”"); await t.shot("03-add-menu");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), app.locator("[role=menuitem]").first().click()]);
    await chooser.setFiles(t.own()); await t.says("开始导入"); await t.shot("04-add-confirm");
    await app.getByRole("button", { name: "开始导入" }).click(); await t.says("正在导入"); await t.shot("05-add-busy", 250);
    const word = await t.word(); await t.shot("06-find", 1500);
    await t.search().click(); await t.search().pressSequentially(word); await t.says("打好了就按回车"); await t.shot("07-find-typed");
    await t.search().press("Enter"); await t.says("点一下想照着画的"); await t.shot("08-pin-pick");
    await app.locator(".wall .card").first().click(); await t.says("按 P"); await t.shot("09-pin-key");
    await page.keyboard.press("p"); await t.says("拖到画旁边"); await t.shot("10-pin-move");
    await placePin(t); await t.says("框一块屏幕"); await t.shot("11-screenshot");
    await page.keyboard.press("F1"); await frame(t, ...(await onPicture(t))); await t.shot("12-screenshot-frame", 400);
    await capture(t).locator('button[aria-label*="钉"]').first().click(); await t.says("关闭后留在右下角"); await clearShot(t); await t.shot("13-stay-settings");
    await t.button("选好了"); await t.says("点右上角的"); await t.shot("14-stay-close");
    await app.locator(".k-win-btn.is-close").click(); await t.hint.getByText("再把图库打开").waitFor(); await t.shot("15-stay-closed");
    await page.click(".d-traybtn"); await t.shot("16-stay-tray");
    await page.click(".d-trayicon"); await t.says("五步都会了"); await t.shot("17-end", 2600);
    await t.button("完成"); await t.shot("18-after");
    return t;
  },
  /** 走错和抢先做。 */
  async wrong(b) {
    const t = await open(b, { scale: SCALE, out, query: "?at=find" });
    const { app, page } = t;
    const card = (at) => app.locator(".wall .card").nth(at);
    await t.word();
    await t.search().fill("dragon"); await t.search().press("Enter"); await t.says("没有找到"); await t.shot("21-find-none");
    await app.locator(".k-btn", { hasText: "清除条件" }).click(); await t.word(); await t.wait(1500);
    await card(2).dblclick(); await t.says("按 P"); await t.shot("22-viewer-also-works", 1500);
    await page.keyboard.press("Escape"); await t.wait(900);
    await card(1).click({ button: "right" }); await app.locator(".guide-card h2", { hasText: "选“钉住整图”" }).waitFor(); await t.shot("22b-context-menu"); await page.keyboard.press("Escape"); await t.says("按 P"); await t.wait(500);
    await card(1).press("k"); await t.says("刚才按的是"); await t.shot("23-wrong-key");
    await card(1).press("p"); await t.says("拖到画旁边"); await t.shot("24-pinned-before-finding");
    const box = await pinOf(t).boundingBox();
    await page.mouse.click(box.x + 60, box.y + 60); await page.keyboard.press("Escape");
    await t.says("刚才把钉图关掉了"); await t.shot("25-pin-closed");
    await card(1).press("p"); await t.says("拖到画旁边"); await placePin(t); await t.says("框一块屏幕");
    await page.keyboard.press("F1"); await t.wait(700); await page.keyboard.press("Escape"); await t.says("刚才取消了截图"); await t.shot("26-screenshot-canceled");
    await page.keyboard.press("F1"); await frame(t, ...(await onPicture(t)));
    await capture(t).locator('button[aria-label*="复制"]').first().click(); await t.says("刚才点的是复制"); await t.shot("27-screenshot-copied");
    return t;
  },
  /** 走开、中途关窗、退出后再回来、收起。 */
  async back(b) {
    const t = await open(b, { scale: SCALE, out, query: "?at=find" });
    const { app, page } = t;
    await t.word();
    await settingsIcon(t).click(); await app.locator(".k-settings-dialog").waitFor(); await t.shot("30-settings-open-guide-waits");
    await page.keyboard.press("Escape"); await t.word();
    await app.locator('.rail-btn:not([data-section="browse"])').nth(1).click(); await t.says("回到图片页"); await t.shot("30b-other-page");
    await t.button("带我回去"); await t.word();
    await app.locator(".k-win-btn.is-close").click(); await t.hint.getByText("再把图库打开").waitFor(); await t.shot("31-closed-midway");
    await page.click(".d-traybtn"); await page.click(".d-trayicon"); await t.says("关闭后留在右下角"); await t.shot("31b-opened-again", 2200);
    await page.reload(); await t.says("接着上次的做"); await t.shot("32-resume-next-launch", 2200);
    await t.button("跳过这步"); await t.says("点一下想照着画的"); await t.shot("33-step-skipped");
    await t.button("收起教程"); await app.getByText("教程收起来了").waitFor(); await t.shot("34-closed-early");
    return t;
  },
  /** 跳过教程、设置里的两页、单独练、老用户。 */
  async settings(b) {
    const t = await open(b, { scale: SCALE, out });
    const { app } = t;
    await t.ready(); await app.getByRole("button", { name: "跳过教程" }).click(); await t.shot("40-skipped", 1500);
    await settingsIcon(t).click(); await app.getByText("新手教程").first().waitFor(); await t.shot("41-settings-general");
    await guideRow(t, "新手教程").click(); await t.shot("42-settings-guide");
    await scrollTo(t, '.guide-page .k-set-row:has-text("看大图")'); await t.shot("43-settings-features");
    await scrollTo(t, '.guide-page .k-set-row:has-text("参考组")'); await t.shot("43b-settings-features-more");
    await scrollTo(t, ".guide-credits"); await t.shot("44-settings-credits");
    await app.getByRole("button", { name: "练一次：截图" }).click(); await t.says("框一块屏幕"); await t.shot("45-practise-one");
    await t.page.keyboard.press("F1"); await frame(t, [470, 250], [700, 400]);
    await capture(t).locator('button[aria-label*="钉"]').first().click(); await t.says("这步会了"); await t.shot("46-practised");
    const old = await open(b, { scale: SCALE, out, query: "?at=old" });
    await old.ready(); await old.app.locator(".wall .card").first().waitFor(); await old.shot("47-upgraded-user-sees-nothing", 2500);
    return t;
  },
  /** 示例图，夜间，走到底。 */
  async night(b) {
    const t = await open(b, { scale: SCALE, out, query: "?fresh&theme=dark", dark: true });
    const { app, page } = t;
    await opened(t, "开始教程"); await t.shot("50-night-first-open", 1500);
    await begin(t); await t.says("先放几张图"); await t.shot("50b-night-add"); await t.button("用示例图"); await t.says("示例图放好了"); await t.word(); await t.shot("51-night-find", 1500);
    await find(t); await t.says("点一下想照着画的"); await t.shot("52-night-found");
    await app.locator(".wall .card").first().click(); await t.says("按 P"); await page.keyboard.press("p"); await t.says("拖到画旁边");
    await placePin(t); await t.says("框一块屏幕");
    await page.keyboard.press("F1"); await frame(t, ...(await onPicture(t)));
    await capture(t).locator('button[aria-label*="钉"]').first().click(); await t.says("关闭后留在右下角"); await clearShot(t); await t.shot("53-night-stay-settings");
    const stay = app.locator(".guide-card").getByRole("switch").first();
    await stay.click(); await t.says("关掉就退出"); await t.button("选好了"); await t.says("以后点"); await t.shot("54-night-quits-on-close");
    await t.button("知道了"); await t.says("教程做完了"); await t.shot("55-night-end", 1500);
    const s = await open(b, { scale: SCALE, out, query: "?at=stay&theme=dark", dark: true });
    await s.says("关闭后留在右下角"); await s.button("选好了"); await s.app.locator(".k-win-btn.is-close").click(); await s.hint.getByText("再把图库打开").waitFor(); await s.shot("56-night-closed");
    return t;
  },
  async english(b) {
    const t = await open(b, { scale: SCALE, out, query: "?fresh&lang=en" });
    const { app, page } = t;
    await opened(t, "Start tutorial"); await t.shot("60-english-first-open", 1500);
    await begin(t); await t.says("Add a few pictures"); await t.button("Use samples"); await t.says("Samples are in"); await t.word(); await t.shot("61-english-find", 1500);
    await find(t); await t.says("Click a picture"); await app.locator(".wall .card").nth(1).click(); await t.says("Press P"); await page.keyboard.press("p"); await t.says("next to your canvas"); await t.shot("62-english-pin");
    await placePin(t); await t.says("frame part"); await t.button("Skip this"); await t.says("Keep running"); await t.shot("63-english-stay-settings");
    await t.button("Done"); await t.says("Click ×"); await t.shot("64-english-close");
    await app.locator(".k-win-btn.is-close").click(); await t.hint.locator("h1").waitFor(); await t.shot("64b-english-closed");
    await page.click(".d-traybtn"); await page.click(".d-trayicon"); await app.locator(".guide-end").waitFor(); await t.shot("64c-english-end", 2600);
    await app.locator(".guide-end").getByRole("button").first().waitFor(); await t.button("Done");
    await settingsIcon(t).click(); await guideRow(t, "Tutorial").click(); await t.shot("65-english-settings-guide");
    return t;
  },
  /** 矮屏幕、最小的窗口（640 × 480），以及最小窗口再放大界面的样子。 */
  async small(b) {
    const t = await open(b, { scale: SCALE, out, size: { width: 1092, height: 614 } });
    const { app } = t;
    await opened(t, "开始教程"); await t.shot("70-short-screen-first-open", 1500);
    await begin(t); await t.says("先放几张图"); await t.button("用示例图"); await t.word(); await t.shot("71-short-screen-find", 1500);
    await resize(t, { x: 20, y: 20, w: 640, h: 480 }); await t.shot("72-smallest-window-find");
    await find(t); await t.says("点一下想照着画的"); await t.shot("73-smallest-window-pick");
    await app.locator(".wall .card").first().click(); await t.says("按 P"); await t.shot("74-smallest-window-pin");
    await t.button("跳过这步"); await t.says("框一块屏幕"); await t.button("跳过这步"); await t.says("关闭后留在右下角"); await t.shot("75-smallest-window-stay-settings");
    await t.button("选好了"); await t.shot("76-smallest-window-close");
    const s = await open(b, { scale: SCALE, out, size: { width: 720, height: 614 } });
    await opened(s, "开始教程"); await s.shot("77-smallest-window-first-open", 1500);
    return t;
  },
  /** 冒烟测试的那一段：872 × 800 的窗口放大到 200%，教程开着，双击第二张图看大图、开详情、换下一张。 */
  async zoom(b) {
    const t = await open(b, { scale: SCALE, out, query: "?at=find", size: { width: 720, height: 614 } });
    const { app, page } = t;
    await t.says("按回车"); await resize(t, { x: 20, y: 20, w: 436, h: 400 }); await page.reload(); await t.says("按回车"); await t.shot("78-zoomed-200-find", 1200);
    const box = await app.locator("[data-wall-item][data-id]").nth(1).boundingBox();
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await app.locator("[data-viewer-index]").filter({ hasText: /^2 \/ / }).waitFor(); await t.wait(900);
    await page.keyboard.press("i"); await t.shot("79-zoomed-200-viewer", 1200);
    await app.locator('button[aria-label="下一张"]').click({ timeout: 3000 }); await app.locator("[data-viewer-index]").filter({ hasText: /^3 \/ / }).waitFor();
    return t;
  },
};
(async () => {
  const names = (process.argv[2] ?? Object.keys(SECTIONS).join()).split(",");
  const b = await chromium.launch();
  await Promise.all(names.map(async (name) => {
    try {
      const t = await SECTIONS[name](b);
      const bad = t.log.filter((line) => !/favicon|DevTools|ResizeObserver/.test(line));
      console.log(name, "走完", bad.length ? `\n  ${bad.slice(0, 6).join("\n  ")}` : "");
    } catch (error) {
      for (const c of b.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${out}/fail-${name}.png` }).catch(() => {});
      console.log(name, "失败", String(error.stack).slice(0, 900));
      process.exitCode = 1;
    }
  }));
  await b.close();
})();
