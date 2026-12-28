import { run } from "./runtime.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
const [phase, group = "all"] = process.argv.slice(2);
assert(["before", "after", "probe"].includes(phase));
assert(["all", "sub", "library", "capture", "errors", "extra"].includes(group));
const dir = "ux-viewer/" + phase;
mkdirSync(dir, { recursive: true });
const results = [];
await run(async ({ page: p, open, controls, diagnostics }) => {
  const key = (k) => p.keyboard.press(k);
  const button = (name) => p.getByRole("button", { name, exact: true });
  const first = (s) => p.locator(s).first();
  const image = async (part) => {
    const item = first(
      ':is(.viewer:not([data-flight]),.viewer[data-flight=fade-in]) .viewer-image[src*="' + part + '"]',
    );
    await item.waitFor();
    await item.evaluate((img) => img.decode());
  };
  const settle = async () => {
    await p.evaluate(async () => {
      const finite = document
        .getAnimations()
        .filter((a) => a.playState === "running" && a.playbackRate > 0 && a.effect.getComputedTiming().endTime < 1000);
      await Promise.allSettled(finite.map((a) => a.finished));
    });
  };
  const snap = async (id, save = true) => {
    await settle();
    const data = await p.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const box = (s) => {
        const node = q(s);
        if (!node) return null;
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      };
      const a = document.activeElement;
      const title = q(".viewer-title"),
        tail = q(".viewer-title-tail");
      const head = q(".viewer-title-head");
      return {
        viewport: [innerWidth, innerHeight],
        theme: document.documentElement.dataset.theme,
        focus: a.dataset.wallItem || a.getAttribute("aria-label") || a.tagName,
        wallY: q(".wall")?.scrollTop,
        view: box(".viewer"),
        stage: box(".viewer-stage"),
        title: title?.textContent,
        titleBox: box(".viewer-title"),
        head: head ? [head.clientWidth, head.scrollWidth] : null,
        tail: tail?.textContent,
        tailBox: box(".viewer-title-tail"),
        navigation: box(".viewer-navigation"),
        counter: q("[data-viewer-index]")?.textContent,
        zoom: q(".viewer-zoom output")?.textContent,
        image: q(".viewer-image")?.getAttribute("src"),
        idle: q(".viewer")?.hasAttribute("data-idle"),
        inspector: box(".inspector[data-collapsed=false]"),
        menu: q("[role=menu]")?.innerText,
        alert: q(".viewer-message")?.innerText,
        tip: q(".k-tip")?.textContent,
      };
    });
    if (save) await p.screenshot({ path: dir + "/" + id + ".png", scale: "device" });
    results.push({ id, ...data });
    console.log(id, data.focus, data.counter, data.zoom, data.image, data.tail, data.titleBox);
    return data;
  };
  const start = async (...args) => {
    await open(...args);
    await settle();
  };
  const close = async () => {
    await key("Escape");
    await first(".viewer").waitFor({ state: "detached" });
    await settle();
  };
  const sub = async (id = "43", page = 1) => {
    await button("订阅").click();
    const cover = first('.pw-card[data-work="' + id + '"]');
    await cover.waitFor();
    await settle();
    await cover.dblclick();
    const tile = first('.is-tray-page[data-work="' + id + '"][data-page="' + page + '"]');
    await tile.waitFor();
    await settle();
    return tile;
  };
  const area = async (x = 0.6, y = 0.55) => {
    const b = await first(".viewer-stage").boundingBox();
    await p.mouse.move(b.x + x * b.width, b.y + y * b.height);
  };
  const waitIndex = async (n) => p.locator("[data-viewer-index]").filter({ hasText: n }).waitFor({ state: "attached" });
  const size = async (width, height) => {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    await settle();
  };
  const check = async (ord) => {
    const path = "/43/p" + ord + "/full";
    await waitIndex(ord + 3 + " / 6");
    await image(path);
    assert((await first(".viewer-title").textContent()).endsWith("第 " + ord + " 页"));
  };
  const write = async (name) => {
    const calls = await p.evaluate(() => [...new Set(window.sample.calls.map((c) => c[0]))].sort());
    const summary = {
      results: results.splice(0),
      calls,
      missing: [...diagnostics.missing],
      outside: [...diagnostics.outside],
      pageErrors: [...diagnostics.errors],
      consoleTypes: diagnostics.console.map((c) => c[0]),
    };
    writeFileSync(dir + "/" + name + ".json", JSON.stringify(summary, null, 2) + "\n");
    assert.deepEqual(summary.missing, []);
    assert.deepEqual(summary.outside, []);
    assert.deepEqual(summary.pageErrors, []);
  };
  if (["all", "sub"].includes(group)) {
    await start("theme=dark", 1040, 680);
    const tile = await sub();
    await tile.hover();
    await snap("01-tray");
    await tile.dblclick();
    await check(2);
    const second = await snap("02-page");
    assert.equal(second.counter, "5 / 6");
    await first(".viewer-title").hover();
    await first(".k-tip").waitFor();
    const hint = await snap("03-title-tip");
    assert.equal(hint.tip, hint.title);
    await area();
    await p.mouse.wheel(0, -240);
    await first(".viewer-zoom output").filter({ hasNotText: second.zoom }).waitFor();
    const zoom = await snap("04-wheel");
    assert(parseInt(zoom.zoom) > parseInt(second.zoom));
    await key("ArrowLeft");
    await check(1);
    const prev = await snap("05-previous");
    assert.equal(prev.zoom, second.zoom);
    await key("ArrowRight");
    await check(2);
    await area(0.3, 0.45);
    await first(".viewer[data-idle]").waitFor();
    await snap("06-idle");
    await key("i");
    await first(".inspector[data-collapsed=false]").waitFor();
    await settle();
    await first(".insp-stroke").waitFor();
    await snap("07-details");
    await size(640, 480);
    await first(".viewer-zoom output").filter({ hasText: /^24%$/ }).waitFor();
    await snap("08-min-details");
    await key("i");
    await first(".inspector[data-collapsed=false]").waitFor({ state: "hidden" });
    await settle();
    await snap("09-min");
    await key("ArrowRight");
    await check(3);
    await snap("10-last");
    await key("ArrowRight");
    await check(3);
    await size(1040, 680);
    await first(".viewer-zoom output").filter({ hasText: /^76%$/ }).waitFor();
    await snap("11-end");
    await close();
    const back = await snap("12-return");
    assert(back.focus.includes("43") && back.focus.endsWith("p2"));
    await write("sub");
  }
  if (["all", "library"].includes(group)) {
    await start("ground=dark", 1440, 900);
    const card = first(".card[data-id=p1]");
    await card.hover();
    await snap("13-wall");
    await card.dblclick();
    await image("/p1/fit-");
    const fit = await snap("14-fit");
    await first(".viewer-zoom-toggle").hover();
    await first(".k-tip").waitFor();
    await snap("15-zoom-tip");
    await first(".viewer-zoom-toggle").click();
    await image("/p1/full");
    await area();
    assert.equal((await snap("16-actual")).zoom, "100%");
    await key("=");
    await key("=");
    await area(0.5, 0.5);
    await p.mouse.down();
    await area(0.42, 0.46);
    await p.mouse.up();
    await key("ArrowRight");
    await image("/p2/full");
    const manual = await snap("17-set");
    assert.equal(manual.zoom, "156%");
    await key("ArrowRight");
    await image("/p3/full");
    await key("0");
    await image("/p3/fit-");
    await key("i");
    await first(".inspector[data-collapsed=false]").waitFor();
    await settle();
    await first(".insp-stroke").waitFor();
    await image("/p3/fit-1600");
    await snap("18-info");
    await key("g");
    await key("h");
    await area(0.6, 0.35);
    await first(".viewer[data-idle]").waitFor();
    await snap("19-marks");
    await key("ArrowRight");
    await image("/p4/fit-");
    assert.equal(await first(".viewer").getAttribute("data-monochrome"), null);
    assert.equal(await first(".viewer-image").getAttribute("data-flipped"), null);
    await key("f");
    await first(".viewer[data-focus] .viewer-bar[inert]").waitFor({ state: "attached" });
    await settle();
    await area();
    await p.mouse.down();
    await p.mouse.move(670, 4, { steps: 5 });
    await p.mouse.up();
    assert(await first(".viewer-bar").evaluate((el) => el.inert));
    await p.mouse.move(671, 3);
    await first(".viewer-bar:not([inert])").waitFor();
    await snap("20-reveal");
    await area(0.35, 0.35);
    await p.keyboard.down("Shift");
    await p.mouse.down();
    await area(0.69, 0.61);
    await p.mouse.up();
    await p.keyboard.up("Shift");
    await first(".viewer-crop").waitFor();
    await snap("21-crop");
    await key("Escape");
    assert(await first(".viewer").evaluate((el) => el.hasAttribute("data-focus")));
    await key("Escape");
    await first(".viewer:not([data-focus])").waitFor();
    await settle();
    await key("i");
    await first(".inspector[data-collapsed=false]").waitFor({ state: "hidden" });
    await settle();
    await key("ArrowRight");
    await image("/p5/fit-");
    await waitIndex("5 / 36");
    await close();
    await first(".card[data-id=p5]:focus").waitFor();
    await snap("22-wall-back");
    await start("ground=dark", 640, 480);
    await first(".card[data-id=p1]").dblclick();
    await image("/p1/fit-");
    await button("更多工具").click();
    await first("[role=menu]").waitFor();
    await snap("23-menu");
    await p.getByRole("menuitem", { name: /缩放比例/ }).click();
    await first("[role=menu] [role=menuitemradio]").waitFor();
    await snap("24-zoom-menu");
    await key("Escape");
    await key("Escape");
    await first("[role=menu]").waitFor({ state: "detached" });
    await close();
    await write("library");
  }
  if (["all", "capture"].includes(group)) {
    await start("theme=light", 1280, 720);
    const rail = button("截图");
    await rail.click();
    const tile = p.getByRole("button", { name: /2,?400 × 1,?600/ }).first();
    await tile.press("Space");
    await image("capture/p2");
    await snap("25-capture");
    await key("1");
    await key("h");
    await key("i");
    await key("ArrowRight");
    await snap("26-capture-flip");
    assert.equal(await p.locator(".viewer-navigation").count(), 0);
    await key("Space");
    await first(".viewer").waitFor({ state: "detached" });
    await settle();
    assert(await tile.evaluate((el) => el === document.activeElement));
    await size(640, 480);
    await tile.press("Space");
    await image("capture/p2");
    await settle();
    await snap("27-capture-min");
    if ((await rail.getAttribute("aria-expanded")) === "true") await key("Control+b");
    await close();
    await snap("28-rail");
    assert(await rail.evaluate((el) => el === document.activeElement));
    await write("capture");
  }
  if (["all", "errors"].includes(group)) {
    await start("theme=light", 1000, 620);
    const pause = (pattern) => {
      const pending = Promise.withResolvers();
      controls.intercept = async (address, route) => {
        if (!pattern.test(address.pathname)) return false;
        controls.intercept = null;
        pending.resolve(route);
        return true;
      };
      return pending.promise;
    };
    const broken = (route) => route.fulfill({ status: 200, contentType: "image/png", body: "invalid sample" });
    const ticket = pause(/\/p1\/fit-\d+$/);
    await first(".card[data-id=p1]").dblclick();
    const load = await ticket;
    await first(".viewer:not([data-flight])").waitFor();
    await snap("29-loading");
    await broken(load);
    await first(".viewer-message[role=alert]").waitFor();
    await snap("30-lib-error");
    await first(".viewer-message button").click();
    await image("?retry=");
    assert.equal((await snap("31-lib-retry")).focus, "原图查看器");
    const late = pause(/\/p2\/fit-\d+$/);
    await key("ArrowRight");
    const pending = await late;
    await key("ArrowRight");
    await image("/p3/fit-");
    await broken(pending);
    await settle();
    assert.equal(await p.locator(".viewer-message[role=alert]").count(), 0);
    await image("/p3/fit-");
    await snap("32-late", false);
    await close();
    const tile = await sub("42");
    const original = pause(/\/42\/p2\/full$/);
    await tile.dblclick();
    await broken(await original);
    await first(".viewer-message[role=alert]").waitFor();
    await snap("33-sub-error");
    await first(".viewer-message button").click();
    await image("/42/p2/full");
    await snap("34-sub-retry");
    await close();
    await write("errors");
  }
  if (["all", "extra"].includes(group)) {
    await start("theme=dark&ground=light", 1280, 720);
    const wall = first(".wall");
    await wall.hover();
    await p.mouse.wheel(0, 900);
    await first(".card[data-id=p18]").waitFor();
    await settle();
    const item = first(".card[data-id=p18]");
    await item.scrollIntoViewIfNeeded();
    await settle();
    const from = await snap("35-scroll");
    assert(from.wallY > 0);
    await item.dblclick();
    await image("/p18/fit-");
    await key("Tab");
    await first(".viewer-bar :focus").waitFor();
    const focused = await snap("36-tab");
    if (focused.tip) {
      await key("Escape");
      await first(".k-tip").waitFor({ state: "hidden" });
      await snap("36b-dismiss", false);
    }
    await close();
    await first(".card[data-id=p18]:focus").waitFor();
    const to = await snap("37-restored");
    assert.equal(to.wallY, from.wallY);
    await start("theme=light", 1280, 720);
    await first(".card[data-id=p2]").dblclick();
    const page = first(".card.is-tray-page[data-id=p3]");
    await page.waitFor();
    await settle();
    await page.dblclick();
    await image("/p3/fit-");
    await waitIndex("3 / 36");
    await area();
    await p.mouse.dblclick(690, 360);
    await image("/p3/full");
    await snap("38-double");
    await key("0");
    await image("/p3/fit-");
    await area(0.46, 0.4);
    await first(".viewer[data-idle]").waitFor();
    await settle();
    const toggle = first(".viewer-zoom-toggle");
    await toggle.tap();
    await settle();
    await first(".viewer:not([data-idle])").waitFor();
    assert.notEqual(await first(".viewer-zoom output").textContent(), "100%");
    await snap("39-wake", false);
    await key("ArrowRight");
    await image("/p4/fit-");
    await waitIndex("4 / 36");
    await close();
    await snap("40-set-return");
    await write("extra");
    await start("empty", 800, 560);
    await snap("41-empty");
    assert.equal(await p.locator(".viewer").count(), 0);
    await write("empty");
  }
});
