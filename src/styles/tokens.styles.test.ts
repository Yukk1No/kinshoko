import { describe, expect, it } from "vitest";

// 颜色只在令牌文件里写值（design/ui-system/tokens.md「令牌来源」）；其他样式表只写 var(--token)。
// 令牌分两份：基础令牌与复合材质（tokens-materials.css）。
const TOKEN_FILES = new Set(["./tokens.css", "./tokens-materials.css"]);
// 确有理由写死颜色的样式表列在这里，并写明理由。目前没有。
const ALLOWED: Record<string, string> = {};

const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

function hexLiterals(css: string): string[] {
  // 注释里的 #102 之类是工单号，不是颜色。
  const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return code.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
}

describe("颜色令牌", () => {
  it("令牌文件之外的样式表不写十六进制颜色", () => {
    const offenders = Object.entries(sheets)
      .filter(([path]) => !TOKEN_FILES.has(path) && !(path in ALLOWED))
      .flatMap(([path, css]) => hexLiterals(css).map((hex) => `${path}: ${hex}`));
    expect(offenders).toEqual([]);
  });

  it("扫描能认出写在样式里的颜色，跳过注释", () => {
    expect(hexLiterals("/* #102 */ .a { color: #fff; border: 1px solid #A63A55cc; }")).toEqual(["#fff", "#A63A55cc"]);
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
/** 前景色落在底色上的对比度；半透明的底先叠在 `under` 上。 */
function contrast(fg: string, bg: string, under?: string): number {
  const [b, alpha] = rgba(bg);
  const ground = alpha < 1 ? (b.map((c, i) => c * alpha + rgba(under!)[0][i] * (1 - alpha)) as Rgb) : b;
  const lum = (rgb: Rgb) =>
    rgb
      .map((c) => {
        c /= 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      })
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(rgba(fg)[0]), lum(ground)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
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
