import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";

// 样式入口显式建立 cascade layers（#740）。新样式表必须在这里归位：先决定它属于令牌/基础、共用件、窗口框架还是功能定制，
// 再写进用到它的样式入口与本表；层优先级高于选择器特异性，不能只按迁移前的文件次序判断。
// 每个页面一份样式入口（#147）：主窗口 src/styles.css，截图框选与钉图菜单窗口共用 src/entries/desktop.css，教程的桌面小提示用 src/entries/guide.css。
// 各入口写同一行层声明，导入的样式表按本表的次序与层取一段子序列。
const LAYERS = "@layer tokens, base, ui, layout, feature;";
const EXPECTED: Record<string, string> = {
  "./styles/tokens.css": "tokens",
  "./styles/tokens-materials.css": "tokens",
  "./styles/base.css": "base",
  "./search/search.css": "ui",
  "./library/tag-panel.css": "ui",
  "./shell/sidebar-base.css": "ui",
  "./ui/ui.css": "ui",
  "./ui/page-frame.css": "ui",
  "./ui/media-card.css": "ui",
  "./ui/card-marks.css": "ui",
  "./ui/empty-state.css": "ui",
  "./ui/recovery.css": "ui",
  "./ui/token.css": "ui",
  "./ui/spinner.css": "ui",
  "./ui/ui-dock.css": "ui",
  "./ui/menu.css": "ui",
  "./ui/toast.css": "ui",
  "./ui/fields.css": "ui",
  "./ui/row.css": "ui",
  "./ui/text-select.css": "ui",
  "./ui/scroll-area.css": "ui",
  "./ui/paper-controls.css": "ui",
  "./shell/rail.css": "layout",
  "./shell/page-swap.css": "layout",
  "./shell/seal-fx.css": "layout",
  "./shell/frame.css": "layout",
  "./shell/topbar.css": "layout",
  "./shell/sidebar.css": "layout",
  "./shell/startup-splash.css": "layout",
  "./pixiv/pixiv.css": "feature",
  "./pixiv/artist-directory.css": "feature",
  "./pixiv/pixiv-card.css": "feature",
  "./pixiv/pixiv-account.css": "feature",
  "./pixiv/pixiv-dock.css": "feature",
  "./pixiv/pixiv-artist.css": "feature",
  "./library/selection.css": "feature",
  "./viewer/viewer.css": "feature",
  "./pixiv/pixiv-viewer.css": "feature",
  "./desktop/capture-history.css": "feature",
  "./desktop/capture.css": "feature",
  "./fidelity/fidelity-gate.css": "feature",
  "./search/tag-groups.css": "feature",
  "./library/import.css": "feature",
  "./library/legacy-name-migration.css": "feature",
  "./library/smart-folders.css": "feature",
  "./library/smart-folder-dialog.css": "feature",
  "./wall/wall-floats.css": "feature",
  "./shell/inspector.css": "feature",
  "./shell/welcome.css": "feature",
  "./shell/inspector-tags.css": "feature",
  "./shell/inspector-specimen.css": "feature",
  "./wall/wall.css": "feature",
  "./wall/exit/exit-fx.css": "feature",
  "./wall/drop-slot.css": "feature",
  "./desktop/desk-groups.css": "feature",
  "./settings/settings.css": "feature",
  "./backup/backup-file.css": "feature",
  "./ui/dialogs.css": "feature",
  "./ui/dialogs-tasks.css": "feature",
  "./search/search-bar.css": "feature",
  "./search/search-lead.css": "feature",
  "./colors/colors.css": "feature",
  "./subscriptions/subscriptions.css": "feature",
  "./guide/guide.css": "feature",
};

/** 样式入口（相对 src/）与导入它的页面脚本。 */
const ENTRIES: Record<string, string> = {
  "./styles.css": "./main.tsx",
  "./entries/desktop.css": "./entries/capture.tsx ./entries/desktop-menu.tsx",
  "./entries/guide.css": "./entries/guide.tsx",
};

