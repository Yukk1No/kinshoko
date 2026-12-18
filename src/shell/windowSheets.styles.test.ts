import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import frame from "./frame.css?raw";
import drawer from "./sidebar-drawer.css?raw";
import inspector from "./inspector.css?raw";
import tokens from "../styles/tokens.css?raw";
import materials from "../styles/tokens-materials.css?raw";
import { SIDEBAR_HANDLE } from "./paneFit";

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
const SHELL_CLASSES = ["app-workspace", "app-body", "side-sheet", "sidebar-slot"];

function classNames(source: string): string[] {
  return [...source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].flatMap(([, plain, template]) =>
    (plain ?? template).split(/\s+/),
  );
}

describe("窗口外壳（#967）", () => {
  it("三张纸共用一条外观规则", () => {
    const look = cssRule(frame, ":is(.side-sheet, .app-main, .inspector, .sidebar-handle)");
    expect(look).toMatchObject({
      position: "relative",
      overflow: "hidden",
      "border-radius": "var(--r)",
      "box-shadow": "var(--sheet-lift)",
    });
    expect(
      cssRule(frame, ':is(.side-sheet, .app-main, .inspector, .sidebar-handle):not([data-collapsed="true"])::before'),
    ).toMatchObject({ "box-shadow": "var(--sheet-top)", "pointer-events": "none" });
  });

  it("纸的外观令牌只在 frame.css 里用", () => {
    const users = Object.entries(sheets)
      .filter(([, css]) => /var\(--sheet-(?:lift|top)\)/.test(css))
      .map(([path]) => path)
      .filter((path) => path !== "./frame.css" && !(path in SHEET_LOOK_ELSEWHERE))
      .sort();
    expect(users).toEqual([]);
  });

  it("工作区侧栏与详情面板的基础规则只写行为与尺寸，不再抄一份纸", () => {
    const paper = ["position", "overflow", "border-radius", "background", "box-shadow"];
    expect(Object.keys(cssRule(drawer, ".sidebar-slot"))).toEqual(["clip-path", "transition"]);
    expect(Object.keys(cssRule(inspector, ".inspector")).filter((key) => paper.includes(key))).toEqual([]);
  });

  it("侧栏开合只平移这张纸，不改宽度：宽度过渡会把纸收到比两个圆角还窄，圆角跟着被压小", () => {
    const collapsed = cssRule(drawer, '.sidebar-slot[data-collapsed="true"]');
    expect(collapsed).toMatchObject({
      transform: "translateX(calc(-100% - var(--sheet-gap)))",
      visibility: "hidden",
    });
    for (const rule of [collapsed, cssRule(drawer, ".sidebar-slot")]) {
      expect(Object.keys(rule).filter((key) => /width|margin/.test(key))).toEqual([]);
      expect(rule.transition).not.toMatch(/width|margin/);
      expect(rule.transition).toMatch(/transform var\(--t-slow\) var\(--ease\)/);
    }
  });

  it("把手正好两个纸的圆角宽，圆角不被压小；排版里扣的宽度与它和纸间缝一致", () => {
    expect(cssRule(drawer, ".sidebar-handle").width).toBe("var(--sidebar-handle)");
    expect(materials).toMatch(/--sidebar-handle: calc\(var\(--r\) \* 2\);/);
    const px = (css: string, name: string) => Number(css.match(new RegExp(`${name}: (\\d+)px;`))?.[1]);
    expect(SIDEBAR_HANDLE).toBe(px(tokens, "--r") * 2 + px(materials, "--sheet-gap"));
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
