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

function measure(slotWidth) {
  if (!BROWSER) throw new Error("No Chromium-based browser found for rendered layout test");
  const dir = mkdtempSync(join(tmpdir(), "kinshoko-capture-layout-"));
  const file = join(dir, "fixture.html");
  const css = [
    readCss("src/styles/tokens.css"),
    readCss("src/styles/tokens-materials.css"),
    readCss("src/styles/base.css"),
    readCss("src/ui/ui.css"),
    readCss("src/ui/ui-dock.css"),
    readCss("src/ui/media-card.css"),
    readCss("src/desktop/capture-history.css"),
  ].join("\n");
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${css}</style>
<style>
  html, body { margin: 0; padding: 0; width: 640px; overflow: hidden; }
  .slot { width: ${slotWidth}px; display: flex; flex-direction: column; }
</style>
</head>
<body>
  <div class="slot">
    <section class="capture-history">
      <div class="capture-gallery" data-multi="true">
        <section class="capture-day">${CARDS.map(tile).join("")}</section>
      </div>
    </section>
  </div>
  <pre id="out"></pre>
  <script>
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const pane = document.querySelector(".capture-history");
    const ring = (el) => {
      // 选中环是 box-shadow：2 px 纸缝加 2 px 强调色，向外共 4 px。读出最外一圈的扩展量。
      const spreads = [...getComputedStyle(el).boxShadow.matchAll(/(-?\\d+(?:\\.\\d+)?)px(?=\\s*(?:,|$))/g)].map((m) => Number(m[1]));
      return spreads.length ? Math.max(...spreads) : 0;
    };
    const result = {
      pane: { scrollWidth: pane.scrollWidth, clientWidth: pane.clientWidth },
      cards: {},
    };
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
    }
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
