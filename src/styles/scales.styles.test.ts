import { describe, expect, it } from "vitest";
import { codeLayers } from "../ui/codeStyle.scan";
import {
  allDecls,
  type Exemption,
  hardRadii,
  inlineStyles,
  jsxTree,
  repoFiles,
  settle,
  show,
} from "../ui/popupWizard.scan";

// 控件高度、层级、不可用、半透明面板只取令牌（design/ui-system/scales.md）。
// 令牌分两份：基础令牌与复合材质（tokens-materials.css）。
const TOKEN_FILES = new Set(["./tokens.css", "./tokens-materials.css"]);

const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 层级也会写在代码里（`style`、`el.style.zIndex`），样式表的扫描看不到。
const code = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const LINE = "线条的圆头：2–3 px 宽的指示线，圆角只是半个线宽";
// 写成数值的圆角，都是长期例外，各写理由；不再命中时 settle 会报过期。
const RADII: Exemption[] = [
  { file: "src/desktop/capture.css", scope: ".capture-handle", prop: "border-radius", reason: "框选的 8 px 小手柄" },
  {
    file: "src/desktop/desk-groups.css",
    scope: ".desk-screen > span",
    prop: "border-radius",
    reason: "排布示意图里缩小的图片，不是控件",
  },
  {
    file: "src/shell/inspector.css",
    scope: ".k-tags .k-tag-meter",
    prop: "border-radius",
    reason: "标签底边 3 px 高的把握程度线，只圆露在外面的一角",
  },
  { file: "src/shell/rail.css", scope: ".rail-indicator", prop: "border-radius", reason: LINE },
  { file: "src/settings/settings.css", scope: ".k-set-tab-indicator::before", prop: "border-radius", reason: LINE },
  { file: "src/shell/sidebar.css", scope: ".side-bands[data-sliding]::after", prop: "border-radius", reason: LINE },
  {
    file: "src/shell/sidebar.css",
    scope: '.lib-head-name:is([aria-current="page"], [aria-current="true"])::after',
    prop: "border-radius",
    reason: LINE,
  },
  {
    file: "src/shell/sidebar.css",
    scope: ".sidebar-tree .sidebar-tree::before",
    prop: "border-radius",
    reason: "子文件夹那一段左侧的底，只圆靠外的两角",
  },
  { file: "src/shell/sidebar.css", scope: ".folder-drag-line > i", prop: "border-radius", reason: LINE },
  {
    file: "src/ui/row.css",
    scope: '.k-row:is([aria-current="page"], [aria-current="true"])::after',
    prop: "border-radius",
    reason: LINE,
  },
  { file: "src/ui/menu.css", scope: ".k-menu-debug-timer", prop: "border-radius", reason: "菜单安全区的调试读数" },
  {
    file: "src/wall/DensityIsland.tsx",
    scope: "DensityIsland <motion.div>",
    prop: "border-radius",
    reason: "浮岛展开时由 motion 改变大小，圆角要给数值才不被拉变形；与 --r-xl 同值",
  },
];

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** 写成数字、且在 10 以上的 `z-index`。组件内部 1–9 的叠放不算；`calc()` 里按序号叠放的不算。 */
function bigZIndexes(css: string): string[] {
  return [...stripComments(css).matchAll(/z-index:\s*(\d+)\s*[;}]/g)]
    .filter((m) => Number(m[1]) >= 10)
    .map((m) => m[0]);
}

/** 不可用规则（`:disabled`、`[data-disabled]`、`[aria-disabled]`）里写死的、小于 1 的透明度。 */
function hardDisabledOpacity(css: string): string[] {
  return [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => /:disabled|\[data-disabled|\[aria-disabled/.test(m[1]))
    .flatMap((m) => [...m[2].matchAll(/opacity:\s*(0?\.\d+)\s*;/g)].map((o) => `${m[1].trim()} → ${o[1]}`));
}

/** 不经令牌的 `backdrop-filter`。 */
function hardBackdrops(css: string): string[] {
  return [...stripComments(css).matchAll(/backdrop-filter:\s*([^;}]+)/g)]
    .map((m) => m[1].trim())
    .filter((v) => !/^var\(--[\w-]+\)$/.test(v) && v !== "none");
}

function offenders(scan: (css: string) => string[]): string[] {
  return Object.entries(sheets)
    .filter(([path]) => !TOKEN_FILES.has(path))
    .flatMap(([path, css]) => scan(css).map((hit) => `${path}: ${hit}`));
}

describe("档位令牌", () => {
  it("10 以上的层级只用 --z-* 令牌", () => {
    expect(offenders(bigZIndexes)).toEqual([]);
    expect(codeLayers(repoFiles(code, "src/styles")).map(show)).toEqual([]);
  });

  it("代码里的层级扫描认得出各种写法，1–9 的组件内叠放与令牌放行", () => {
    const hits = codeLayers({
      "a.tsx": [
        "const A = { zIndex: 40 };",
        'el.style.zIndex = "99";',
        'el.style.setProperty("z-index", "10");',
        "export const B = () => <i style={{ zIndex: 1000 }} />;",
        'const C = { zIndex: 1, "z-index": "var(--z-popup)" };',
        'el.style.zIndex = on ? "2" : "";',
        'el.style.setProperty("--n", "40");',
      ].join("\n"),
    });
    expect(hits.map((hit) => `${hit.line} ${hit.value}`)).toEqual(["1 40", "2 99", "3 10", "4 1000"]);
  });

  it("不可用的深浅只用 --disabled-opacity", () => {
    expect(offenders(hardDisabledOpacity)).toEqual([]);
  });

  it("半透明面板的模糊只用令牌", () => {
    expect(offenders(hardBackdrops)).toEqual([]);
  });

  it("圆角只取令牌；写成数值的只有登记的几处", () => {
    const business = Object.fromEntries(Object.entries(sheets).filter(([path]) => !TOKEN_FILES.has(path)));
    const hits = hardRadii([
      ...allDecls(repoFiles(business, "src/styles")),
      ...inlineStyles(jsxTree(repoFiles(sources, "src/styles")).elements),
    ]);
    expect(settle(hits, RADII), "分组面 --r-group，控件 --r-ctl，里面一层 --r-ctl-in").toEqual({
      fresh: [],
      stale: [],
    });
  });

  it("菜单收回正文 13 与分组名 12 档，样式表不再有 11 / 14 字号", () => {
    expect(offenders((css) => stripComments(css).match(/font-size:\s*(?:11|14)px\b/g) ?? [])).toEqual([]);
  });

  it("扫描认得出各类写死的写法，跳过注释与例外", () => {
    expect(
      bigZIndexes("/* z-index: 99; */ .a { z-index: 3; } .b { z-index: 40; } .c { z-index: calc(100 - var(--i)); }"),
    ).toEqual(["z-index: 40;"]);
    expect(
      hardDisabledOpacity(".a:disabled { opacity: 0.4; } .b:hover { opacity: 0.4; } .c:disabled { opacity: 1; }"),
    ).toEqual([".a:disabled → 0.4"]);
    expect(hardBackdrops(".a { backdrop-filter: blur(12px); } .b { backdrop-filter: var(--glass-blur); }")).toEqual([
      "blur(12px)",
    ]);
  });
});
