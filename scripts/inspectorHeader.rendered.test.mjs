import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import enWorkspace from "../src/i18n/locales/en/workspace";
import zhWorkspace from "../src/i18n/locales/zh-CN/workspace";
import { clampInspectorWidth, INSPECTOR_WIDTH } from "../src/shell/InspectorResizer";
import { fitPanes, floatingInspectorWidth, inspectorFloats, isNarrow } from "../src/shell/paneFit";
import { UI_SCALE_LEVELS } from "../src/shell/uiScale";

const browser = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

const css = (path) =>
  readFileSync(resolve(import.meta.dirname, "..", path), "utf8").replaceAll(/url\("\/fonts\/(.*?)"\)/g, (_, font) => {
    const data = readFileSync(resolve(import.meta.dirname, "../public/fonts", font)).toString("base64");
    return `url("data:font/woff2;base64,${data}")`;
  });

/** 栏（.rail）的宽度，工作区在它右边。 */
const RAIL = 56;
/** 主窗口最窄 640（物理像素）。 */
const WINDOW_MIN = 640;

/** 主窗口在这个界面缩放、这个窗口宽度下，详情面板实际画多宽（与 LibraryWorkspace 的 fitPanel 同一算法）。 */
function shownInspectorWidth(windowWidth, scale, paneOpen) {
  const viewport = Math.floor((windowWidth * 100) / scale);
  const body = viewport - RAIL;
  const width = clampInspectorWidth(INSPECTOR_WIDTH.initial, viewport);
  return inspectorFloats(body)
    ? floatingInspectorWidth(body, width)
    : fitPanes(body, width, paneOpen && !isNarrow(body, width)).inspector;
}

const widths = [
  ...new Set(
    UI_SCALE_LEVELS.flatMap((scale) =>
      Array.from({ length: (1280 - WINDOW_MIN) / 2 + 1 }, (_, step) => WINDOW_MIN + step * 2).flatMap((windowWidth) =>
        [false, true].map((paneOpen) => shownInspectorWidth(windowWidth, scale, paneOpen)),
      ),
    ),
  ),
].sort((a, b) => a - b);

function measure() {
  return [...document.querySelectorAll(".inspector")].map((panel) => {
    const head = panel.querySelector(".insp-head").getBoundingClientRect();
    const title = panel.querySelector(".insp-title");
    const box = title.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(title);
    const text = range.getBoundingClientRect();
    const close = panel.querySelector(".k-win-btn.is-close").getBoundingClientRect();
    return {
      width: Number(panel.dataset.width),
      lang: panel.lang,
      lines: range.getClientRects().length,
      textFits: text.left >= box.left - 0.02 && text.right <= box.right + 0.02,
      controlsInside: close.right <= head.right + 0.02,
    };
  });
}

const headerMarkup = widths
  .flatMap((width) =>
    [
      ["en", enWorkspace.inspector.title],
      ["zh-CN", zhWorkspace.inspector.title],
    ].map(
      ([lang, title]) => `
        <aside class="inspector" lang="${lang}" data-width="${width}" style="--inspector-width:${width}px">
          <header class="insp-head">
            <button type="button" class="k-icon-btn"><svg width="16" height="16" aria-hidden="true"></svg></button>
            <span class="insp-title">${title}</span>
            <div class="k-win-ctrls">
              <span class="k-win-div" aria-hidden="true"></span>
              <button type="button" class="k-win-btn"></button>
              <button type="button" class="k-win-btn"></button>
              <button type="button" class="k-win-btn is-close"></button>
            </div>
          </header>
        </aside>`,
    ),
  )
  .join("");

