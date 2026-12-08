// 钉图的右键菜单（src/desktop/PinMenu.tsx）在钉图菜单窗口里弹出，窗口铺满整台显示器。
// 主窗口的级联菜单最高 420 px（src/ui/menu.css），钉图菜单有十几行，按那个上限会在菜单里出一条竖向滚动条。
// 用 Chromium 的 --dump-dom 量真实排版（与 deskCard.layout.test.mjs 同法，不开调试端口）。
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
function measure(view, height) {
  if (!BROWSER) throw new Error("No Chromium-based browser found for rendered layout test");
  const dir = mkdtempSync(join(tmpdir(), "kinshoko-pin-menu-layout-"));
  const file = join(dir, "fixture.html");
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
  writeFileSync(file, html, "utf8");
  try {
    const dom = execFileSync(
      BROWSER,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        `--window-size=800,${height}`,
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

describe.runIf(BROWSER !== null)("pin menu height in Chromium", () => {
  it("would scroll under the main window's menu cap (the fixture is long enough)", () => {
    const m = measure("main", 1080);
    expect(m.rows).toBe(13);
    expect(m.scrollHeight).toBeGreaterThan(m.clientHeight);
  });

  // 1080 是常见显示器；720 是 1080p 开 150% 缩放时的 CSS 高度。
  for (const height of [1080, 720]) {
    it(`shows every row without a scrollbar on a ${height} px tall display`, () => {
      const m = measure("desktop-menu", height);
      expect(m.rows).toBe(13);
      expect(m.scrollHeight, "pin menu scrolls").toBeLessThanOrEqual(m.clientHeight);
    });
  }
});
