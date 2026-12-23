import { describe, expect, it } from "vitest";
import {
  allDecls,
  duplicateTokens,
  type Exemption,
  hardShadows,
  inlineStyles,
  jsxTree,
  rawColours,
  repoFiles,
  settle,
  splitTop,
  tokenOverrides,
} from "../ui/popupWizard.scan";
import { codeColours } from "../ui/codeStyle.scan";
import { cssRule } from "../ui/cssRule";

// 颜色只在令牌文件里写值（design/ui-system/tokens.md「令牌来源」）；其他样式表只写 var(--token)。
// 令牌分两份：基础令牌与复合材质（tokens-materials.css）。
const TOKEN_FILES = new Set(["./tokens.css", "./tokens-materials.css"]);
const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

const sources = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// 画布、WebGL 与 SVG 属性的颜色写在代码里，上面的样式扫描看不到。
const code = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*", "!../**/*fixtures*", "!../test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const isToken = (path: string) => TOKEN_FILES.has(path);
const pick = (keep: (path: string) => boolean) =>
  allDecls(repoFiles(Object.fromEntries(Object.entries(sheets).filter(([path]) => keep(path))), "src/styles"));
const tokenDecls = pick(isToken);
// 业务样式与 TSX 里算得出的行内样式一起查。
const business = [
  ...pick((path) => !isToken(path)),
  ...inlineStyles(jsxTree(repoFiles(sources, "src/styles")).elements),
];
const CLEAN = { fresh: [], stale: [] };

const DEBUG = "菜单安全区的调试图形，默认不显示，不属于界面配色";
const RAW_COLOURS: Exemption[] = [
  { file: "src/ui/menu.css", scope: ".k-menu-debug-zone", prop: "fill", reason: DEBUG },
  { file: "src/ui/menu.css", scope: ".k-menu-debug-zone", prop: "stroke", reason: DEBUG },
  { file: "src/ui/menu.css", scope: ".k-menu-debug-strip", prop: "stroke", reason: DEBUG },
  { file: "src/ui/menu.css", scope: ".k-menu-debug-timer", prop: "background", reason: DEBUG },
  { file: "src/ui/menu.css", scope: ".k-menu-debug-timer", prop: "color", reason: DEBUG },
  {
    file: "src/shell/sidebar.css",
    scope: ".k-fold-icon mask .flap",
    prop: "fill",
    reason: "SVG 蒙版里黑色表示挖空，不是界面颜色",
  },
  {
    file: "src/shell/sidebar.css",
    scope: ".k-fold-icon mask .flap",
    prop: "stroke",
    reason: "SVG 蒙版里黑色表示挖空，不是界面颜色",
  },
];

const MASK = "SVG 蒙版：白色露出、黑色挖空，不是界面颜色";
const EXIT = "读不到计算样式时的备用色，与令牌同值，由 wall/exit/colors.test.ts 对照";
const CODE_COLOURS: Exemption[] = [
  { file: "src/desktop/CaptureEmpty.tsx", scope: "fill", prop: "color", count: 2, reason: MASK },
  { file: "src/library/FoldIcon.tsx", scope: "fill", prop: "color", reason: MASK },
  { file: "src/shell/RailIcons.tsx", scope: "fill", prop: "color", count: 4, reason: MASK },
  { file: "src/shell/RailIcons.tsx", scope: "stroke", prop: "color", count: 2, reason: MASK },
  { file: "src/wall/exit/colors.ts", scope: "DAY_CARD", prop: "color", reason: EXIT },
  { file: "src/wall/exit/colors.ts", scope: "NIGHT_CARD", prop: "color", reason: EXIT },
  { file: "src/wall/exit/colors.ts", scope: "DAY_VEIL", prop: "color", reason: EXIT },
  { file: "src/wall/exit/colors.ts", scope: "NIGHT_VEIL", prop: "color", reason: EXIT },
  {
    file: "src/wall/exit/snapshot.ts",
    scope: "BinaryExpression",
    prop: "color",
    reason: "和计算样式比对，认出全透明的底，不画出来",
  },
];