async function render(markup, measureFn) {
  const profile = mkdtempSync(join(tmpdir(), "kinshoko-inspector-header-"));
  try {
    const page = join(profile, "header.html");
    writeFileSync(
      join(profile, "header.css"),
      `
      @layer tokens, base, ui, layout, feature;
      @layer tokens { ${css("src/styles/tokens.css")} ${css("src/styles/tokens-materials.css")} }
      @layer base { ${css("src/styles/base.css")} }
      @layer ui { ${css("src/ui/ui.css")} }
      @layer layout { ${css("src/shell/frame.css")} }
      @layer feature { ${css("src/viewer/viewer.css")} ${css("src/shell/inspector.css")} ${css("src/wall/wall.css")} }`,
    );
    writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="header.css"><pre id="geometry"></pre>
      ${markup}
      <script>
        document.fonts.ready.then(() => {
          document.getElementById("geometry").textContent = JSON.stringify((${measureFn})());
        });
      </script>`,
    );
    const { stdout } = await promisify(execFile)(
      browser,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--no-first-run",
        "--disable-extensions",
        "--virtual-time-budget=3000",
        `--user-data-dir=${profile}`,
        "--dump-dom",
        pathToFileURL(page).href,
      ],
      { timeout: 45000, maxBuffer: 16 * 1024 * 1024 },
    );
    const geometry = stdout.match(/<pre id="geometry">(.+?)<\/pre>/)?.[1];
    if (!geometry) throw new Error("Missing geometry from headless browser");
    return JSON.parse(geometry);
  } finally {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Edge helper processes can briefly hold profile files after the browser exits.
    }
  }
}

const brokenHeaders = (headers) =>
  headers
    .filter(({ lines, textFits, controlsInside }) => lines !== 1 || !textFits || !controlsInside)
    .map(
      ({ width, lang, lines, controlsInside }) =>
        `${lang} ${width}px: ${lines} lines${controlsInside ? "" : ", controls overflow"}`,
    );

describe.skipIf(!browser)("Details header rendered geometry", () => {
  let headers;
  it("keeps the panel title on one line beside the window controls at every scale and window width the panel gets 280", {
    timeout: 60000,
  }, async () => {
    headers ??= render(headerMarkup, measure);
    const full = (await headers).filter(({ width }) => width >= INSPECTOR_WIDTH.min);
    expect(brokenHeaders(full), `panel widths checked: ${INSPECTOR_WIDTH.min}–${widths.at(-1)} px`).toEqual([]);
  });

  it("keeps the panel title on one line in an 872 × 792 window at 200% (856 client px)", {
    timeout: 60000,
  }, async () => {
    headers ??= render(headerMarkup, measure);
    const width = shownInspectorWidth(856, 200, false);
    const reported = (await headers).filter((header) => header.width === width);
    expect(reported.map(({ lang }) => lang)).toEqual(["en", "zh-CN"]);
    expect(brokenHeaders(reported), `panel ${width}px`).toEqual([]);
  });
});

/** 工作区 380（200% 缩放、872 宽窗口）里浮起的详情面板：主区宽度与没开面板时相同，面板盖在主区右边。 */
function measureFloat() {
  const [alone, withPanel] = [...document.querySelectorAll(".app-body")].map((body) => body.querySelector(".app-main"));
  const main = withPanel.getBoundingClientRect();
  const panel = document.querySelector(".inspector").getBoundingClientRect();
  return {
    mainWidthAlone: alone.getBoundingClientRect().width,
    mainWidthWithPanel: main.width,
    panelWidth: panel.width,
    panelOverMain: panel.left < main.right,
  };
}

const floatMarkup = `
  <div class="app-body" style="width:380px;height:400px"><main class="app-main"></main></div>
  <div class="app-body" style="width:380px;height:400px">
    <main class="app-main"></main>
    <aside class="inspector" data-float data-collapsed="false" style="--inspector-width:280px"></aside>
  </div>`;

describe.skipIf(!browser)("floating Details panel rendered geometry", () => {
  it("floats over the main area instead of taking its width", { timeout: 60000 }, async () => {
    expect(await render(floatMarkup, measureFloat)).toEqual({
      mainWidthAlone: 372,
      mainWidthWithPanel: 372,
      panelWidth: 272,
      panelOverMain: true,
    });
  });

  it("leaves the library viewer the part of the wall the panel does not cover", { timeout: 60000 }, async () => {
    const viewerMarkup = `
      <div class="app-body" style="width:380px;height:400px;--inspector-width:280px">
        <main class="app-main"><div class="wall-host"><section class="viewer"></section></div></main>
        <aside class="inspector" data-float data-collapsed="false"></aside>
      </div>`;
    const edges = () => {
      const viewer = document.querySelector(".viewer").getBoundingClientRect();
      const panel = document.querySelector(".inspector").getBoundingClientRect();
      return { viewerRight: viewer.right, panelLeft: panel.left };
    };
    expect(await render(viewerMarkup, edges)).toEqual({ viewerRight: 108, panelLeft: 108 });
  });
});
