import { describe, expect, it } from "vitest";
import tokens from "../styles/tokens.css?raw";
import { jsxProp, openingTags, stringPropValue } from "../test/jsxTags";
import { cssRule } from "./cssRule";
import cardMarks from "./card-marks.css?raw";
import mediaCard from "./media-card.css?raw";
import pageFrame from "./page-frame.css?raw";
import uiDock from "./ui-dock.css?raw";

const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});
const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

// #743/#763 之后仍待迁移的既有对话框。新对话框不能直接从 Base UI 导入底层对话框原语，
// 也不能手写关闭叉或底部操作区；迁移一个就从这里删一个，删完保留空表作为护栏。
const DIRECT_DIALOG_ALLOWLIST = new Set<string>([]);
const MANUAL_CLOSE_ALLOWLIST = new Set<string>([]);
const MANUAL_FOOTER_ALLOWLIST = new Set<string>([]);
// `showClose` 覆盖 `purpose` 默认值的地方登记在这里，并写明理由；键由 dialogCloseDefaultOverrides 生成。
const DIALOG_CLOSE_OVERRIDE_ALLOWLIST: Record<string, string> = {
  '../library/LegacyNameMigrationPanel.tsx: purpose="form" showClose=true':
    "向导可以中途放弃，右上角的 × 是明确的关闭出口",
  '../library/LibraryPicker.tsx: purpose="info" showClose=false':
    "管理图库的底栏已有完成、打开和新建操作，右上角不再重复 ×",
  '../library/SealedImportPreview.tsx: purpose="form" showClose=true':
    "预览用 form 防止点遮罩误关，右上角的 × 是明确的关闭出口",
  '../subscriptions/FirstRunDialog.tsx: purpose="info" showClose=false':
    "首次使用说明的底栏已有离开操作，右上角不再重复 ×",
};
const BASE_UI_DIALOG_SPECIFIER = /(?:from\s+|import\s*\(\s*)["']@base-ui\/react\/(?:alert-)?dialog(?:\/[^"']*)?["']/;
const BASE_UI_ROOT_DIALOG_IMPORT =
  /\b(?:import|export)\s*\{[^}]*\b(?:Alert)?Dialog\b[^}]*\}\s*from\s*["']@base-ui\/react["']/;
const MANUAL_CLOSE_CLASS = /\bk-dialog-x\b/;
// 模态语义（焦点圈定、Esc、遮罩）只由对话框外壳给：别处写了角色也没有这些行为。只查组件（.tsx），选择器里认角色的不算。
const MANUAL_MODAL = /\baria-modal\b|["'{\s]alertdialog["'}]/;
const HEADER_SELECTOR = /(?:^|[,\s])\.(?:topbar|pane-head|insp-head|startup-head)\b/;
const HARD_HEADER_HEIGHT = /(?:min-)?height:\s*(?:56|48)px\b/;

function importsBaseUiDialog(source: string): boolean {
  return BASE_UI_DIALOG_SPECIFIER.test(source) || BASE_UI_ROOT_DIALOG_IMPORT.test(source);
}

const dialogShellOpeningTags = (source: string) => openingTags(source, "DialogShell");

function booleanPropValue(raw: string | null): boolean | null {
  if (raw === null) return null;
  const unwrapped = raw.startsWith("{") && raw.endsWith("}") ? raw.slice(1, -1).trim() : raw;
  if (unwrapped === "true") return true;
  if (unwrapped === "false") return false;
  return null;
}

/** `showClose` 与 `purpose` 决定的默认值不同的用法；动态写法无法证明不覆盖，也报出来。 */
function dialogCloseDefaultOverrides(source: string): string[] {
  return dialogShellOpeningTags(source).flatMap((tag) => {
    const closeRaw = jsxProp(tag, "showClose");
    if (closeRaw === null) return [];
    const purpose = stringPropValue(jsxProp(tag, "purpose"));
    const showClose = booleanPropValue(closeRaw);
    const signature = `purpose="${purpose ?? "unknown"}" showClose=${showClose === null ? "unknown" : showClose}`;
    if (purpose !== "info" && purpose !== "form" && purpose !== "required") return [signature];
    if (showClose === null) return [signature];
    return showClose !== (purpose === "info") ? [signature] : [];
  });
}

function rules(css: string): [string, string][] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
}

function hardcodedHeaderHeights(css: string): string[] {
  return rules(css)
    .filter(([selector, body]) => HEADER_SELECTOR.test(selector) && HARD_HEADER_HEIGHT.test(body))
    .map(([selector]) => selector);
}

function copiedCardSelections(css: string): string[] {
  return rules(css)
    .filter(
      ([selector, body]) =>
        /box-shadow\s*:[^;]*0\s+0\s+0\s+4px\s+var\(--accent\)/.test(body) ||
        (/(?:^|[.\s:])(?:[\w-]*card[\w-]*)\b/i.test(selector) &&
          /aria-selected|data-selected|data-on/.test(selector) &&
          /(?:outline|box-shadow)\s*:[^;]*var\(--accent/.test(body)),
    )
    .map(([selector]) => selector);
}

describe("L1 骨架原语样式", () => {
  it("订阅查看器与页面顶栏等高，返回按钮使用标准高度", () => {
    expect(cssRule(sheets["../pixiv/pixiv-viewer.css"], ".pw-viewer .viewer-bar")).toMatchObject({
      height: "var(--page-topbar-h)",
      "min-height": "var(--page-topbar-h)",
      "padding-right": "12px",
    });
    expect(cssRule(sheets["../viewer/viewer.css"], ".viewer-bar .viewer-back").height).toBe("var(--h)");
  });

  it("叠纸卡片本身获得键盘焦点时，焦点环跟着封面", () => {
    expect(cssRule(mediaCard, ".k-media-card.is-stack:focus-visible").outline).toBe("0");
    expect(cssRule(mediaCard, ".k-media-card.is-stack:focus-visible .k-media-card-content")).toMatchObject({
      outline: "var(--focus-ring)",
      "outline-offset": "var(--focus-offset)",
    });
  });

  it("页面骨架高度只从两个页面令牌取", () => {
    expect(tokens).toContain("--page-topbar-h: 56px");
    expect(tokens).toContain("--page-subbar-h: 48px");
    expect(cssRule(pageFrame, ".k-page-topbar").height).toBe("var(--page-topbar-h)");
    expect(cssRule(pageFrame, ".k-page-topbar")["min-height"]).toBe("var(--page-topbar-h)");
    expect(cssRule(pageFrame, ".k-page-subbar")["min-height"]).toBe("var(--page-subbar-h)");
  });

  it("媒体卡片选中描边、焦点环与四角槽位锁在原语里", () => {
    const selected = cssRule(mediaCard, '.k-media-card[data-selected="true"]');
    expect(selected.outline).toBeUndefined();
    expect(selected["box-shadow"].replace(/\s+/g, " ")).toBe("var(--k-card-ring, var(--selection-ring))");
    const stackSelected = cssRule(mediaCard, '.k-media-card.is-stack[data-selected="true"] .k-media-card-content');
    expect(stackSelected["box-shadow"].replace(/\s+/g, " ")).toBe("var(--k-card-ring, var(--selection-ring))");
    expect(cssRule(mediaCard, ".k-media-card:has(.k-media-card-open:focus-visible)").outline).toBe("var(--focus-ring)");
    expect(cssRule(mediaCard, ".k-media-card:focus-visible").outline).toBe("var(--focus-ring)");
    expect(cssRule(cardMarks, ".k-media-corner").position).toBe("absolute");
    expect(cssRule(cardMarks, ".k-media-corner.is-bottomEnd").right).toBe("8px");
  });

  it("选中时键盘焦点画在双圈里面，叠纸画在封面上", () => {
    const wall = sheets["../wall/wall.css"];
    expect(cssRule(wall, '.card[aria-selected="true"]').outline).toBeUndefined();
    expect(cssRule(wall, '.card[aria-selected="true"]:focus-visible')).toMatchObject({
      outline: "var(--focus-ring)",
      "outline-offset": "var(--focus-inset)",
    });
    expect(cssRule(wall, '.card.is-stack[aria-selected="true"]:focus-visible > .stack-cover')["outline-offset"]).toBe(
      "var(--focus-inset)",
    );
    for (const focus of [":focus-visible", ":has(.k-media-card-open:focus-visible)"]) {
      for (const stack of [false, true]) {
        const selector = `.k-media-card${stack ? ".is-stack" : ""}[data-selected="true"]${focus}`;
        const target = stack ? `${selector} .k-media-card-content` : selector;
        expect(rules(mediaCard).find(([list]) => list.split(/,\s*/).includes(target))?.[1]).toContain(
          "outline-offset: var(--focus-inset)",
        );
      }
    }
  });

  it("墙、叠纸封面、拖入位置和截图闪烁共用选中环", () => {
    const materials = sheets["../styles/tokens-materials.css"].replace(/\s+/g, " ");
    expect(materials).toContain(":where(:root, .wall) { --selection-step: min(2px, var(--wall-card-gap, 8px) / 4);");
    expect(materials).toContain(
      "--selection-ring: 0 0 0 var(--selection-step) var(--wall), 0 0 0 calc(2 * var(--selection-step)) var(--accent)",
    );
    expect(materials).toContain("--selection-ring-sheet: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent)");
    for (const selector of ['.card[aria-selected="true"]', '.card.is-stack[aria-selected="true"] > .stack-cover']) {
      expect(cssRule(sheets["../wall/wall.css"], selector)["box-shadow"]).toBe("var(--selection-ring)");
    }
    expect(cssRule(sheets["../wall/drop-slot.css"], ".wall-drop-slot")["box-shadow"]).toBe("var(--selection-ring)");
    expect(cssRule(sheets["../desktop/capture-history.css"], ".capture-tile[data-flash]")["box-shadow"]).toBe(
      "var(--selection-ring-sheet)",
    );
  });

  it("纸上的卡片（截图侧栏）选中环缝透出纸色", () => {
    expect(cssRule(mediaCard, '.k-media-card[data-surface="sheet"]')["--k-card-ring"]).toBe(
      "var(--selection-ring-sheet)",
    );
  });

  it("对话框外壳的容器焦点不画环，关闭叉属于外壳", () => {
    expect(cssRule(uiDock, ".k-dialog:focus-visible").outline).toBe("0");
    expect(cssRule(uiDock, ".k-dialog-x").position).toBe("absolute");
    expect(cssRule(uiDock, ".k-dialog-foot").display).toBe("flex");
  });
});

describe("L1 静态护栏", () => {
  it("业务模块不能直接导入 Base UI 底层对话框原语", () => {
    const offenders = Object.entries(sources)
      .filter(
        ([path, source]) =>
          path !== "./DialogShell.tsx" && !DIRECT_DIALOG_ALLOWLIST.has(path) && importsBaseUiDialog(source),
      )
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("业务模块不能手写 k-dialog-x 关闭叉", () => {
    const offenders = Object.entries(sources)
      .filter(
        ([path, source]) =>
          path !== "./DialogShell.tsx" && !MANUAL_CLOSE_ALLOWLIST.has(path) && MANUAL_CLOSE_CLASS.test(source),
      )
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("业务模块不能手写 k-dialog-foot 底部操作区", () => {
    const offenders = Object.entries(sources)
      .filter(
        ([path, source]) =>
          path !== "./DialogShell.tsx" && !MANUAL_FOOTER_ALLOWLIST.has(path) && source.includes("k-dialog-foot"),
      )
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("业务模块不能手写模态框的角色", () => {
    const offenders = Object.entries(sources)
      .filter(([path, source]) => path.endsWith(".tsx") && path !== "./DialogShell.tsx" && MANUAL_MODAL.test(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
    expect(MANUAL_MODAL.test('<div role="alertdialog" />')).toBe(true);
    expect(MANUAL_MODAL.test('role={isDialog ? "alertdialog" : "alert"}')).toBe(true);
    expect(MANUAL_MODAL.test("<div aria-modal={open} />")).toBe(true);
    expect(MANUAL_MODAL.test('<div role="alert" />')).toBe(false);
  });

  it("purpose 决定的关闭叉默认值被覆盖时必须有登记理由", () => {
    const overrides = Object.entries(sources).flatMap(([path, source]) =>
      dialogCloseDefaultOverrides(source).map((signature) => `${path}: ${signature}`),
    );
    expect(overrides.filter((key) => !(key in DIALOG_CLOSE_OVERRIDE_ALLOWLIST))).toEqual([]);
    expect(Object.keys(DIALOG_CLOSE_OVERRIDE_ALLOWLIST).filter((key) => !overrides.includes(key))).toEqual([]);
    expect(Object.values(DIALOG_CLOSE_OVERRIDE_ALLOWLIST).every((reason) => reason.trim().length > 0)).toBe(true);
  });

  it("顶栏 56 与次栏 48 不在业务样式里重写数字", () => {
    const offenders = Object.entries(sheets).flatMap(([path, css]) =>
      hardcodedHeaderHeights(css).map((selector) => `${path}: ${selector}`),
    );
    expect(offenders).toEqual([]);
  });

  it("卡片选中描边不复制到功能样式", () => {
    const offenders = Object.entries(sheets).flatMap(([path, css]) =>
      copiedCardSelections(css).map((selector) => `${path}: ${selector}`),
    );
    expect(offenders).toEqual([]);
  });

  it("扫描能认出直接导入底层对话框、手写关闭叉、手写高度与复制选中描边", () => {
    expect(importsBaseUiDialog('import { Dialog } from "@base-ui/react/dialog";')).toBe(true);
    expect(importsBaseUiDialog('import { Dialog as BaseDialog } from "@base-ui/react/dialog";')).toBe(true);
    expect(importsBaseUiDialog("import * as BaseAlert from '@base-ui/react/alert-dialog';")).toBe(true);
    expect(importsBaseUiDialog('export { AlertDialog } from "@base-ui/react/alert-dialog";')).toBe(true);
    expect(importsBaseUiDialog('const mod = import("@base-ui/react/dialog");')).toBe(true);
    expect(importsBaseUiDialog('import { Dialog as BaseDialog } from "@base-ui/react";')).toBe(true);
    expect(importsBaseUiDialog('import { DialogShell } from "../ui/DialogShell";')).toBe(false);
    expect(importsBaseUiDialog('import { Menu } from "@base-ui/react/menu";')).toBe(false);
    expect(MANUAL_CLOSE_CLASS.test('<button className="k-icon-btn k-dialog-x" />')).toBe(true);
    expect(dialogCloseDefaultOverrides('<DialogShell purpose="info" showClose={false} />')).toEqual([
      'purpose="info" showClose=false',
    ]);
    expect(dialogCloseDefaultOverrides('<DialogShell purpose="form" showClose />')).toEqual([
      'purpose="form" showClose=true',
    ]);
    expect(dialogCloseDefaultOverrides('<DialogShell purpose="required" showClose={true} />')).toEqual([
      'purpose="required" showClose=true',
    ]);
    expect(dialogCloseDefaultOverrides('<DialogShell purpose="info" showClose={available} />')).toEqual([
      'purpose="info" showClose=unknown',
    ]);
    expect(
      dialogCloseDefaultOverrides(
        '<DialogShell purpose="form" showClose={false} footer={<><button /></>}>' +
          '</DialogShell><DialogShell purpose="info" showClose={false} />',
      ),
    ).toEqual(['purpose="info" showClose=false']);
    expect(hardcodedHeaderHeights(".topbar { height: 56px } .pane-head{min-height:48px}")).toEqual([
      ".topbar",
      ".pane-head",
    ]);
    expect(
      copiedCardSelections(".tile[data-flash] { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }"),
    ).toEqual([".tile[data-flash]"]);
    expect(copiedCardSelections(".pw-card[data-on] { outline: 3px solid var(--accent-strong); }")).toEqual([
      ".pw-card[data-on]",
    ]);
  });
});
