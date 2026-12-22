import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import frame from "./frame.css?raw";
import sidebar from "./sidebar.css?raw";
import inspector from "./inspector.css?raw";
import materials from "../styles/tokens-materials.css?raw";
import settings from "../settings/settings.css?raw";

// 窗口外壳只有一套（#967，src/shell/WindowSheets.tsx）：桌面是 SheetDesk，左边的纸是 SideSheet，纸的外观只写在 frame.css。
// 没有图库时的整页曾另写一套外壳，三张纸改版时被漏掉；这里守着外壳不再分叉。
const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });
const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** 用到纸的外观令牌、但不是窗口那三张纸的样式表，和理由。 */
const SHEET_LOOK_ELSEWHERE: Record<string, string> = {};

/** 只该由外壳原语写出的类：桌面（.app-workspace > .app-body）、左边的纸与工作区侧栏的行为。 */
const SHELL_CLASSES = ["app-workspace", "app-body", "side-sheet", "sidebar-slot", "main-clip", "main-shadow"];

function classNames(source: string): string[] {
  return [...source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].flatMap(([, plain, template]) =>
    (plain ?? template).split(/\s+/),
  );
}

describe("窗口外壳（#967）", () => {
  it("三张纸共用一条外观规则", () => {
    const look = cssRule(frame, ":is(.side-sheet, .app-main, .inspector)");
    expect(look).toMatchObject({
      position: "relative",
      overflow: "hidden",
      "border-radius": "var(--r)",
      "box-shadow": "var(--sheet-lift)",
    });
    expect(
      cssRule(frame, ':is(.side-sheet, .app-main, .inspector):not([data-collapsed="true"])::before'),
    ).toMatchObject({ "box-shadow": "var(--sheet-top)", "pointer-events": "none" });
  });

  it("纸的外观令牌只在 frame.css 里用", () => {
    const users = Object.entries(sheets)
      .filter(([, css]) => /var\(--sheet-(?:lift(?:-dialog)?|top)\)/.test(css))
      .map(([path]) => path)
      .filter((path) => path !== "./frame.css" && !(path in SHEET_LOOK_ELSEWHERE))
      .sort();
    expect(users).toEqual([]);
  });

  it("设置窗的导航与右栏是同色的两张纸，和窗口的纸共用纸缘", () => {
    const papers = ":is(.k-set-nav, .k-set-body > .k-dialog-swap)";
    expect(cssRule(frame, papers)).toMatchObject({
      background: cssRule(frame, ":is(.side-sheet, .app-main, .inspector)").background,
      "box-shadow": "var(--sheet-lift-dialog)",
    });
    expect(cssRule(frame, `${papers}::before`)).toMatchObject({
      "box-shadow": "var(--sheet-top)",
      "pointer-events": "none",
    });
    // 别处不再给其中一张另上底色或投影，否则又变回按颜色分区。
    const repainted = Object.entries(sheets).flatMap(([path, css]) =>
      [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, selector]) =>
          selector.split(",").some((one) => /(?:\.k-set-nav|\.k-set-body\s*>\s*\.k-dialog-swap)\)?$/.test(one.trim())),
        )
        .filter(([, , body]) =>
          /(?:^|[;\s])(?:background(?:-color)?|box-shadow|border(?:-(?!radius)[\w-]+)?):/.test(body),
        )
        .map(([, selector]) => `${path}: ${selector.trim()}`),
    );
    expect(repainted).toEqual([`./frame.css: ${papers}`, `./frame.css: ${papers}::before`]);
  });

  it("设置窗的纸放在桌面上，外侧的角与外框同心，中缝两边同窗口的纸", () => {
    expect(cssRule(settings, ".k-dialog.k-settings-dialog")).toMatchObject({
      background: "var(--desk)",
      "--set-gap": "var(--sheet-gap)",
      "--set-sheet-r": "calc(var(--r-2xl) - var(--set-gap))",
    });
    // .k-set-body 前面还有一条和 .k-settings 合写的规则，cssRule 会先取到它。
    expect(settings).toMatch(
      /\n\.k-set-body \{\s*display: grid;[^}]*gap: var\(--set-gap\);\s*padding: var\(--set-gap\);/,
    );
    expect(cssRule(settings, ".k-set-nav")["border-radius"]).toBe(
      "var(--set-sheet-r) var(--r) var(--r) var(--set-sheet-r)",
    );
    expect(cssRule(settings, ".k-set-body > .k-dialog-swap")["border-radius"]).toBe(
      "var(--r) var(--set-sheet-r) var(--set-sheet-r) var(--r)",
    );
  });

  it("设置窗的纸影只在夜间轻两成，其余与窗口的纸一样", () => {
    const layers = (name: string) =>
      [
        ...(new RegExp(`${name}:([^;]+);`).exec(materials)?.[1] ?? "").matchAll(
          /([^,()]+) light-dark\((rgba\([^)]+\)), rgba\(0, 0, 0, ([\d.]+)\)\)/g,
        ),
      ].map(([, offset, day, night]) => ({ offset: offset.trim(), day, night: Number(night) }));
    const sheet = layers("--sheet-lift");
    expect(sheet).toHaveLength(3);
    expect(layers("--sheet-lift-dialog")).toEqual(
      sheet.map((layer) => ({ ...layer, night: Number((layer.night * 0.8).toFixed(2)) })),
    );
  });

  it("工作区侧栏与详情面板的基础规则只写行为与尺寸，不再抄一份纸", () => {
    const paper = ["overflow", "border-radius", "background", "box-shadow"];
    expect(Object.keys(cssRule(sidebar, ".sidebar-slot")).filter((key) => paper.includes(key))).toEqual([]);
    expect(cssRule(sidebar, ".sidebar-slot")).toMatchObject({ position: "absolute", isolation: "isolate" });
    expect(cssRule(sidebar, '.sidebar-slot[data-collapsed="true"]')).toMatchObject({
      opacity: "0",
      transition: "opacity 0s var(--t-slow)",
    });
    const changedPaper = /\.sidebar-slot\[data-collapsed[^\]]*\]\s*\{[^}]*(?:width|transform|translate|radius):/;
    expect(sidebar).not.toMatch(changedPaper);
    expect(sidebar).not.toMatch(/\.sidebar-space|transition:\s*width/);
    expect(cssRule(sidebar, ".main-clip > .app-main")).toMatchObject({
      "pointer-events": "auto",
      "padding-right": "var(--sidebar-offset)",
      translate: "var(--sidebar-offset)",
      transition: "translate var(--t-slow) var(--ease)",
    });
    expect(cssRule(sidebar, ".main-clip")).toMatchObject({ overflow: "clip", "pointer-events": "none" });
    expect(cssRule(sidebar, ".main-clip .wall-area > .wall").translate).toBe("var(--sidebar-offset)");
    expect(Object.keys(cssRule(inspector, ".inspector")).filter((key) => paper.includes(key))).toEqual([]);
    expect(cssRule(inspector, ".inspector").position).toBeUndefined();
    expect(cssRule(inspector, ".insp-head")["align-self"]).toBe("flex-end");
  });

  it("窄窗口只浮出侧栏，留出窗口按钮，不平移主区和详情", () => {
    expect(cssRule(sidebar, ".sidebar-slot[data-float]")).toMatchObject({
      "z-index": "var(--z-sidebar-float)",
      top: "calc(var(--sheet-gap) + var(--page-topbar-h))",
      "box-shadow": "var(--shadow-pop)",
    });
    expect(sidebar).not.toMatch(/\.sidebar-slot\[data-float\]\s*~[^{}]*\{[^}]*(?:translate|transform):/);
  });

  it("桌面与左边的纸只由 WindowSheets.tsx 写出", () => {
    const writers = Object.entries(sources)
      .filter(([, source]) => classNames(source).some((name) => SHELL_CLASSES.includes(name)))
      .map(([path]) => path);
    expect(writers).toEqual(["./WindowSheets.tsx"]);
  });

  it("另一套外壳的类名不再出现", () => {
    const all = { ...sheets, ...sources };
    expect(Object.keys(all).filter((path) => /app-empty-workspace|empty-context/.test(all[path]))).toEqual([]);
  });

  it("认得出 className 里的类", () => {
    expect(classNames('<div className="app-workspace" /><aside className={`side-sheet ${x}`} />')).toEqual([
      "app-workspace",
      "side-sheet",
      "${x}",
    ]);
  });
});
