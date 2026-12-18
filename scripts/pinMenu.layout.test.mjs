// 钉图的右键菜单（src/desktop/PinMenu.tsx）在钉图菜单窗口里弹出，窗口铺满整台显示器。
// 主窗口的级联菜单最高 420 px（src/ui/menu.css），钉图菜单有十几行，按那个上限会在菜单里出一条竖向滚动条。
// 用 Chromium 的 --dump-dom 量真实排版（找浏览器、启动与读回见 layoutHarness.mjs，不开调试端口）。
import { describe, expect, it } from "vitest";
import { appStyles, browserAvailable, DESKTOP_STYLES, dumpDom, readProbe } from "./layoutHarness.mjs";

// 最长的一种：截图钉图，四段之间三条分隔线再加“关闭”前一条，共 13 行（PinMenuItems 的分段）。
const SECTIONS = [
  ["水平翻转", "垂直翻转", "顺时针旋转 90°", "逆时针旋转 90°"],
  ["原始大小（100%）", "透明度", "锁定位置与大小"],
  ["收藏到…", "复制"],
  ["在 Kinshoko 中打开", "整组移动", "收起钉图"],
  ["关闭钉图"],
];

const row = (label) => `<div role="menuitem" class="k-item">
  <span class="k-item-ind" aria-hidden="true"><svg width="14" height="14"></svg></span>
  <span class="k-item-label">${label}</span>
</div>`;

// 与 src/ui/Menu.tsx 同构：浮层只做外框，菜单行在滚动区（src/ui/ScrollArea.tsx）的视口里滚动。
const menu = (id) => `<div role="menu" class="k-popup" data-k-level="0">
  <div class="k-scroll" data-lane="menu"><div id="${id}" class="k-menu-list" data-k-scroll-viewport>
  ${SECTIONS.map((items) => items.map(row).join("")).join('<div role="separator" class="k-sep"></div>')}
  </div></div>
</div>`;

// 按钉图菜单窗口的样式入口（src/entries/desktop.css）的层与次序拼；capture.css 只由这份入口导入。
const STYLES = appStyles(
  [
    "src/styles/tokens.css",
    "src/styles/tokens-materials.css",
    "src/styles/base.css",
    "src/ui/ui.css",
    "src/ui/menu.css",
    "src/ui/fields.css",
    "src/ui/scroll-area.css",
    "src/desktop/capture.css",
  ],
  { entry: DESKTOP_STYLES },
);

/** 在高 `height` 的窗口里量菜单；`view` 是页面的窗口种类（`<html data-view>`）。 */
async function measure(view, height) {
  const html = `<!doctype html>
<html data-view="${view}">
<head>
<meta charset="utf-8">
<style>${STYLES}</style>
</head>
<body>
  ${menu("menu")}
  <pre id="out"></pre>
  <script>
    const el = document.getElementById("menu");
    document.getElementById("out").textContent = JSON.stringify({
      rows: el.querySelectorAll(".k-item").length,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
  </script>
</body>
</html>`;
  return readProbe(await dumpDom(html, { windowSize: [800, height] }));
}

// 每条用例启动一次浏览器；时限比单次启动的时限（LAUNCH_TIMEOUT）长。
const LAUNCH = { timeout: 60_000 };

describe.runIf(browserAvailable())("pin menu height in Chromium", () => {
  it("would scroll under the main window's menu cap (the fixture is long enough)", LAUNCH, async () => {
    const m = await measure("main", 1080);
    expect(m.rows).toBe(13);
    expect(m.scrollHeight).toBeGreaterThan(m.clientHeight);
  });

  // 1080 是常见显示器；720 是 1080p 开 150% 缩放时的 CSS 高度。
  for (const height of [1080, 720]) {
    it(`shows every row without a scrollbar on a ${height} px tall display`, LAUNCH, async () => {
      const m = await measure("desktop-menu", height);
      expect(m.rows).toBe(13);
      expect(m.scrollHeight, "pin menu scrolls").toBeLessThanOrEqual(m.clientHeight);
    });
  }
});