/** 不进主窗口样式入口的样式表与理由。 */
const NOT_IN_MAIN: Record<string, string> = {
  "./desktop/capture.css": "只管截图框选与钉图菜单窗口，由 src/entries/desktop.css 导入",
};

const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });
const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** 样式表里的 `@import` 与它归入的层；路径原样。 */
function importEntries(css: string): [string, string][] {
  return [...css.matchAll(/@import "(\.{1,2}\/[^"]+)"(?:\s+layer\((tokens|base|ui|layout|feature)\))?;/g)].map(
    ([, path, layer]) => [path, layer ?? ""],
  );
}

function imports(css: string): Record<string, string> {
  return Object.fromEntries(importEntries(css));
}

/** glob 的键（相对本文件）换成相对 src/ 的写法，如 `./ui/ui.css`。 */
function rootImportPath(path: string): string {
  if (path.startsWith("./")) return `./styles/${path.slice(2)}`;
  return `./${path.slice(3)}`;
}

/** 相对 src/ 的文件里写的相对路径，换成相对 src/ 的写法。 */
function resolveFrom(file: string, spec: string): string {
  return `.${new URL(spec, `file:///src/${file.slice(2)}`).pathname.slice("/src".length)}`;
}

/** 样式入口导入的样式表（相对 src/）与层，按导入次序。 */
function entryImports(entry: string): [string, string][] {
  const css = Object.entries(sheets).find(([path]) => rootImportPath(path) === entry)?.[1];
  if (css === undefined) throw new Error(`没有样式入口 ${entry}`);
  return importEntries(css).map(([spec, layer]) => [resolveFrom(entry, spec), layer]);
}

/** `list` 是不是 `order` 的子序列（次序不变，可以跳过）。 */
function isSubsequence(list: string[], order: string[]): boolean {
  let at = 0;
  for (const item of list) {
    at = order.indexOf(item, at);
    if (at < 0) return false;
    at++;
  }
  return true;
}

function directCssImports(path: string, source: string): string[] {
  const staticImports = [...source.matchAll(/^import\s*["']([^"']+\.css)["'];?/gm)].map(
    ([, spec]) => `${path}: ${spec}`,
  );
  const dynamicImports = [...source.matchAll(/import\(\s*["']([^"']+\.css)["']\s*\)/g)].map(
    ([, spec]) => `${path}: import(${spec})`,
  );
  return [...staticImports, ...dynamicImports];
}

