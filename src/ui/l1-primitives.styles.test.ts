import { describe, expect, it } from "vitest";
import tokens from "../styles/tokens.css?raw";
import { cssRule } from "./cssRule";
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
// 主墙仍是未迁移的遗留实现；新墙与浏览页统一走 MediaCardFrame。M3 的画师目录卡是“3 图加名字加底栏”的复合卡，
// 不能直接套整张都是图的 MediaCardFrame；按补充件复核报告登记在这里，选中环仍与浮纸投影分层叠加。
const LEGACY_CARD_CSS = new Set(["../wall/wall.css", "../pixiv/artist-directory.css"]);

const BASE_UI_DIALOG_SPECIFIER = /(?:from\s+|import\s*\(\s*)["']@base-ui\/react\/(?:alert-)?dialog(?:\/[^"']*)?["']/;
const BASE_UI_ROOT_DIALOG_IMPORT =
  /\b(?:import|export)\s*\{[^}]*\b(?:Alert)?Dialog\b[^}]*\}\s*from\s*["']@base-ui\/react["']/;
const MANUAL_CLOSE_CLASS = /\bk-dialog-x\b/;
const HEADER_SELECTOR = /(?:^|[,\s])\.(?:topbar|pane-head|insp-head|startup-head)\b/;
const HARD_HEADER_HEIGHT = /(?:min-)?height:\s*(?:56|48)px\b/;

function importsBaseUiDialog(source: string): boolean {
  return BASE_UI_DIALOG_SPECIFIER.test(source) || BASE_UI_ROOT_DIALOG_IMPORT.test(source);
}

/** 取 `<DialogShell …>` 起始标签；花括号里的 JSX 与箭头函数不影响标签结束位置。 */
function dialogShellOpeningTags(source: string): string[] {
  const tags: string[] = [];
  let from = 0;
  while (from < source.length) {
    const start = source.indexOf("<DialogShell", from);
    if (start < 0) return tags;
    const after = source[start + "<DialogShell".length];
    if (after && /[\w-]/.test(after)) {
      from = start + 1;
      continue;
    }
    let quote: string | null = null;
    let depth = 0;
    let end = -1;
    for (let i = start + 1; i < source.length; i++) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth = Math.max(0, depth - 1);
      else if (ch === ">" && depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) return tags;
    tags.push(source.slice(start, end + 1));
    from = end + 1;
  }
  return tags;
}

function jsxProp(tag: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}(?:\\s*=\\s*(\\{[\\s\\S]*?\\}|"[^"]*"|'[^']*'))?(?=\\s|/?>)`).exec(tag);
  if (!match) return null;
  return match[1]?.trim() ?? "true";
}

function stringPropValue(raw: string | null): string | null {
  if (raw === null) return null;
  const unwrapped = raw.startsWith("{") && raw.endsWith("}") ? raw.slice(1, -1).trim() : raw;
  const quoted = /^"([\s\S]*)"$|^'([\s\S]*)'$/.exec(unwrapped);
  return quoted ? (quoted[1] ?? quoted[2]) : null;
}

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
        /(?:^|[.\s:])(?:[\w-]*card[\w-]*)\b/i.test(selector) &&
        /aria-selected|data-selected|data-on/.test(selector) &&
        /(?:outline|box-shadow)\s*:[^;]*var\(--accent/.test(body),
    )
    .map(([selector]) => selector);
}

describe("L1 骨架原语样式", () => {
  it("页面骨架高度只从两个页面令牌取", () => {
    expect(tokens).toContain("--page-topbar-h: 56px");
    expect(tokens).toContain("--page-subbar-h: 48px");
    expect(cssRule(pageFrame, ".k-page-topbar").height).toBe("var(--page-topbar-h)");
    expect(cssRule(pageFrame, ".k-page-topbar")["min-height"]).toBe("var(--page-topbar-h)");
    expect(cssRule(pageFrame, ".k-page-subbar")["min-height"]).toBe("var(--page-subbar-h)");
  });

  it("媒体卡片选中描边、焦点环与四角槽位锁在原语里", () => {
    const selected = cssRule(mediaCard, '.k-media-card[data-selected="true"]');
    expect(selected.outline).toBe("0");
    expect(selected["box-shadow"].replace(/\s+/g, " ")).toBe(
      "0 0 0 2px var(--k-card-ring-gap, var(--wall)), 0 0 0 4px var(--accent)",
    );
    const stackSelected = cssRule(mediaCard, '.k-media-card.is-stack[data-selected="true"] .k-media-card-content');
    expect(stackSelected["box-shadow"].replace(/\s+/g, " ")).toBe(
      "0 0 0 2px var(--k-card-ring-gap, var(--wall)), 0 0 0 4px var(--accent)",
    );
    expect(cssRule(mediaCard, ".k-media-card:has(.k-media-card-open:focus-visible)").outline).toBe("var(--focus-ring)");
    expect(cssRule(mediaCard, ".k-media-card:focus-visible").outline).toBe("var(--focus-ring)");
    expect(cssRule(mediaCard, ".k-media-corner").position).toBe("absolute");
    expect(cssRule(mediaCard, ".k-media-corner.is-bottomEnd").right).toBe("8px");
  });

  it("纸上的卡片（截图侧栏）选中环缝透出纸色；底边居中槽位也在原语里", () => {
    expect(cssRule(mediaCard, '.k-media-card[data-surface="sheet"]')["--k-card-ring-gap"]).toBe("var(--surface)");
    const center = cssRule(mediaCard, ".k-media-corner.is-bottomCenter");
    expect(center.bottom).toBe("8px");
    expect(center.left).toBe("50%");
    expect(center.translate).toBe("-50% 0");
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
    const offenders = Object.entries(sheets)
      .filter(([path]) => path !== "./media-card.css" && !LEGACY_CARD_CSS.has(path))
      .flatMap(([path, css]) => copiedCardSelections(css).map((selector) => `${path}: ${selector}`));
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
    expect(copiedCardSelections(".pw-card[data-on] { outline: 3px solid var(--accent-strong); }")).toEqual([
      ".pw-card[data-on]",
    ]);
  });
});
