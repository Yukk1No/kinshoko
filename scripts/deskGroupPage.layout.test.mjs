// 参考组页的正文（.desk-scroll）：竖着滚，横向不能有可滚的余量，否则 WebView2 会在侧栏底下画出一条左右滚动条。
// 按天分开时每天的头右边有“移到新参考组”，最容易撑出去。“全部钉上”在托盘的头上，头贴在滚动区的上边或下边：
// 图还没滚到时在底边，滚过去以后在顶上，随时点得到。
// 用 Chromium 的 --dump-dom 量真实排版（找浏览器、启动与读回见 layoutHarness.mjs，不开调试端口）。
import { describe, expect, it } from "vitest";
import { appStyles, browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

// 侧栏宽度（src/shell/paneFit.ts 的 SIDEBAR_WIDTH）减去右边 8 px 桌面。
const SIDEBAR_SLOTS = { narrowest: 200 - 8, initial: 256 - 8 };

// 头右边的按钮取中英两种写法（src/i18n/locales/*/desktop.ts 的 deskPanel.split 与段名）。
const TEXT = {
  zh: { split: "移到新参考组", onDesk: "桌面上", offDesk: "不在桌面上", days: ["12月5日", "昨天", "今天"] },
  en: {
    split: "Move to new group",
    onDesk: "On desktop",
    offDesk: "Off desktop",
    days: ["Dec 5", "Yesterday", "Today"],
  },
};

const THUMB = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/%3E";

// 与 MemberPlates.tsx 同样的结构。位置由 plateRows.ts 算（plateRows.test.ts），这里每行一张、铺满宽度。
const plates = (n, className = "") =>
  `<ul class="desk-plates ${className}" style="height:${n * 108 - 8}px">${Array.from(
    { length: n },
    (_, i) => `<li class="desk-plate" style="left:0;top:${i * 108}px;width:100%;height:100px">
      <button type="button" class="desk-plate-body"><span class="desk-picture"><img alt="" src="${THUMB}"></span></button>
      <button type="button" class="desk-plate-badge is-remove"></button>
    </li>`,
  ).join("")}</ul>`;

// 与 DeskGroupPage.tsx、DeskGroupDays.tsx 的头同样的结构。
const head = (title, count, action = "") => `<div class="desk-shelf-head">
  <h2 class="desk-shelf-title"><span class="k-label">${title}</span><span class="desk-shelf-count k-label">${count}</span></h2>
  ${action}
</div>`;
const scroll = (body) => `<div class="k-scroll desk-scroll-area" data-overflow>
  <div class="desk-scroll" data-k-scroll-viewport>${body}</div>
</div>`;

const days = ({ days: labels, split }) =>
  scroll(
    labels
      .map(
        (label, i) => `<section class="desk-day">
          <div class="desk-stick">${head(label, 12, i ? `<button type="button" class="k-btn is-xs is-quiet desk-shelf-act"><span class="k-label">${split}</span></button>` : "")}</div>
          ${plates(2, "desk-day-plates")}
        </section>`,
      )
      .join(""),
  );
const page = ({ onDesk, offDesk }) =>
  scroll(`<div class="desk-stick">${head(onDesk, 5)}</div>
    <div class="desk-sheet" data-region="pinned">${plates(5)}</div>
    <div class="desk-stick is-tray">${head(offDesk, 12, `<button type="button" class="k-btn is-sm desk-repin-all"><svg width="16" height="16"></svg></button>`)}</div>
    <div class="desk-tray" data-region="closed">${plates(8)}</div>`);

// 按主窗口样式入口的层与次序拼（layoutHarness.mjs 的 appStyles）。
const STYLES = appStyles([
  "src/styles/tokens.css",
  "src/styles/tokens-materials.css",
  "src/styles/base.css",
  "src/ui/ui.css",
  "src/desktop/desk-groups.css",
  "src/ui/scroll-area.css",
]);

async function measure(slotWidth) {
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${STYLES}</style>
<style>
  html, body { margin: 0; padding: 0; width: 640px; height: 2000px; overflow: hidden; }
  .slot { width: ${slotWidth}px; height: 400px; display: flex; flex-direction: column; }
</style>
</head>
<body>
  ${Object.entries(TEXT)
    .flatMap(([lang, text]) => [
      `<div class="slot" id="${lang}-days">${days(text)}</div>`,
      `<div class="slot" id="${lang}-page">${page(text)}</div>`,
    ])
    .join("")}
  <pre id="out"></pre>
  <script>
    const result = {};
    for (const slot of document.querySelectorAll(".slot")) {
      const body = slot.querySelector(".desk-scroll");
      const frame = body.getBoundingClientRect();
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left - frame.left, right: frame.right - r.right, top: r.top - frame.top, bottom: frame.bottom - r.bottom, height: r.height };
      };
      const at = (top) => { body.scrollTop = top; const button = body.querySelector(".desk-repin-all"); return button && box(button); };
      result[slot.id] = {
        scrollWidth: body.scrollWidth,
        clientWidth: body.clientWidth,
        scrolls: body.scrollHeight > body.clientHeight,
        actions: [...body.querySelectorAll(".desk-shelf-act")].map(box),
        titles: [...body.querySelectorAll(".desk-shelf-title")].map(box),
        cut: [...body.querySelectorAll(".desk-day .desk-shelf-title .k-label")].filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
        plates: [...body.querySelectorAll(".desk-plate")].map(box),
        repin: { top: at(0), end: at(1e6) },
      };
    }
    document.getElementById("out").textContent = JSON.stringify(result);
  </script>