const STACK = "一摞的纸：细边、落影与高光按纸张摆法一层层画，颜色取 --sheet-* 与 --contact";
const SHADOWS: Exemption[] = [
  { file: "src/wall/wall.css", scope: ".card.is-stack > .stack-sheet", prop: "box-shadow", reason: STACK },
  { file: "src/wall/wall.css", scope: ".card.is-stack > .stack-cover", prop: "box-shadow", reason: STACK },
  {
    file: "src/wall/wall.css",
    scope: ".card.is-stack > .stack-sheet::after, .card.is-stack > .stack-cover::after",
    prop: "box-shadow",
    reason: STACK,
  },
  { file: "src/wall/wall.css", scope: ".card.is-stack:hover > .stack-cover", prop: "box-shadow", reason: STACK },
  { file: "src/wall/wall.css", scope: ".tray-ghost", prop: "box-shadow", reason: STACK },
  {
    file: "src/wall/wall.css",
    scope: ".wall-tray",
    prop: "box-shadow",
    reason: "图片墙上原位展开的凹槽，只有这一处，颜色取 --contact 与 --tray-rim",
  },
  {
    file: "src/ui/media-card.css",
    scope: ".k-media-card.is-stack .k-media-card-content",
    prop: "box-shadow",
    reason: STACK,
  },
  {
    file: "src/ui/media-card.css",
    scope: ".k-media-card.is-stack:hover .k-media-card-content",
    prop: "box-shadow",
    reason: STACK,
  },
  {
    file: "src/ui/media-card.css",
    scope: ".k-media-card.is-stack > .k-media-sheet",
    prop: "box-shadow",
    reason: STACK,
  },
  {
    file: "src/desktop/desk-groups.css",
    scope: ".desk-sheet .desk-picture",
    prop: "box-shadow",
    reason: "白纸上的参考图：细边加一道接触投影，颜色取 --sheet-edge 与 --contact（visual-and-motion.md）",
  },
  { file: "src/ui/ui-dock.css", scope: ".k-key", prop: "box-shadow", reason: "实体键帽的底边线，只用在设置与提示里" },
  {
    file: "src/ui/ui.css",
    scope: ".k-checkbox:is([data-checked], [data-indeterminate])",
    prop: "box-shadow",
    reason: "勾选方框的顶边高光，投影取 --shadow-raise（checkbox.md）",
  },
  { file: "src/shell/seal-fx.css", scope: ".fx-burst", prop: "box-shadow", reason: "切换安全模式时的一次光点动效" },
  { file: "src/shell/topbar.css", scope: ".topbar", prop: "box-shadow", reason: "顶栏的下边线，画在里面不占高度" },
];

describe("颜色令牌", () => {
  it("令牌文件之外不直接写颜色：十六进制、颜色函数、颜色名、渐变与混色里的色值都算", () => {
    expect(settle(rawColours(business), RAW_COLOURS), "改用 tokens.css 或 tokens-materials.css 里的 var(--…)").toEqual(
      CLEAN,
    );
  });

  it("代码里也不直接写颜色：画布、WebGL 与 SVG 属性从令牌读计算值，或用 currentColor", () => {
    expect(settle(codeColours(repoFiles(code, "src/styles")), CODE_COLOURS)).toEqual(CLEAN);
  });

  it("代码里的颜色扫描认得出各种写法，不误报编号、类型与注释", () => {
    const hits = codeColours({
      "a.tsx": [
        'const INK = "#2b2747";',
        'ctx.fillStyle = "rgba(0, 0, 0, 0.5)";',
        "const css = `color-mix(in oklch, rgb(1 2 3) ${n}%, transparent)`;",
        'export const Icon = () => <path fill="white" stroke="#000" className="red" />;',
        "// #ffffff",
        'type Model = "gray" | "#fff";',
        'const issue = "见 #1234"; const id = "#a"; const kind = "gray";',
        "const mask = `url(#${id})`;",
        'export const Ok = () => <path fill="currentColor" stroke="none" />;',
      ].join("\n"),
    });
    expect(hits.map((hit) => `${hit.line} ${hit.scope}`)).toEqual([
      "1 INK",
      "2 AssignmentExpression",
      "3 TemplateLiteral",
      "4 fill",
      "4 stroke",
    ]);
  });

  it("令牌只在两份令牌文件里定义，别处不改写", () => {
    const names = new Set(tokenDecls.map((decl) => decl.prop).filter((prop) => prop.startsWith("--")));
    expect(names.has("--paper-1")).toBe(true);
    expect(settle(tokenOverrides(business, names), [])).toEqual(CLEAN);
  });

  it("同一主题里一个令牌只定义一次，两份文件一起查", () => {
    expect(settle(duplicateTokens(tokenDecls), [])).toEqual(CLEAN);
  });

  it("投影用令牌；自己写偏移与模糊的只有登记的几处", () => {
    expect(settle(hardShadows(business), SHADOWS), "浮起取 --shadow-float，控件取 --shadow-raise").toEqual(CLEAN);
  });
});

