import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "vite";
import { clampInspectorWidth } from "../src/shell/InspectorResizer";
import { floatingInspectorWidth } from "../src/shell/paneFit";
import { appStyles, browserAvailable, dumpDom, readProbe } from "./layoutHarness.mjs";

// 按主窗口样式入口的层与次序拼：frame.css 在 layout 层，viewer.css 在 feature 层（layoutHarness.mjs 的 appStyles）。
const STYLES = appStyles([
  "src/styles/tokens.css",
  "src/styles/tokens-materials.css",
  "src/styles/base.css",
  "src/ui/ui.css",
  "src/ui/ui-dock.css",
  "src/ui/menu.css",
  "src/shell/frame.css",
  "src/viewer/viewer.css",
]);
const formats = [
  [9, 16],
  [2, 3],
  [1, 1],
  [4, 3],
  [3, 2],
  [16, 9],
  [21, 9],
  [1, 5],
];
const wide = formats.map(([w, h], index) => ({
  label: w + "×" + h,
  w,
  h,
  width: 1440,
  scale: 1,
  stageWidth: 1120,
  navigation: index % 2 ? "long" : "short",
}));
const cases = [168, 292, 336].map((stageWidth) => ({ label: stageWidth + " px", width: 800, stageWidth, scale: 1 }));
const navigationCases = [96, 112, 128, 142, 154, 176, 196, 221, 231, 251, 320, 440].map((stageWidth) => ({
  label: stageWidth + " px with navigation",
  width: Math.max(640, 2 * (stageWidth + 72)),
  stageWidth,
  scale: 2,
  navigation: "long",
}));
/**
 * 200% 缩放、详情面板浮在图片墙上（与 LibraryWorkspace 的 fitPanel 同一算法）：主区是工作区减去右边距，
 * 查看器停在面板左边。856 是 872 × 792 窗口的内容区宽度，640 是最窄的窗口。
 */
const floatingCases = [640, 704, 768, 856].map((width) => {
  const viewport = width / 2;
  const body = viewport - 56;
  const panel = floatingInspectorWidth(body, clampInspectorWidth(320, viewport));
  return {
    label: `${width} client px at 200% beside floating Details`,
    width,
    stageWidth: body - 8,
    viewerWidth: body - panel + 8,
    scale: 2,
    navigation: "short",
  };
});
const allCases = [...wide, ...cases, ...navigationCases, ...floatingCases];

async function render() {
  const bundle = await build({
    root: resolve(import.meta.dirname, ".."),
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      write: false,
      lib: { entry: resolve(import.meta.dirname, "viewerDock.fixture.tsx"), name: "fixture", formats: ["iife"] },
    },
  });
  const script = bundle[0].output.find((chunk) => chunk.type === "chunk").code.replaceAll("</script", "<\\/script");
  const styles = `<style>
    ${STYLES}
    #fixture { position: absolute; top: 54px; bottom: 4px; left: 56px; overflow: hidden; }
    #details { position: absolute; top: 54px; bottom: 4px; right: 8px; z-index: 30; }
    </style>`;
  const html = `<!doctype html><meta charset="utf-8">
    <pre id="geometry">null</pre>
    <script>
      const results = [];
      addEventListener("message", ({ source, data }) => {
        const index = [...document.querySelectorAll("iframe")].findIndex((frame) => frame.contentWindow === source);
        if (index < 0) return;
        results[index] = data;
        document.getElementById("geometry").textContent = JSON.stringify(results);
      });
    </script>
    ${allCases
      .map(
        ({ width, scale }, index) =>
          `<iframe style="border:0; width:${width / scale}px; height:${800 / scale}px" src="case-${index}.html"></iframe>`,
      )
      .join("")}`;
  // 每个用例一页，由上面的总页面用 iframe 并排打开，一次启动量完。
  const files = Object.fromEntries(
    allCases.map(({ width, scale, stageWidth, viewerWidth, navigation, w = 1, h = 1 }, index) => [
      `case-${index}.html`,
      `<!doctype html><meta charset="utf-8">${styles}
        <div id="fixture" data-w="${w}" data-h="${h}"${navigation ? ` class="app-main main" data-counter="${navigation}"` : ""} style="width:${stageWidth}px"></div>
        ${
          viewerWidth
            ? `<style>#fixture > .viewer { right: ${stageWidth - viewerWidth}px; }</style>
               <aside id="details" style="left:${56 + viewerWidth}px;right:auto;width:${stageWidth - viewerWidth + 8}px"></aside>`
            : navigation
              ? `<aside id="details" style="width:${width / scale - stageWidth - 72}px"></aside>`
              : ""
        }
        <script>addEventListener("error", ({ message }) => parent.postMessage({ error: message }, "*"));</script>
        <script>${script}</script>`,
    ]),
  );
  const dom = await dumpDom(html, { files, windowSize: [1440, 800], virtualTimeBudget: 3000 });
  const results = readProbe(dom, "geometry");
  if (!results || results.filter(Boolean).length !== allCases.length)
    throw new Error("Incomplete viewer geometry results");
  if (results.some((result) => result.error)) throw new Error(JSON.stringify(results.map((result) => result.error)));
  return results;
}

describe.runIf(browserAvailable())("viewer top row", () => {
  let measurements;
  it.each(allCases)("keeps Fit below a single row at $label", { timeout: 60000 }, async (entry) => {
    measurements ??= render();
    const results = await measurements;
    const { stage, bar, buttons, controls, image, menu, background, grounds, counter, navigation } =
      results[allCases.indexOf(entry)];
    expect(bar.height).toBe(56);
    expect(stage.top).toBe(bar.bottom);
    expect(image.top).toBeGreaterThanOrEqual(stage.top);
    expect(image.bottom).toBeLessThanOrEqual(stage.bottom);
    expect(image.left).toBeGreaterThanOrEqual(stage.left);
    expect(image.right).toBeLessThanOrEqual(stage.right);
    for (const axis of ["x", "y"]) {
      const size = axis === "x" ? "width" : "height";
      expect(Math.abs(image[axis] + image[size] / 2 - stage[axis] - stage[size] / 2)).toBeLessThanOrEqual(0.51);
    }
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.top).toBe(bar.top + 12);
      expect(button.height).toBe(32);
      expect(button.left).toBeGreaterThanOrEqual(bar.left);
      expect(button.right).toBeLessThanOrEqual(bar.right);
    }
    for (const button of controls) {
      expect(button.width).toBe(32);
      expect(button.reachable).toBe(true);
    }
    if (entry.navigation && bar.width >= 278) expect(navigation.width).toBeGreaterThan(0);
    if (entry.navigation && bar.width >= 414)
      expect(counter).toBe(entry.navigation === "long" ? "23,456 / 100,000" : "2 / 3");
    if (wide.includes(entry)) {
      expect(buttons).toEqual(results[0].buttons);
      expect(controls.map((c) => c.id)).toEqual([
        "fit",
        "pixels",
        "flip",
        "grayscale",
        "crop",
        "pin",
        "ground",
        "inspector",
      ]);
    } else expect(controls.at(-1).id).toBe("overflow");
    if (cases.includes(entry)) {
      expect(grounds).toBe(4);
      for (const popup of [menu, background]) {
        expect(popup.left).toBeGreaterThanOrEqual(0);
        expect(popup.top).toBeGreaterThanOrEqual(0);
        expect(popup.right).toBeLessThanOrEqual(entry.width / entry.scale);
        expect(popup.bottom).toBeLessThanOrEqual(800 / entry.scale);
      }
    }
  });
});