describe("CSS cascade layers", () => {
  it("每个样式入口先写同一行层声明：tokens、base、ui、layout、feature", () => {
    for (const entry of Object.keys(ENTRIES)) {
      const css = sheets[`../${entry.slice(2)}`] ?? "";
      expect(css, entry).toContain(LAYERS);
      expect(css.match(/@layer [^;{]+;/g), entry).toEqual([LAYERS]);
      expect(css.indexOf(LAYERS), entry).toBeLessThan(css.indexOf("@import"));
    }
  });

  it("主窗口入口按预期次序把每份样式表导入一次，归入预期层", () => {
    expect(entryImports("./styles.css")).toEqual(Object.entries(EXPECTED).filter(([path]) => !(path in NOT_IN_MAIN)));
  });

  it("其他入口导入的样式表按同样的次序与层，取主表的一段子序列", () => {
    const order = Object.keys(EXPECTED);
    for (const entry of Object.keys(ENTRIES)) {
      const entries = entryImports(entry);
      const paths = entries.map(([path]) => path);
      expect(new Set(paths).size, entry).toBe(paths.length);
      for (const [path, layer] of entries) expect([entry, path, layer]).toEqual([entry, path, EXPECTED[path]]);
      expect(isSubsequence(paths, order), entry).toBe(true);
    }
  });

  it("每份样式表都登记在本表，并至少由一个入口导入", () => {
    const files = Object.keys(sheets)
      .map(rootImportPath)
      .filter((path) => !(path in ENTRIES))
      .sort();
    expect(files).toEqual(Object.keys(EXPECTED).sort());
    const imported = new Set(Object.keys(ENTRIES).flatMap((entry) => entryImports(entry).map(([path]) => path)));
    expect(Object.keys(EXPECTED).filter((path) => !imported.has(path))).toEqual([]);
    for (const path of Object.keys(NOT_IN_MAIN)) expect(imported.has(path), path).toBe(true);
  });

  it("生产 TS 只由页面脚本导入自己的样式入口，不绕过入口直接导入部件样式", () => {
    const direct = Object.entries(sources)
      .flatMap(([path, source]) => directCssImports(path, source))
      .sort();
    const expected = Object.entries(ENTRIES)
      .flatMap(([entry, pages]) =>
        pages.split(" ").map((page) => {
          const dir = page.slice(0, page.lastIndexOf("/") + 1);
          return `.${page}: ./${entry.slice(dir.length)}`;
        }),
      )
      .sort();
    expect(direct).toEqual(expected);
  });

  it("扫描能认出没有归层的导入、上一级的路径与 TS 里的直接导入", () => {
    expect(imports('@import "./x.css";')).toEqual({ "./x.css": "" });
    expect(imports('@import "./x.css" layer(feature);')).toEqual({ "./x.css": "feature" });
    expect(imports('@import "../ui/x.css" layer(ui);')).toEqual({ "../ui/x.css": "ui" });
    expect(resolveFrom("./entries/desktop.css", "../ui/ui.css")).toBe("./ui/ui.css");
    expect(resolveFrom("./styles.css", "./ui/ui.css")).toBe("./ui/ui.css");
    expect(isSubsequence(["a", "c"], ["a", "b", "c"])).toBe(true);
    expect(isSubsequence(["c", "a"], ["a", "b", "c"])).toBe(false);
    expect(directCssImports("x.ts", 'import "./x.css";\nawait import("./y.css");')).toEqual([
      "x.ts: ./x.css",
      "x.ts: import(./y.css)",
    ]);
  });
});

/** tokens.css 里的 `--z-*`，按写的次序。 */
const ladder = [...sheets["./tokens.css"].matchAll(/^\s*(--z-[\w-]+):\s*(\d+);/gm)].map(
  ([, name, value]) => [name, Number(value)] as const,
);
const z = (path: string, selector: string) => {
  const name = /^var\((--z-[\w-]+)\)$/.exec(cssRule(sheets[path], selector)["z-index"] ?? "")?.[1];
  const hit = ladder.find(([token]) => token === name);
  if (!hit) throw new Error(`${path} ${selector} 没有用 --z-* 令牌`);
  return hit[1];
};

// 跨区域的叠放次序（z-index），数值与用处见 design/ui-system/scales.md「层级」；改了令牌要同时改那张表（只改文档的 PR 不跑这里，所以不逐项比对）。
describe("跨区域的层级", () => {
  it("令牌从下往上写，数值一个比一个大", () => {
    expect(ladder.map(([, value]) => value)).toEqual([...ladder.map(([, value]) => value)].sort((a, b) => a - b));
    expect(new Set(ladder.map(([, value]) => value)).size).toBe(ladder.length);
    expect(ladder.length).toBeGreaterThan(0);
  });

  it("对话框 < 轻提示 < 菜单、下拉与选择浮层：提示在对话框上看得见，又不盖住正在点选的浮层", () => {
    const toast = z("../ui/toast.css", ".k-toasts");
    expect(toast).toBeGreaterThan(z("../ui/ui-dock.css", ".k-dialog"));
    expect(toast).toBeGreaterThan(z("../ui/ui-dock.css", ".k-backdrop"));
    expect(z("../ui/ui.css", ".k-positioner")).toBeGreaterThan(toast);
  });

  it("菜单、下拉、选择浮层与可搜索下拉都画在 .k-positioner 里", () => {
    for (const path of ["Menu", "Select", "PickerPopover", "Combobox"])
      expect(sources[`../ui/${path}.tsx`], path).toMatch(/className="k-positioner(?: is-field)?"/);
  });
});