</body>
</html>`;
  return readProbe(await dumpDom(html, { windowSize: [640, 2000] }));
}

// 每条用例启动一次浏览器；时限比单次启动的时限（LAUNCH_TIMEOUT）长。
const LAUNCH = { timeout: 60_000 };

describe.runIf(browserAvailable())("reference group page in Chromium", () => {
  for (const [label, width] of Object.entries(SIDEBAR_SLOTS)) {
    it(`fits the ${label} sidebar (${width}px): no sideways scroll, one left and right edge`, LAUNCH, async () => {
      const slots = await measure(width);
      for (const lang of Object.keys(TEXT)) {
        for (const kind of ["days", "page"]) {
          const slot = slots[`${lang}-${kind}`];
          const name = `${label} ${lang} ${kind}`;
          expect(slot.scrolls, `${name} overflows in the fixture`).toBe(true);
          expect(slot.scrollWidth, `${name} scrolls sideways`).toBeLessThanOrEqual(slot.clientWidth);
          // 字、图与右边的字按钮都从 16 起、到右边 16 止，不落到滑块的命中区下；托盘里的也在同一条线上。
          for (const title of slot.titles) expect(title.left, `${name} title`).toBe(16);
          for (const plate of slot.plates) expect([plate.left, plate.right], `${name} plate`).toEqual([16, 16]);
          for (const action of slot.actions) {
            expect(action.right, `${name} action`).toBe(16);
            // 放不下时按钮整个换到下一行，自己不折行。
            expect(action.height, `${name} action height`).toBe(24);
          }
        }
        expect(slots[`${lang}-days`].cut, `${label} ${lang} day names cut off`).toEqual([]);
        expect(slots[`${lang}-days`].actions, `${label} ${lang} split buttons rendered`).toHaveLength(2);
      }
    });
  }

  it("keeps the pin-all button in view before and after scrolling to the tray", LAUNCH, async () => {
    const { top, end } = (await measure(SIDEBAR_SLOTS.initial))["zh-page"].repin;
    expect([top.height, end.height]).toEqual([28, 28]);
    // 托盘的头高 44，按钮在正中：还没滚到时头贴着底边，滚到底以后贴着顶边。
    expect(top.bottom).toBe(8);
    expect(end.top).toBe(8);
  });
});
