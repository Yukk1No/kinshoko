// 钉图的右键菜单（src/desktop/PinMenu.tsx）在钉图菜单窗口里弹出，窗口铺满整台显示器。
// 主窗口与钉图窗口遵守同一条规则，能放下一列时完整显示。
// 用 Chromium 的 --dump-dom 量真实排版（找浏览器、启动与读回见 layoutHarness.mjs，不开调试端口）。
import { describe, expect, it } from "vitest";
import { appStyles, browserAvailable, DESKTOP_STYLES, dumpDom, readProbe } from "./layoutHarness.mjs";

// 四种钉图的列表，与 PinMenuItems 的分段一致：`- ` 开头是说明行，最后一段只有“关闭钉图”。
const PINS = {
  截图钉图: [
    ["原始大小（100%）", "锁定位置与大小"],
    ["收藏到…", "复制"],
    ["在 Kinshoko 中打开", "整组移动", "收起钉图"],
    ["关闭钉图"],
  ],
  资料库钉图: [
    ["原始大小（100%）", "锁定位置与大小"],
    ["复制", "在 Kinshoko 中打开"],
    ["整组移动", "收起钉图"],
    ["关闭钉图"],
  ],
  已遮蔽的资料库钉图: [
    ["原始大小（100%）", "锁定位置与大小"],
    ["复制", "在 Kinshoko 中打开", "显示这张图（安全模式下已遮蔽）"],
    ["整组移动", "收起钉图"],
    ["关闭钉图"],
  ],
  点过显示的资料库钉图: [
    ["原始大小（100%）", "锁定位置与大小"],
    ["复制", "在 Kinshoko 中打开", "- 安全模式下不能复制或打开这张图"],
    ["整组移动", "收起钉图"],
    ["关闭钉图"],
  ],
};
const KBD = { 整组移动: "Alt", 关闭钉图: "Esc" };

const row = (label) => {
  const tip = label.startsWith("- ");
  return `<div role="${tip ? "note" : "menuitem"}" class="k-item${tip ? " is-tip" : ""}${label === "关闭钉图" ? " pin-close" : ""}">
  <span class="k-item-ind" aria-hidden="true">${tip ? "" : '<svg width="14" height="14"></svg>'}</span>
  <span class="k-item-label">${tip ? label.slice(2) : label}</span>
  ${KBD[label] ? `<kbd class="k-kbd">${KBD[label]}</kbd>` : ""}
</div>`;
};

const KEY = '<div role="menuitem" class="pin-key"><svg width="20" height="20"></svg></div>';
// 与 src/desktop/PinMenuSlot.tsx 的结构一致。
const SLOT = `<div class="pin-slot">
  <div class="pin-keys" role="group">${KEY}${KEY}<span class="pin-keys-rule"></span>${KEY}${KEY}</div>
  <div class="pin-scale">
    <div class="pin-scale-head"><span>透明度</span><span class="pin-scale-read">70%</span></div>
    <div class="pin-cells" role="group">${[10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
      .map(
        (p) =>
          `<div role="menuitemradio" class="pin-cell"${p === 70 ? " data-checked" : ""} style="--cell-ink:${p}%"></div>`,
      )
      .join("")}</div>
  </div>
</div>`;

// 与 src/ui/Menu.tsx 的单列结构一致。
const menu = (sections) => `<div role="menu" id="menu" class="k-popup" data-k-level="0" data-k-input="pointer">
  <div class="k-menu-list"><div class="pin-menu">
  ${SLOT}
  ${sections.map((items) => items.map(row).join("")).join('<div role="separator" class="k-sep"></div>')}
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
async function measure(view, height, sections) {
  const html = `<!doctype html>
<html data-view="${view}">
<head>
<meta charset="utf-8">
<style>${STYLES}</style>
</head>
<body>
  ${menu(sections)}
  <pre id="out"></pre>
  <script>
    const el = document.getElementById("menu");
    const box = (node) => node.getBoundingClientRect();
    const all = (selector) => [...el.querySelectorAll(selector)];
    const rows = all(".k-item");
    const cells = all(".pin-cell").map(box);
    const band = getComputedStyle(all(".pin-cell")[1], "::before");
    document.getElementById("out").textContent = JSON.stringify({
      rows: rows.length,
      width: el.offsetWidth,
      height: el.offsetHeight,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      keys: all(".pin-key").map((key) => [box(key).height, box(key).top - box(el).top]),
      cells: cells.map((cell) => [cell.width, cell.height, cell.top - cells[0].top]),
      band: parseFloat(band.height),
      // 向外多出的可点范围：两端各往外 7 px 处点到的还是那一格。
      edges: [cells[0].left - 7, cells[9].right + 7].map((x) =>
        all(".pin-cell").indexOf(document.elementFromPoint(x, cells[0].top + 17)),
      ),
      slotToList: box(rows[0]).top - box(all(".pin-slot")[0]).bottom,
      closeGap: box(rows.at(-1)).top - box(rows.at(-2)).bottom,
      rowGap: box(rows[1]).top - box(rows[0]).bottom,
    });
  </script>
</body>
</html>`;
  return readProbe(await dumpDom(html, { windowSize: [800, height] }));
}

// 每条用例启动一次浏览器；时限比单次启动的时限（LAUNCH_TIMEOUT）长。
const LAUNCH = { timeout: 60_000 };
/** 菜单离屏幕上下各留 4 px（PointerMenu 的 collisionPadding）。 */
const PADDING = 4 * 2;

describe.runIf(browserAvailable())("pin menu layout in Chromium", () => {
  it("shows the full menu in the main window too", LAUNCH, async () => {
    const m = await measure("main", 1080, PINS.截图钉图);
    expect(m.rows).toBe(8);
    expect(m.clientHeight).toBeGreaterThan(380);
    expect(m.scrollHeight).toBeLessThanOrEqual(m.clientHeight);
  });

  // 540 是 1080p 开 200% 缩放时的 CSS 高度，钉图菜单要能整份放下的最矮的屏幕。
  for (const [pin, sections] of Object.entries(PINS)) {
    it(`fits a 540 px tall display without scrolling: ${pin}`, LAUNCH, async () => {
      const m = await measure("desktop-menu", 540, sections);
      expect(m.rows).toBe(sections.flat().length);
      expect(m.height, "pin menu is taller than the screen").toBeLessThanOrEqual(540 - PADDING);
      expect(m.scrollHeight, "pin menu scrolls").toBeLessThanOrEqual(m.clientHeight);
      expect(m.width, "wider than the menu limit").toBeLessThanOrEqual(260);
      expect(m.width).toBeGreaterThanOrEqual(252);

      // 四个图标一排、十格一排；每格整 34 px 高都能点，看得见的墨带 24 px。
      expect(m.keys.map(([height]) => height)).toEqual([36, 36, 36, 36]);
      expect(new Set(m.keys.map(([, top]) => top)).size).toBe(1);
      expect(m.cells).toHaveLength(10);
      for (const [width, height, top] of m.cells) {
        expect(width).toBeGreaterThanOrEqual(21.5);
        expect(height).toBe(34);
        expect(top).toBe(0);
      }
      expect(m.band).toBe(24);
      expect(m.edges).toEqual([0, 9]);

      // “关闭钉图”比平常的行距多隔开一截，免得误关。
      expect(m.rowGap).toBe(4);
      expect(m.slotToList).toBe(4);
      expect(m.closeGap).toBe(17);
    });
  }
});
