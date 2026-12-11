// 钉图的右键菜单（src/desktop/PinMenu.tsx）在钉图菜单窗口里弹出，窗口铺满整台显示器。
// 主窗口的级联菜单最高 420 px（src/ui/menu.css），钉图菜单有十几行，按那个上限会在菜单里出一条竖向滚动条。
// 用 Chromium 的 --dump-dom 量真实排版（找浏览器、启动与读回见 layoutHarness.mjs，不开调试端口）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readCss = (rel) => readFileSync(join(ROOT, rel), "utf8");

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

const menu = (id) => `<div id="${id}" role="menu" class="k-popup" data-k-level="0">
  ${SECTIONS.map((items) => items.map(row).join("")).join('<div role="separator" class="k-sep"></div>')}
</div>`;

/** 在高 `height` 的窗口里量菜单；`view` 是页面的窗口种类（`<html data-view>`）。 */
async function measure(view, height) {
  const css = [
    "@layer tokens, base, ui, layout, feature;",
    ...[
      ["src/styles/tokens.css", "tokens"],
      ["src/styles/tokens-materials.css", "tokens"],
      ["src/styles/base.css", "base"],
      ["src/ui/ui.css", "ui"],
      ["src/ui/menu.css", "ui"],
      ["src/ui/fields.css", "ui"],
      ["src/desktop/capture.css", "feature"],
    ].map(([path, layer]) => `@layer ${layer} {\n${readCss(path)}\n}`),
  ].join("\n");
  const html = `<!doctype html>
<html data-view="${view}">
<head>
<meta charset="utf-8">
<style>${css}</style>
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
