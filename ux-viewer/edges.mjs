import { run } from "./runtime.mjs";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
const phase = process.argv[2];
assert(["before", "after", "probe"].includes(phase));
const dir = "ux-viewer/" + phase;
mkdirSync(dir, { recursive: true });
const checks = [];
await run(async ({ open, page: p, controls, diagnostics }) => {
  const first = (s) => p.locator(s).first();
  const settle = () =>
    p.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.playState === "running" && a.effect.getComputedTiming().endTime < 1000)
          .map((a) => a.finished),
      );
    });
  const photo = async (id) => {
    await p.screenshot({ path: dir + "/" + id + ".png", scale: "device" });
  };
  const view = async (lang, ord, width, id) => {
    await p.setViewportSize({ width, height: 560 });
    await settle();
    const evidence = await p.evaluate(() => {
      const box = (s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return [r.x, r.width].map((v) => Math.round(v * 100) / 100);
      };
      const q = (s) => document.querySelector(s)?.textContent;
      const title = box(".viewer-title"),
        tail = box(".viewer-title-tail");
      return {
        title,
        head: box(".viewer-title-head"),
        tail,
        label: q(".viewer-title-tail"),
        boundary: box(".viewer-boundary"),
        nav: box(".viewer-navigation"),
        scrollX,
        visible: title[1] > 1,
        fits: !!tail && tail[0] + tail[1] <= title[0] + title[1] + 0.1,
      };
    });
    checks.push({ lang, ord, width, id, ...evidence });
    if (id) await photo(id);
    if (phase === "after" && evidence.visible) {
      assert.equal(evidence.label.trim(), lang === "en" ? "page " + ord : "第 " + ord + " 页");
      assert(evidence.fits, JSON.stringify(checks.at(-1)));
      assert(evidence.head[1] === 0 || evidence.head[1] >= 24, JSON.stringify(checks.at(-1)));
    }
  };
  for (const lang of ["zh-CN", "en"]) {
    await open("theme=dark&lang=" + lang, 1040, 680);
    await p.getByRole("button", { name: lang === "en" ? "Subscriptions" : "订阅", exact: true }).click();
    await first('.pw-card[data-work="43"]').dblclick();
    const tile = first('.is-tray-page[data-work="43"][data-page="1"]');
    await tile.waitFor();
    await settle();
    await tile.dblclick();
    await first('.viewer:not([data-flight]) .viewer-image[src*="/43/p2/full"]').waitFor();
    await first(".viewer-image").evaluate((el) => el.decode());
    await p.keyboard.press("i");
    await first(".inspector[data-collapsed=false]").waitFor();
    await settle();
    for (const w of [640, 700, 714, 730, 776, 810, 900, 1040])
      await view(lang, 2, w, w === 714 ? (lang === "en" ? "43-english" : "42-tight") : undefined);
    await p.keyboard.press("ArrowRight");
    await first('.viewer-image[src*="/43/p3/full"]').waitFor();
    await first(".viewer-image").evaluate((el) => el.decode());
    for (const w of [900, 904, 916, 930, 960, 998, 1040])
      await view(lang, 3, w, w === 900 ? (lang === "en" ? "45-end-en" : "44-end-cn") : undefined);
  }
  const calls = async () => p.evaluate(() => [...new Set(window.sample.calls.map((c) => c[0]))].sort());
  const subCalls = await calls();
  await open("theme=light", 1000, 620);
  await p.getByRole("button", { name: "截图", exact: true }).click();
  const tile = p.getByRole("button", { name: /2,?400 × 1,?600/ }).first();
  await tile.waitFor();
  let injected = 0;
  controls.intercept = async (url, route) => {
    if (url.pathname !== "/sample/capture/p2") return false;
    injected++;
    await route.fulfill({ status: 200, contentType: "image/png", body: "invalid sample" });
    return true;
  };
  await tile.press("Space");
  const img = first('.viewer-image[src*="/capture/p2"]');
  await img.waitFor();
  const decoded = await img.evaluate(async (el) => {
    try {
      await el.decode();
      return true;
    } catch {
      return false;
    }
  });
  await settle();
  const capture = {
    injected,
    decoded,
    naturalWidth: await img.evaluate((el) => el.naturalWidth),
    alert: await p.locator('.viewer-message[role="alert"]').count(),
  };
  assert.equal(decoded, false);
  assert(injected > 0);
  await photo("46-capture-decode");
  await p.keyboard.press("Escape");
  await first(".viewer").waitFor({ state: "detached" });
  await settle();
  capture.returned = await tile.evaluate((el) => el === document.activeElement);
  assert(capture.returned);
  console.log(
    "样本",
    checks.length,
    "可见标题",
    checks.filter((c) => c.visible).length,
    "尾段完整",
    checks.filter((c) => c.visible && c.fits).length,
    "截图",
    capture,
  );
  writeFileSync(
    dir + "/edges.json",
    JSON.stringify({ checks, capture, subCalls, captureCalls: await calls(), ...diagnostics }, null, 2) + "\n",
  );
});
