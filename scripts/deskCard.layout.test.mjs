// 参考组侧栏活动卡片的成员区（.desk-card-body）：竖着滚，横向不能有可滚的余量，
// 否则 WebView2 会在卡片底下画出一条左右滚动条。成员跨几天时每天的区头右边有“移到新参考组”，最容易撑出去。
// 用 Chromium 的 --dump-dom 量真实排版（找浏览器、启动与读回见 layoutHarness.mjs，不开调试端口）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readCss = (rel) => readFileSync(join(ROOT, rel), "utf8");

// 侧栏宽度（src/shell/paneFit.ts 的 SIDEBAR_WIDTH）减去右边 8 px 桌面。
const SIDEBAR_SLOTS = { narrowest: 200 - 8, initial: 256 - 8 };

// 区头右边的按钮取中英两种写法（src/i18n/locales/*/desktop.ts 的 deskPanel.split）。
const SPLIT = { zh: "移到新参考组", en: "Move to new group" };

const THUMB = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/%3E";

const tiles = (n) =>
  `<ul class="desk-group-tiles">${Array.from(
    { length: n },
    () => `<li class="desk-group-tile">
      <button type="button" class="desk-group-tile-body"><span class="desk-group-thumb"><img alt="" src="${THUMB}"></span></button>
      <button type="button" class="desk-group-tile-remove"><span class="desk-group-tile-remove-dot"></span></button>
    </li>`,
  ).join("")}</ul>`;

// 与 DeskGroupMembers.tsx 的成员分段同样的结构：最早那天没有按钮，之后每天一个。
const day = (label, split) => `<section class="desk-group-day">
  <div class="desk-group-day-head">
    <h4>${label}</h4>
    ${split ? `<button type="button" class="k-btn is-xs is-quiet desk-group-split"><span class="k-label">${split}</span></button>` : ""}
  </div>
  ${tiles(5)}
</section>`;

async function measure(slotWidth) {
  const css = [
    readCss("src/styles/tokens.css"),
    readCss("src/styles/tokens-materials.css"),
    readCss("src/styles/base.css"),
    readCss("src/ui/ui.css"),
    readCss("src/desktop/capture-history.css"),
    readCss("src/desktop/desk-groups.css"),
  ].join("\n");
  const card = (id, split) => `<section id="${id}" class="reference-groups desk-groups">
    <div class="desk-active-slot">
      <section class="desk-active-card">
        <div class="desk-card-body">${day("12月5日", null)}${day("12月6日", split)}${day("12月7日", split)}</div>
      </section>
    </div>
  </section>`;
  // 全部已关闭：顶上整宽的“全部钉上”，底下成员多到成员区要竖着滚。
  const allClosed = `<section id="allClosed" class="reference-groups desk-groups">
    <div class="desk-active-slot">
      <section class="desk-active-card">
        <div class="desk-card-body">
          <button type="button" class="k-btn is-sm is-primary desk-repin-all"><span class="k-label">全部钉上</span></button>
          <div class="desk-shelf is-flat">${day("12月3日", null)}${day("12月5日", SPLIT.zh)}${day("12月8日", SPLIT.zh)}</div>
        </div>
      </section>
    </div>
  </section>
  <button type="button" id="refSm" class="k-btn is-sm is-primary"><span class="k-label">全部钉上</span></button>`;
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${css}</style>
<style>
  html, body { margin: 0; padding: 0; width: 640px; height: 1600px; overflow: hidden; }
  .slot { width: ${slotWidth}px; display: flex; flex-direction: column; }
</style>
</head>
<body>
  ${Object.entries(SPLIT)
    .map(([lang, split]) => `<div class="slot">${card(lang, split)}</div>`)
    .join("")}
  <div class="slot">${allClosed}</div>
  <pre id="out"></pre>
  <script>
    const result = {};
    {
      const body = document.querySelector("#allClosed .desk-card-body");
      result.repinAll = {
        height: body.querySelector(".desk-repin-all").getBoundingClientRect().height,
        expected: document.getElementById("refSm").getBoundingClientRect().height,
        scrolls: body.scrollHeight > body.clientHeight,
      };
    }
    for (const card of document.querySelectorAll(".desk-groups:not(#allClosed)")) {
      const body = card.querySelector(".desk-card-body");
      result[card.id] = {
        scrollWidth: body.scrollWidth,
        clientWidth: body.clientWidth,
        splits: body.querySelectorAll(".desk-group-split").length,
      };
    }
    document.getElementById("out").textContent = JSON.stringify(result);
  </script>
</body>
</html>`;
  return readProbe(await dumpDom(html, { windowSize: [640, 1600] }));
}

// 每条用例启动一次浏览器；时限比单次启动的时限（LAUNCH_TIMEOUT）长。
const LAUNCH = { timeout: 60_000 };

describe.runIf(browserAvailable())("reference group card members in Chromium", () => {
  for (const [label, width] of Object.entries(SIDEBAR_SLOTS)) {
    it(`leaves no horizontal scroll in the member area at the ${label} sidebar (${width}px)`, LAUNCH, async () => {
      const cards = await measure(width);
      for (const lang of Object.keys(SPLIT)) {
        const c = cards[lang];
        expect(c, `${label} ${lang} measured`).toBeTruthy();
        expect(c.splits, `${label} ${lang} split buttons rendered`).toBe(2);
        expect(c.scrollWidth, `${label} ${lang} member area scrolls sideways`).toBeLessThanOrEqual(c.clientWidth);
      }
    });
  }

  it(
    `keeps the full-height "pin all" button when the member area scrolls (${SIDEBAR_SLOTS.initial}px)`,
    LAUNCH,
    async () => {
      const { repinAll } = await measure(SIDEBAR_SLOTS.initial);
      expect(repinAll.scrolls, "member area overflows in the fixture").toBe(true);
      expect(repinAll.height).toBe(repinAll.expected);
    },
  );
});