// 日间取 light-dark() 的第一段，夜间取第二段（括号里的 rgba() 也有逗号，只在最外层切开）。
function themeTokens(theme: "day" | "night"): Record<string, string> {
  const tokens = [...TOKEN_FILES]
    .map((path) => sheets[path])
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const pairs = [...tokens.matchAll(/(--[\w-]+):\s*light-dark\((.+)\);/g)].map((m) => {
    let depth = 0;
    const cut = [...m[2]].findIndex((c) => (depth += c === "(" ? 1 : c === ")" ? -1 : 0) === 0 && c === ",");
    return [m[1], (theme === "day" ? m[2].slice(0, cut) : m[2].slice(cut + 1)).trim()];
  });
  return Object.fromEntries(pairs);
}

type Rgb = [number, number, number];
function rgba(value: string): [Rgb, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [[0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb, 1];
  const fn = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(value);
  if (!fn) throw new Error(`不是纯色：${value}`);
  return [[+fn[1], +fn[2], +fn[3]], +fn[4]];
}
/** 前景色落在底色上的对比度；半透明的底先叠在 `under` 上，半透明的前景叠在最终底色上。 */
function contrast(fg: string, bg: string, under?: string): number {
  const [b, alpha] = rgba(bg);
  const ground = alpha < 1 ? (b.map((c, i) => c * alpha + rgba(under!)[0][i] * (1 - alpha)) as Rgb) : b;
  const [f, fgAlpha] = rgba(fg);
  const face = fgAlpha < 1 ? (f.map((c, i) => c * fgAlpha + ground[i] * (1 - fgAlpha)) as Rgb) : f;
  const lum = (rgb: Rgb) =>
    rgb
      .map((c) => {
        c /= 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      })
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(face), lum(ground)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** 拆出 light-dark(day, night) 中当前主题的值，并展开 var(--token) 引用。 */
function resolveColor(value: string, theme: "day" | "night", root: Record<string, string>): string {
  const trimmed = value.trim();
  const ref = /^var\((--[\w-]+)\)$/.exec(trimmed);
  if (ref) return resolveColor(root[ref[1]], theme, root);
  const ld = /^light-dark\((.+)\)$/.exec(trimmed);
  if (ld) {
    const [day, night] = splitTop(ld[1], ",");
    return resolveColor(theme === "day" ? day : night, theme, root);
  }
  return trimmed;
}

/** 从多层 box-shadow 中取出 1px 内描边层的颜色表达式。 */
function insetRingColor(shadow: string): string {
  const ring = splitTop(shadow, ",").find((layer) => /^inset\s+0(?:px)?\s+0(?:px)?\s+0(?:px)?\s+1px\s+/.test(layer));
  if (!ring) throw new Error(`缺少 1px 内描边层：${shadow}`);
  return ring.replace(/^inset\s+0(?:px)?\s+0(?:px)?\s+0(?:px)?\s+1px\s+/, "");
}

describe("警告、强调、人工三种颜色分开（#482）", () => {
  for (const theme of ["day", "night"] as const) {
    const t = themeTokens(theme);
    const name = theme === "day" ? "日间" : "夜间";
    it(`${name}：警告色不和强调色、人工色、危险色共用一个值`, () => {
      for (const other of ["--accent", "--manual", "--danger"]) expect(t["--warn"], other).not.toBe(t[other]);
      expect(t["--warn-strong"]).not.toBe(t["--manual-strong"]);
    });
    it(`${name}：警告文字在各层底色上、胶囊文字在浅底上都到 4.5:1`, () => {
      for (const ground of ["--bg", "--surface", "--surface-2", "--sunken", "--canvas-card", "--canvas-card-muted"]) {
        expect(contrast(t["--warn"], t[ground]), ground).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(t["--warn-strong"], t["--warn-soft"], t["--surface"])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["--manual-strong"], t["--manual-soft"], t["--surface"])).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe("安静危险按钮的浅底与深字", () => {
  for (const theme of ["day", "night"] as const) {
    const t = themeTokens(theme);
    const name = theme === "day" ? "日间" : "夜间";
    it(`${name}：深字叠在浅红底上、浅红底落在各层底色上都到 4.5:1`, () => {
      for (const ground of ["--bg", "--surface", "--surface-2", "--sunken", "--canvas-card", "--canvas-card-muted"]) {
        expect(contrast(t["--danger-strong"], t["--danger-soft"], t[ground]), ground).toBeGreaterThanOrEqual(4.5);
      }
    });
    it(`${name}：危险深字不和警告深字共用一个值`, () => {
      expect(t["--danger-strong"]).not.toBe(t["--warn-strong"]);
      expect(t["--danger-soft"]).not.toBe(t["--warn-soft"]);
    });
  }
});

describe("托盘里没有语气的胶囊（“默认”）与别名标签", () => {
  const pill = ".k-tray .k-pill:not(.is-ok, .is-warn, .is-accent, .is-mine)";
  it("只换底和一圈细线，都取令牌；有语气的胶囊不受影响", () => {
    expect(cssRule(sheets["../ui/ui-dock.css"], pill)).toEqual({
      background: "var(--seg-track)",
      "box-shadow": "inset 0 0 0 1px var(--pop-edge)",
    });
    expect(cssRule(sheets["../ui/token.css"], ".k-tray .k-token.is-surface")).toEqual(
      cssRule(sheets["../ui/ui-dock.css"], pill),
    );
    expect(cssRule(sheets["../ui/ui-dock.css"], ".k-pill").color).toBe("var(--ink-2)");
  });
  for (const theme of ["day", "night"] as const) {
    const t = themeTokens(theme);
    const name = theme === "day" ? "日间" : "夜间";
    it(`${name}：底与托盘分得开（原来的 --surface-2 分不开），字到 4.5:1`, () => {
      const onTray = (fg: string) => contrast(fg, t["--seg-track"], t["--paper-1"]);
      expect(contrast(t["--paper-1"], t["--surface-2"])).toBeLessThan(1.05);
      expect(onTray(t["--paper-1"])).toBeGreaterThan(1.1);
      expect(onTray(t["--ink-2"])).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe("中性画布上的卡片（订阅页补充件 §2.3）", () => {
  for (const theme of ["day", "night"] as const) {
    const t = themeTokens(theme);
    const name = theme === "day" ? "日间" : "夜间";
    it(`${name}：正文与次要文字在浮纸卡和沉静卡上都到 4.5:1`, () => {
      for (const ground of ["--canvas-card", "--canvas-card-muted"]) {
        for (const ink of ["--ink", "--ink-2", "--accent-strong"])
          expect(contrast(t[ink], t[ground]), `${ink} / ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    });
    it(`${name}：浮纸卡比沉静卡亮，两者都比墙亮`, () => {
      expect(contrast(t["--canvas-card"], t["--canvas-card-muted"])).toBeGreaterThan(1.1);
      expect(contrast(t["--canvas-card-muted"], t["--wall"])).toBeGreaterThan(1.03);
    });
  }
});

describe("表单控件与开关的静止边框对比度（WCAG 2.2 SC 1.4.11）", () => {
  const root = cssRule(sheets["./tokens.css"].replace(/\/\*[\s\S]*?\*\//g, ""), ":root");
  const grounds = ["--surface", "--bg", "--sunken", "--paper-1", "--paper-2"] as const;

  it("未勾选的 .k-switch 带 1px --control-border 内描边，勾选后清除", () => {
    expect(cssRule(sheets["../ui/ui.css"], ".k-switch")["box-shadow"]).toBe("inset 0 0 0 1px var(--control-border)");
    expect(cssRule(sheets["../ui/ui.css"], ".k-switch[data-checked]")["box-shadow"]).toBe("none");
  });

  for (const theme of ["day", "night"] as const) {
    const t = themeTokens(theme);
    const name = theme === "day" ? "日间" : "夜间";

    it(`${name}：--control-border、--well-inset 与 --paper-field 在各底面上都到 3:1`, () => {
      const controlBorder = resolveColor(root["--control-border"], theme, root);
      const wellRest = resolveColor(insetRingColor(root["--well-inset"]), theme, root);
      const paperRest = resolveColor(insetRingColor(root["--paper-field"]), theme, root);
      for (const ground of grounds) {
        expect(contrast(controlBorder, t[ground]), `--control-border / ${ground}`).toBeGreaterThanOrEqual(3);
        expect(contrast(wellRest, t[ground]), `--well-inset / ${ground}`).toBeGreaterThanOrEqual(3);
        expect(contrast(paperRest, t[ground]), `--paper-field / ${ground}`).toBeGreaterThanOrEqual(3);
      }
    });

    it(`${name}：输入槽边框从静止到悬停再到聚焦逐级加深`, () => {
      const rest = resolveColor(insetRingColor(root["--well-inset"]), theme, root);
      const hover = resolveColor(insetRingColor(root["--well-inset-hover"]), theme, root);
      const focus = resolveColor(insetRingColor(root["--well-focus"]), theme, root);
      for (const ground of grounds) {
        const restRatio = contrast(rest, t[ground]);
        const hoverRatio = contrast(hover, t[ground]);
        const focusRatio = contrast(focus, t[ground]);
        expect(hoverRatio, `hover > rest on ${ground}`).toBeGreaterThan(restRatio);
        expect(focusRatio, `focus > hover on ${ground}`).toBeGreaterThan(hoverRatio);
      }
    });
  }
});
