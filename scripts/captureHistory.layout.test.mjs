// 截图侧栏的单列轻画廊（#149）：卡宽随纸宽、最扁的卡上角钮与底条隔开、两张选中卡的选中环之间留纸、不横向溢出。
// 用 Chromium 的 --dump-dom 量真实排版（与 settingsRow.layout.test.mjs 同法，不开调试端口）。
// 界面缩放是 WebView 整体缩放，CSS 像素下的排版不变，所以只量侧栏的两种宽度：最窄 200 与平时 256（各减 8 px 桌面）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readCss = (rel) => readFileSync(join(ROOT, rel), "utf8");

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    "google-chrome",
    "chromium",
    "chromium-browser",
    "msedge",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ].filter(Boolean);
  for (const bin of candidates) {
    if (bin.includes("/") || bin.includes("\\")) {
      if (existsSync(bin)) return bin;
      continue;
    }
    try {
      const cmd = process.platform === "win32" ? "where" : "which";
      const found = execFileSync(cmd, [bin], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
        .trim()
        .split(/\r?\n/)[0];
      if (found) return found;
    } catch {
      // Try next browser binary.
    }
  }
  return null;
}

const BROWSER = findBrowser();

// 侧栏宽度（src/shell/paneFit.ts 的 SIDEBAR_WIDTH）减去右边 8 px 桌面。
const SIDEBAR_SLOTS = { narrowest: 200 - 8, initial: 256 - 8 };
// 画廊左右的边距：纸宽 196 px 以下 8 px，其余 10 px（capture-history.css）。
const gutter = (slot) => (slot <= 196 ? 8 : 10);

// 宽 3:1 的卡会夹到最扁（再被 min-height 托住），1:3 的夹到最瘦并封顶，16:9 是常见的屏幕截图。
const CARDS = [
  { id: "wide", ratio: 3, selected: true },
  { id: "screen", ratio: 16 / 9, selected: true },
  { id: "tall", ratio: 1 / 3, selected: false },
];

const THUMB = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/%3E";
const icon = '<svg width="14" height="14"></svg>';

// 与 CaptureTile 渲染出的结构一致：MediaCardFrame（surface="sheet"）加四个角上的控件。
function tile({ id, ratio, selected }) {
  const barButton = `<button type="button" class="capture-tile-bar-btn" tabindex="-1">${icon}</button>`;
  return `<div id="${id}" class="k-media-card capture-tile" data-surface="sheet"${selected ? ' data-selected="true"' : ""}
      data-id="${id}"${ratio < 0.85 ? ' data-crop="tall"' : ""} style="--capture-ratio: ${ratio}">
    <div class="k-media-card-content">
      <button type="button" class="k-media-card-open capture-tile-open"><img class="capture-tile-img" alt="" src="${THUMB}"></button>
      <div class="k-media-corner is-topStart"><button type="button" class="capture-tile-check" role="checkbox" tabindex="-1">${icon}</button></div>
      <div class="k-media-corner is-topEnd"><button type="button" class="capture-tile-remove" tabindex="-1">${icon}</button></div>
      <div class="k-media-corner is-bottomStart"><span class="capture-tile-status">${icon}</span></div>
      <div class="k-media-corner is-bottomCenter"><div class="capture-tile-bar">${barButton}${barButton}${barButton}</div></div>
    </div>
  </div>`;
}

const STYLESHEETS = [
  "src/styles/tokens.css",
  "src/styles/tokens-materials.css",
  "src/styles/base.css",
  "src/ui/ui.css",
  "src/ui/ui-dock.css",
  "src/ui/media-card.css",
  "src/desktop/capture-history.css",
];

