// 截图面板的行布局（#731）：删除按钮压在行的右上角，名称、读数与操作按钮都不能和它重叠。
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

// 名称取各语言里最长的写法；CI 机器可能没有中文字体，所以也放一条只有拉丁字母与数字的。
const ROWS = [
  { id: "zh-date", name: "截图 2025/12/31 23:59", meta: ["3840 × 2160", "12 天前", "已钉住"] },
  { id: "en-date", name: "Screenshot Dec 31, 2025, 11:59 PM", meta: ["3840 × 2160", "12 days ago", "Pinned"] },
  { id: "digits", name: "Screenshot 2025/12/31 23:59:59", meta: ["10000 × 10000", "just now"] },
  { id: "short", name: "截图 09:05", meta: ["412 × 380", "刚刚"] },
];

// 缩略图给一张真实的 64 × 64 图，免得没有 src 的 img 按零宽排版、替文字多让出位置。
const THUMB = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/%3E";

function row({ id, name, meta }) {
  const action = '<button type="button" class="k-icon-btn is-sm"><svg width="14" height="14"></svg></button>';
  return `<li id="${id}" class="capture-history-item">
    <img alt="" src="${THUMB}">
    <div class="capture-history-text">
      <span class="capture-history-name">${name}</span>
      <span class="capture-history-meta k-parts">${meta.map((m) => `<span>${m}</span>`).join("")}</span>
      <span class="capture-history-actions">${action}${action}${action}</span>
    </div>
    <button type="button" class="k-icon-btn capture-history-delete"><svg width="14" height="14"></svg></button>
  </li>`;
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
    readCss("src/ui/dialogs-tasks.css"),
    readCss("src/desktop/capture-history.css"),
  ].join("\n");
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>${css}</style>
<style>
  html, body { margin: 0; padding: 0; width: 640px; height: 800px; overflow: hidden; }
  .slot { width: ${slotWidth}px; display: flex; flex-direction: column; }
</style>
</head>
<body>
  <div class="slot">
    <section class="capture-history">
      <ul class="capture-history-list">${ROWS.map(row).join("")}</ul>
    </section>
  </div>
  <pre id="out"></pre>
  <script>
    const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const textBoxes = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).map(box);
    };
    const result = {};
    for (const item of document.querySelectorAll(".capture-history-item")) {
      const style = getComputedStyle(item);
      const itemBox = item.getBoundingClientRect();
      result[item.id] = {
        item: box(itemBox),
        contentRight: itemBox.right - parseFloat(style.paddingRight),
        thumbWidth: item.querySelector("img").getBoundingClientRect().width,
        remove: box(item.querySelector(".capture-history-delete").getBoundingClientRect()),
        name: textBoxes(item.querySelector(".capture-history-name")),
        nameLines: new Set(textBoxes(item.querySelector(".capture-history-name")).map((r) => Math.round(r.top))).size,
        meta: [...item.querySelectorAll(".capture-history-meta > span")].flatMap(textBoxes),
        actions: [...item.querySelectorAll(".capture-history-actions > button")].map((b) =>
          box(b.getBoundingClientRect()),
        ),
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
        "--window-size=640,800",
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

const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe.runIf(BROWSER !== null)("capture history row layout in Chromium (#731)", () => {
  for (const [label, width] of Object.entries(SIDEBAR_SLOTS)) {
    it(`keeps the delete button clear of every text and action at the ${label} sidebar (${width}px)`, () => {
      const rows = measure(width);
      for (const { id } of ROWS) {
        const r = rows[id];
        expect(r, `${label} ${id} measured`).toBeTruthy();
        expect(r.name.length, `${label} ${id} name rendered`).toBeGreaterThan(0);
        expect(r.meta.length, `${label} ${id} meta rendered`).toBeGreaterThan(0);
        expect(r.thumbWidth, `${label} ${id} thumbnail width`).toBe(64);
        // 按钮仍在行里，没有被挤出或缩小。
        expect(r.remove.right - r.remove.left, `${label} ${id} delete width`).toBe(24);
        expect(r.remove.bottom - r.remove.top, `${label} ${id} delete height`).toBe(24);
        expect(r.remove.right, `${label} ${id} delete inside row`).toBeLessThanOrEqual(r.item.right);
        expect(r.remove.top, `${label} ${id} delete inside row`).toBeGreaterThanOrEqual(r.item.top);
        for (const [part, boxes] of [
          ["name", r.name],
          ["meta", r.meta],
          ["action", r.actions],
        ]) {
          for (const b of boxes) {
            expect(overlaps(b, r.remove), `${label} ${id} ${part} ${JSON.stringify(b)} overlaps delete`).toBe(false);
          }
        }
        // 操作按钮没有因为让位被挤出行外。
        for (const b of r.actions)
          expect(b.right, `${label} ${id} action inside row`).toBeLessThanOrEqual(r.contentRight);
      }
    });
  }

  it("leaves a short name on one line at the initial sidebar", () => {
    const rows = measure(SIDEBAR_SLOTS.initial);
    expect(rows.short.nameLines).toBe(1);
  });
});
