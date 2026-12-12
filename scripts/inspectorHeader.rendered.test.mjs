import { describe, expect, it } from "vitest";
import enWorkspace from "../src/i18n/locales/en/workspace";
import zhWorkspace from "../src/i18n/locales/zh-CN/workspace";
import { clampInspectorWidth, INSPECTOR_WIDTH } from "../src/shell/InspectorResizer";
import { fitPanes, floatingInspectorWidth, inspectorFloats, isNarrow } from "../src/shell/paneFit";
import { UI_SCALE_LEVELS } from "../src/shell/uiScale";
import { appStyles, browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

const STYLES = appStyles(
  [
    "src/styles/tokens.css",
    "src/styles/tokens-materials.css",
    "src/styles/base.css",
    "src/ui/ui.css",
    "src/shell/frame.css",
    "src/viewer/viewer.css",
    "src/shell/inspector.css",
    "src/wall/wall.css",
  ],
  { inlineFonts: true },
);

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
    const buttons = [...panel.querySelectorAll(".insp-head button")].map((button) => button.getBoundingClientRect());
    return {
      width: Number(panel.dataset.width),
      lang: panel.lang,
      lines: range.getClientRects().length,
      textFits: text.left >= box.left - 0.02 && text.right <= box.right + 0.02,
      controlsInside: close.right <= head.right + 0.02,
      fullButtonTargets:
        buttons.length === 4 &&
        buttons.every(
          (button, index) =>
            button.width === 32 &&
            button.height === 32 &&
            button.left >= (index === 0 ? head.left : buttons[index - 1].right) &&
            button.right <= head.right &&
            button.top >= head.top &&
            button.bottom <= head.bottom,
        ),
    };
  });
}

const headerMarkup = (panelWidths) =>
  panelWidths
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
  const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="header.css"><pre id="geometry"></pre>
      ${markup}
      <script>
        document.fonts.ready.then(() => {
          document.getElementById("geometry").textContent = JSON.stringify((${measureFn})());
        });
      </script>`;
  return readProbe(await dumpDom(page, { files: { "header.css": STYLES }, virtualTimeBudget: 3000 }), "geometry");
}

const brokenHeaders = (headers) =>
  headers
    .filter(({ lines, textFits, controlsInside }) => lines !== 1 || !textFits || !controlsInside)
    .map(
      ({ width, lang, lines, controlsInside }) =>
        `${lang} ${width}px: ${lines} lines${controlsInside ? "" : ", controls overflow"}`,
    );

describe.runIf(browserAvailable())("Details header rendered geometry", () => {
  let headers;
  it("keeps the panel title on one line beside the window controls at every scale and window width the panel gets 280", {
    timeout: 60000,
  }, async () => {
    headers ??= render(headerMarkup(widths), measure);
    const full = (await headers).filter(({ width }) => width >= INSPECTOR_WIDTH.min);
    expect(brokenHeaders(full), `panel widths checked: ${INSPECTOR_WIDTH.min}–${widths.at(-1)} px`).toEqual([]);
  });

  it("keeps the panel title on one line in an 872 × 792 window at 200% (856 client px)", {
    timeout: 60000,
  }, async () => {
    headers ??= render(headerMarkup(widths), measure);
    const width = shownInspectorWidth(856, 200, false);
    const reported = (await headers).filter((header) => header.width === width);
    expect(reported.map(({ lang }) => lang)).toEqual(["en", "zh-CN"]);
    expect(brokenHeaders(reported), `panel ${width}px`).toEqual([]);
  });

  it("gives all four buttons room at 640 client px and 200% in either Details panel", { timeout: 60000 }, async () => {
    const library = shownInspectorWidth(640, 200, false);
    const subscriptions = clampInspectorWidth(INSPECTOR_WIDTH.initial, 320);
    const headers = await render(headerMarkup([library, subscriptions]), measure);
    expect(headers).toHaveLength(4);
    for (const header of headers) {
      expect(header, `${header.lang}, panel ${header.width}px`).toMatchObject({
        lines: 0,
        fullButtonTargets: true,
      });
    }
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

describe.runIf(browserAvailable())("floating Details panel rendered geometry", () => {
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
