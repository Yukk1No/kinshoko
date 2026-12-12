// 无头排版测试共用 module 里不启动浏览器的部分：按应用样式入口拼样式、读回探针结果。
// 读的是真实的样式入口（src/styles.css、src/entries/desktop.css），所以入口改了层或次序，这里的拼法跟着变。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appStyles, DESKTOP_STYLES, entryImports, readProbe, ROOT } from "./layoutHarness.mjs";

const read = (path) => readFileSync(join(ROOT, path), "utf8");

const DECLARATION = "@layer tokens, base, ui, layout, feature;";

/** 预期的拼法：层声明，再按给定次序把每份样式表原样包进它的层。 */
const layered = (...sheets) =>
  [DECLARATION, ...sheets.map(([layer, path]) => `@layer ${layer} {\n${read(path)}\n}`)].join("\n");

describe("appStyles", () => {
  it("puts each sheet in its layer and in the entry's order, whatever order the caller lists them", () => {
    const css = appStyles(["src/viewer/viewer.css", "src/shell/frame.css", "src/ui/ui.css", "src/styles/tokens.css"]);
    expect(css).toBe(
      layered(
        ["tokens", "src/styles/tokens.css"],
        ["ui", "src/ui/ui.css"],
        ["layout", "src/shell/frame.css"],
        ["feature", "src/viewer/viewer.css"],
      ),
    );
  });

  it("keeps the entry's order inside one layer", () => {
    // 应用里 media-card.css 排在 ui-dock.css 前面。
    const css = appStyles(["src/ui/ui-dock.css", "src/ui/media-card.css"]);
    expect(css).toBe(layered(["ui", "src/ui/media-card.css"], ["ui", "src/ui/ui-dock.css"]));
  });

  it("takes the whole entry when no sheets are named", () => {
    const imports = entryImports("src/styles.css");
    expect(appStyles()).toBe(layered(...imports.map(({ layer, path }) => [layer, path])));
  });

  it("reads the window's own entry", () => {
    const css = appStyles(["src/styles/tokens.css", "src/desktop/capture.css"], { entry: DESKTOP_STYLES });
    expect(css).toBe(layered(["tokens", "src/styles/tokens.css"], ["feature", "src/desktop/capture.css"]));
  });

  it("refuses a sheet the entry does not import", () => {
    expect(() => appStyles(["src/desktop/capture.css"])).toThrow(
      "src/styles.css does not import src/desktop/capture.css",
    );
    expect(() => appStyles(["src/ui/media-card.css"], { entry: DESKTOP_STYLES })).toThrow(
      "src/entries/desktop.css does not import src/ui/media-card.css",
    );
  });

  it("inlines the app's fonts only when asked", () => {
    expect(appStyles(["src/styles/base.css"])).toContain('url("/fonts/');
    const inlined = appStyles(["src/styles/base.css"], { inlineFonts: true });
    expect(inlined).not.toContain('url("/fonts/');
    expect(inlined).toContain('url("data:font/woff2;base64,');
  });
});

describe("entryImports", () => {
  it("lists every import of the main entry with its layer, resolved from the repository root", () => {
    const imports = entryImports("src/styles.css");
    expect(imports[0]).toEqual({ path: "src/styles/tokens.css", layer: "tokens" });
    expect(imports).toContainEqual({ path: "src/shell/frame.css", layer: "layout" });
    expect(imports).toContainEqual({ path: "src/settings/settings.css", layer: "feature" });
    expect(imports).toHaveLength(read("src/styles.css").match(/^@import /gm).length);
  });

  it("resolves the desktop entry's relative paths", () => {
    expect(entryImports(DESKTOP_STYLES).at(-1)).toEqual({ path: "src/desktop/capture.css", layer: "feature" });
  });
});

describe("readProbe", () => {
  it("parses the JSON a probe wrote into its <pre>, decoding the serializer's escapes", () => {
    // JSON.stringify 已把引号写成 \"；文本节点里浏览器只转义 &、<、> 与不换行空格。
    const dom = String.raw`<body><pre id="out">{"label":"a &amp;lt; &lt;b&gt; \"c\"&nbsp;"}</pre></body>`;
    expect(readProbe(dom)).toEqual({ label: 'a &lt; <b> "c" ' });
  });

  it("reads a named probe", () => {
    expect(readProbe('<pre id="geometry">[1,2]</pre><pre id="out">{}</pre>', "geometry")).toEqual([1, 2]);
  });

  it("says so when the probe never wrote its result", () => {
    expect(() => readProbe('<pre id="out"></pre>')).toThrow('<pre id="out">');
    expect(() => readProbe("<body></body>")).toThrow('<pre id="out">');
  });
});
