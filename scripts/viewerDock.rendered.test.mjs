import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { build } from "vite";
import { clampInspectorWidth } from "../src/shell/InspectorResizer";
import { floatingInspectorWidth } from "../src/shell/paneFit";

const browser = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));

const css = (path) => readFileSync(resolve(import.meta.dirname, "..", path), "utf8");
const controls = ["fit", "pixels", "flip", "crop", "pin", "ground", "inspector"];
const cases = [
  {
    label: "1024 × 800 at 200%",
    width: 1024,
    scale: 2,
    stageWidth: 168,
    visible: ["fit", "pixels", "overflow"],
  },
  { label: "872 × 800 at 200%", width: 872, scale: 2, stageWidth: 92, visible: ["overflow"] },
  { label: "704 × 800 at 200%", width: 704, scale: 2, stageWidth: 8, visible: ["overflow"], fallback: true },
  { label: "640 × 800 at 175%", width: 640, scale: 1.75, stageWidth: 22, visible: ["overflow"], fallback: true },
  { label: "1440 × 800 at 200%", width: 1440, scale: 2, stageWidth: 336, visible: controls },
  { label: "1024 × 800 at 100%", width: 1024, scale: 1, stageWidth: 688, visible: controls },
];
const navigationCases = [
  [640, 96],
  [704, 112],
  [768, 128],
  [824, 142],
  [872, 154],
  [960, 176],
  [1040, 196],
  [1140, 221],
  [1180, 231],
  [1260, 251],
  [1600, 440],
].flatMap(([width, stageWidth]) =>
  ["short", "long"].map((navigation) => ({
    label: `${width} × 800 at 200% (${navigation})`,
    width,
    stageWidth,
    scale: 2,
    navigation,
  })),
);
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
const allCases = [...cases, ...navigationCases, ...floatingCases];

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
    @layer tokens, base, ui, feature;
    @layer tokens { ${css("src/styles/tokens.css")} ${css("src/styles/tokens-materials.css")} }
    @layer base { ${css("src/styles/base.css")} }
    @layer ui { ${css("src/ui/ui.css")} ${css("src/ui/ui-dock.css")} ${css("src/ui/menu.css")} }
    @layer feature { ${css("src/shell/frame.css")} ${css("src/viewer/viewer.css")} }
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
  const profile = mkdtempSync(join(tmpdir(), "kinshoko-viewer-dock-"));
  try {
    const fixture = join(profile, "viewer.html");
    allCases.forEach(({ width, scale, stageWidth, viewerWidth, navigation }, index) =>
      writeFileSync(
        join(profile, `case-${index}.html`),
        `<!doctype html><meta charset="utf-8">${styles}
        <div id="fixture"${navigation ? ` class="app-main main" data-counter="${navigation}"` : ""} style="width:${stageWidth}px"></div>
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
      ),
    );
    writeFileSync(fixture, html);
    const { stdout: dom } = await promisify(execFile)(
      browser,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--no-first-run",
        "--disable-extensions",
        "--virtual-time-budget=3000",
        `--user-data-dir=${profile}`,
        "--window-size=1440,800",
        "--dump-dom",
        pathToFileURL(fixture).href,
      ],
      { encoding: "utf8", timeout: 45000 },
    );
    const results = JSON.parse(dom.match(/<pre id="geometry">(.*?)<\/pre>/)?.[1] ?? "null");
    if (!results || results.filter(Boolean).length !== allCases.length)
      throw new Error("Incomplete viewer geometry results");
    if (results.some((result) => result.error)) throw new Error(JSON.stringify(results.map((result) => result.error)));
    return results;
  } finally {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Edge helper processes can briefly hold profile files after the browser exits.
    }
  }
}

describe.skipIf(!browser)("viewer dock rendered geometry", () => {
  let measurements;
  it.each(floatingCases)("keeps the counter on one line at $label", { timeout: 60000 }, async (entry) => {
    measurements ??= render();
    const { bar } = (await measurements)[allCases.indexOf(entry)];
    expect(bar.lines, "counter lines").toBe(1);
  });

  it.each([...navigationCases, ...floatingCases])(
    "keeps each counter number on one line at $label",
    { timeout: 60000 },
    async (entry) => {
      measurements ??= render();
      const { counter } = (await measurements)[allCases.indexOf(entry)];
      const values = entry.navigation === "long" ? ["23,456", "100,000"] : ["2", "3"];
      expect(counter).toEqual(values.map((value) => ({ value, lines: 1, inside: true })));
    },
  );
  it.each(navigationCases)(
    "hides title stubs and fits the counter on its row at $label",
    { timeout: 60000 },
    async (entry) => {
      measurements ??= render();
      const { bar } = (await measurements)[allCases.indexOf(entry)];
      if (bar.title.visible)
        expect(bar.title.width, "visible title width").toBeGreaterThanOrEqual(bar.title.minimum - 1);
      if (bar.counterWidth <= bar.rowCapacity + 1) expect(bar.lines, "counter lines").toBe(1);
      const center = ({ top, bottom }) => (top + bottom) / 2;
      expect(center(bar.counter), "counter centered on Back's row").toBeCloseTo(center(bar.back), 0);
      if (bar.arrows.top >= bar.back.bottom) expect(bar.arrows.top).toBeGreaterThanOrEqual(bar.counter.bottom);
      else expect(center(bar.arrows), "arrows on the first row").toBeCloseTo(center(bar.back), 0);
      if (bar.counterWidth > bar.oneRowCapacity + 1)
        expect(bar.arrows.top, "arrows on a second row when they cannot fit beside the counter").toBeGreaterThanOrEqual(
          bar.back.bottom,
        );
      if (entry.stageWidth === 440) {
        expect(bar.title.visible).toBe(true);
        expect(bar.title.width).toBeGreaterThanOrEqual(bar.title.fullWidth - 1);
        expect(bar.arrows.top).toBeLessThan(bar.back.bottom);
      }
    },
  );
  it.each([...navigationCases, ...floatingCases])(
    "keeps both arrows clickable at $label",
    { timeout: 60000 },
    async (entry) => {
      measurements ??= render();
      const { arrows } = (await measurements)[allCases.indexOf(entry)];
      expect(arrows).toEqual([
        { inside: true, clickable: true },
        { inside: true, clickable: true },
      ]);
    },
  );
  it.each(cases)(
    "contains one row and any open menus at $label",
    { timeout: 60000 },
    async ({ label, width, scale, visible, fallback }) => {
      measurements ??= render();
      const {
        stage,
        dock,
        image,
        controls: buttons,
        menu,
        background,
        grounds,
      } = (await measurements)[cases.findIndex((entry) => entry.label === label)];
      expect(new Set(buttons.map((button) => button.top)).size).toBe(1);
      expect(buttons.map(({ id }) => id)).toEqual(visible);
      for (const button of buttons) {
        expect(button.reachable).toBe(true);
        expect(button.left).toBeGreaterThanOrEqual(Math.max(fallback ? 0 : stage.left, dock.left));
        expect(button.right).toBeLessThanOrEqual(Math.min(fallback ? width / scale : stage.right, dock.right));
        expect(button.top).toBeGreaterThanOrEqual(Math.max(fallback ? 0 : stage.top, dock.top));
        expect(button.bottom).toBeLessThanOrEqual(Math.min(fallback ? 800 / scale : stage.bottom, dock.bottom));
        expect([button.width, button.height]).toEqual([40, 40]);
      }
      if (!fallback) expect(image.top + image.height / 2).toBeLessThan(dock.top);
      if (visible === controls) {
        expect(dock.width).toBe(334);
        expect(menu).toBeNull();
      } else {
        expect(grounds).toBe(4);
        for (const popup of [menu, background]) {
          expect(popup).not.toBeNull();
          expect(popup.left).toBeGreaterThanOrEqual(0);
          expect(popup.top).toBeGreaterThanOrEqual(0);
          expect(popup.right).toBeLessThanOrEqual(width / scale);
          expect(popup.bottom).toBeLessThanOrEqual(800 / scale);
        }
      }
    },
  );
});