/** 在 Chromium 里排一遍 `body`，跑 `probe`（脚本，结果写进 `result`），读回结果。 */
function dump(body, probe) {
  if (!BROWSER) throw new Error("No Chromium-based browser found for rendered layout test");
  const dir = mkdtempSync(join(tmpdir(), "kinshoko-capture-layout-"));
  const file = join(dir, "fixture.html");
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${STYLESHEETS.map(readCss).join("\n")}</style>
<style>
  html, body { margin: 0; padding: 0; width: 640px; overflow: hidden; }
  .slot { display: flex; flex-direction: column; }
  /* 与 src/shell/frame.css 的 .side-sheet > .capture-history 一样占满标题行下面的高度。 */
  .slot > .capture-history { flex: 1; min-height: 0; }
  .slot > .pane-head { flex: none; height: ${PANE_HEAD}px; }
</style>
</head>
<body>
  ${body}
  <pre id="out"></pre>
  <script>
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const result = {};
    ${probe}
    document.getElementById("out").textContent = JSON.stringify(result);
  </script>
</body>
</html>`;
  writeFileSync(file, html, "utf8");
  try {
    const dom = execFileSync(
      BROWSER,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--window-size=640,1200",
        "--dump-dom",
        pathToFileURL(file).href,
      ],
      { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
    );
    const match = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
    if (!match) throw new Error("Failed to read layout measurement from Chromium DOM");
    return JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function measure(slotWidth) {
  return dump(
    `<div class="slot" style="width: ${slotWidth}px">
    <section class="capture-history">
      <div class="capture-gallery" data-multi="true">
        <section class="capture-day">${CARDS.map(tile).join("")}</section>
      </div>
    </section>
  </div>`,
    `
    const pane = document.querySelector(".capture-history");
    const ring = (el) => {
      // 选中环是 box-shadow：2 px 纸缝加 2 px 强调色，向外共 4 px。读出最外一圈的扩展量。
      const spreads = [...getComputedStyle(el).boxShadow.matchAll(/(-?\\d+(?:\\.\\d+)?)px(?=\\s*(?:,|$))/g)].map((m) => Number(m[1]));
      return spreads.length ? Math.max(...spreads) : 0;
    };
    result.pane = { scrollWidth: pane.scrollWidth, clientWidth: pane.clientWidth };
    result.cards = {};
    for (const card of document.querySelectorAll(".capture-tile")) {
      const q = (sel) => box(card.querySelector(sel));
      result.cards[card.id] = {
        card: box(card),
        ring: ring(card.querySelector(".k-media-card-content")) || ring(card),
        check: q(".capture-tile-check"),
        remove: q(".capture-tile-remove"),
        status: q(".capture-tile-status"),
        bar: q(".capture-tile-bar"),
      };
    }`,
  );
}

// ---- 还没有截图时的空态（#151 方案 A2，位置甲）：与 src/desktop/CaptureEmpty.tsx 渲染出的结构一致 ----

// 侧栏纸：平时 248 × 720（窗 720 高）与最窄最矮 192 × 464（窗 480 高）；纸上 56 px 标题行，下面是截图面板。
const PANE_HEAD = 56;
const EMPTY_SHEETS = { initial: { width: 248, height: 720 }, narrowest: { width: 192, height: 464 } };

// 用英文文案：主钮与说明都比中文长，最容易折行或撑宽。`keys` 是快捷键的几枚键帽。
const LONG_KEYS = ["Ctrl", "Alt", "Shift", "Super", "PrintScreen"];
const empty = (keys) => `<div class="capture-empty">
  <svg class="capture-empty-art is-a2" viewBox="0 0 148 94" fill="none" aria-hidden="true">
    <defs>
      <clipPath id="clip"><rect x="0.5" y="0.5" width="147" height="93" rx="10" /></clipPath>
      <mask id="veil" maskUnits="userSpaceOnUse" x="0" y="0" width="148" height="94">
        <rect x="0" y="0" width="148" height="94" fill="white" />
        <rect x="56.5" y="13.5" width="76" height="54" rx="1.5" fill="black" />
      </mask>
    </defs>
    <rect class="a2-frame" x="0.5" y="0.5" width="147" height="93" rx="10" />
    <g clip-path="url(#clip)">
      <circle class="a2-sun" cx="108" cy="33" r="9" />
      <path class="a2-hill is-far" d="M0 74 L34 44 L62 64 L92 38 L148 76 V94 H0 Z" />
      <path class="a2-hill is-near" d="M0 84 L46 62 L84 82 L116 66 L148 84 V94 H0 Z" />
      <rect class="a2-veil" x="0" y="0" width="148" height="94" mask="url(#veil)" />
    </g>
    <rect class="a2-crop" x="56.5" y="13.5" width="76" height="54" rx="1.5" />
    <g class="a2-handles">
      <rect x="55" y="12" width="3" height="3" rx="1" /><rect x="131" y="12" width="3" height="3" rx="1" />
      <rect x="131" y="66" width="3" height="3" rx="1" /><rect x="55" y="66" width="3" height="3" rx="1" />
    </g>
  </svg>
  <div class="capture-empty-copy">
    <p class="capture-empty-title">Nothing captured yet</p>
    <p class="k-description capture-empty-desc">Capture an area to pin or collect</p>
  </div>
  <div class="capture-empty-action">
    <button type="button" class="k-btn is-primary capture-empty-btn"><svg width="15" height="15"></svg><span class="k-label">Capture screen</span></button>
    <p class="k-description capture-empty-shortcut"><span>Press</span><span class="k-keys">${keys.map((key) => `<kbd class="k-key">${key}</kbd>`).join("")}</span><span>anytime</span></p>
  </div>
</div>`;

function measureEmpty({ width, height }, keys = ["F1"]) {
  return dump(
    `<div class="slot" style="width: ${width}px; height: ${height}px">
    <header class="pane-head"></header>
    <section class="capture-history">${empty(keys)}</section>
  </div>`,
    `
    const sheet = document.querySelector(".slot");
    const pane = document.querySelector(".capture-history");
    const empty = document.querySelector(".capture-empty");
    const button = document.querySelector(".capture-empty-btn");
    const label = button.querySelector(".k-label");
    const style = getComputedStyle(empty);
    const root = getComputedStyle(document.documentElement);
    result.sheet = box(sheet);
    result.pane = box(pane);
    result.scroll = {
      scrollWidth: pane.scrollWidth, clientWidth: pane.clientWidth,
      scrollHeight: pane.scrollHeight, clientHeight: pane.clientHeight,
    };
    result.padding = { top: parseFloat(style.paddingTop), bottom: parseFloat(style.paddingBottom) };
    result.art = box(document.querySelector(".capture-empty-art"));
    result.action = box(document.querySelector(".capture-empty-action"));
    result.button = box(button);
    // 标签是弹性项，自己的矩形总是一块；按文字的行盒数行数。
    const text = document.createRange();
    text.selectNodeContents(label);
    result.label = { lines: text.getClientRects().length, scrollWidth: button.scrollWidth, clientWidth: button.clientWidth };
    result.shortcut = box(document.querySelector(".capture-empty-shortcut"));
    // 焦点环向外伸出的距离：--focus-ring 的线宽加 --focus-offset（src/styles/tokens.css）。
    result.ring = parseFloat(root.getPropertyValue("--focus-ring")) + parseFloat(root.getPropertyValue("--focus-offset"));`,
  );
}

const inside = (inner, outer) =>
  inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;
const near = (a, b) => Math.abs(a - b) < 0.5;

describe.runIf(BROWSER !== null)("capture history single-column gallery in Chromium (#149)", () => {
  for (const [label, width] of Object.entries(SIDEBAR_SLOTS)) {
    it(`fills one column at the ${label} sidebar (${width}px) without horizontal overflow`, () => {
      const { pane, cards } = measure(width);
      expect(pane.scrollWidth, `${label} pane scroll width`).toBeLessThanOrEqual(pane.clientWidth);
      const cardWidth = width - 2 * gutter(width);
      for (const { id } of CARDS) {
        const c = cards[id];
        expect(c, `${label} ${id} measured`).toBeTruthy();
        expect(near(c.card.width, cardWidth), `${label} ${id} width ${c.card.width} = ${cardWidth}`).toBe(true);
        expect(c.card.left, `${label} ${id} left gutter`).toBeCloseTo(gutter(width), 0);
        for (const part of ["check", "remove", "status", "bar"])
          expect(inside(c[part], c.card), `${label} ${id} ${part} inside card`).toBe(true);
      }
      // 最瘦的卡封顶：窄栏 196 px，平时 232 px。
      expect(cards.tall.card.height, `${label} tall capped`).toBeLessThanOrEqual(width <= 196 ? 196 : 232);
    });

    it(`keeps 8px between the corners and the bar on the flattest card at the ${label} sidebar (${width}px)`, () => {
      const { cards } = measure(width);
      const flat = cards.wide;
      expect(flat.card.height, `${label} flattest card held by min-height`).toBeGreaterThanOrEqual(76);
      for (const corner of ["check", "remove"])
        expect(flat.bar.top - flat[corner].bottom, `${label} ${corner} to bar`).toBeGreaterThanOrEqual(8);
      // 只有一枚图标的状态胶囊与底条横向不相交；两枚都在时窄栏会挨上底条，靠悬停时胶囊让开（capture-history.css）。
      expect(flat.status.right, `${label} status left of bar`).toBeLessThanOrEqual(flat.bar.left);
    });

    it(`leaves paper between the selection rings of two selected cards at the ${label} sidebar (${width}px)`, () => {
      const { cards } = measure(width);
      const ring = Math.max(cards.wide.ring, cards.screen.ring);
      expect(ring, `${label} selection ring drawn`).toBeGreaterThanOrEqual(4);
      const gap = cards.screen.card.top - cards.wide.card.bottom;
      expect(gap - 2 * ring, `${label} paper between rings`).toBeGreaterThanOrEqual(2);
    });
  }
});

describe.runIf(BROWSER !== null)("capture history empty state in Chromium (#151)", () => {
  for (const [label, sheet] of Object.entries(EMPTY_SHEETS)) {
    const size = `${sheet.width} × ${sheet.height}`;
    it(`splits the free space 1:2 above and below the content at the ${label} sheet (${size})`, () => {
      const m = measureEmpty(sheet);
      expect(m.pane.height, `${label} pane fills the sheet under the head`).toBeCloseTo(sheet.height - PANE_HEAD, 0);
      const above = m.art.top - m.pane.top - m.padding.top;
      const below = m.pane.bottom - m.padding.bottom - m.action.bottom;
      expect(above, `${label} space above`).toBeGreaterThan(0);
      expect(Math.abs(below - 2 * above), `${label} below ${below} = 2 × above ${above}`).toBeLessThan(1.5);
      if (label === "initial") {
        // 位置甲：内容块的中点落在纸高约 44.7%（规格实测 44.5%），留一点字体差。
        const centre = ((m.art.top + m.action.bottom) / 2 - m.sheet.top) / sheet.height;
        expect(centre, `${label} content centre ${centre}`).toBeGreaterThan(0.42);
        expect(centre, `${label} content centre ${centre}`).toBeLessThan(0.47);
      }
    });

    it(`fits without scrolling and keeps the button on one line at the ${label} sheet (${size})`, () => {
      const m = measureEmpty(sheet);
      expect(m.scroll.scrollWidth, `${label} no horizontal overflow`).toBeLessThanOrEqual(m.scroll.clientWidth);
      expect(m.scroll.scrollHeight, `${label} no vertical overflow`).toBeLessThanOrEqual(m.scroll.clientHeight);
      expect(m.label.lines, `${label} button label on one line`).toBe(1);
      expect(m.label.scrollWidth, `${label} button label not clipped`).toBeLessThanOrEqual(m.label.clientWidth);
      expect(m.button.height, `${label} 32px button`).toBeCloseTo(32, 0);
      expect(m.shortcut.right, `${label} shortcut line inside pane`).toBeLessThanOrEqual(m.pane.right);
      // 焦点环（向外 4 px）不越出纸面。
      expect(m.ring, `${label} focus ring read`).toBeGreaterThan(0);
      expect(m.button.left - m.ring, `${label} ring left`).toBeGreaterThanOrEqual(m.pane.left);
      expect(m.button.right + m.ring, `${label} ring right`).toBeLessThanOrEqual(m.pane.right);
    });
  }

  it("wraps a long custom shortcut between keycaps at the narrowest sheet", () => {
    const m = measureEmpty(EMPTY_SHEETS.narrowest, LONG_KEYS);
    expect(m.scroll.scrollWidth, "no horizontal overflow").toBeLessThanOrEqual(m.scroll.clientWidth);
    expect(m.shortcut.left, "shortcut line inside pane").toBeGreaterThanOrEqual(m.pane.left);
    expect(m.shortcut.right, "shortcut line inside pane").toBeLessThanOrEqual(m.pane.right);
    expect(m.shortcut.height, "keycaps wrapped onto more than one row").toBeGreaterThan(30);
  });
});
