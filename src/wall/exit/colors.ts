// 从 `.wall-host` 计算样式一次解析日夜模式与材质颜色，播放中不再重复读取样式。
import type { ExitTheme, Rgb } from "./types";

const DAY_SURFACE: Rgb = [255 / 255, 253 / 255, 248 / 255];
const NIGHT_SURFACE: Rgb = [37 / 255, 35 / 255, 54 / 255];
const DAY_CARD = "rgb(220, 219, 216)";
const NIGHT_CARD = "rgb(34, 34, 36)";
const DAY_VEIL = "rgb(43, 39, 71)";
const NIGHT_VEIL = "rgb(15, 14, 23)";

/** 解析浏览器 `rgb(...)` / `rgba(...)` / `#rrggbb` 字符串为归一化 RGB [0..1]。 */
export function parseCssRgb(raw: string): Rgb | null {
  const s = raw.trim();
  const rgb = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i.exec(s);
  if (rgb) {
    return [
      Math.min(1, Math.max(0, Number(rgb[1]) / 255)),
      Math.min(1, Math.max(0, Number(rgb[2]) / 255)),
      Math.min(1, Math.max(0, Number(rgb[3]) / 255)),
    ];
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(s);
  if (hex) {
    return [
      parseInt(hex[1].slice(0, 2), 16) / 255,
      parseInt(hex[1].slice(2, 4), 16) / 255,
      parseInt(hex[1].slice(4, 6), 16) / 255,
    ];
  }
  return null;
}

function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function fallbackDark(): boolean {
  const attr = document.documentElement.dataset.theme;
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
}

/**
 * 在 `.wall-host` 上通过一次性隐藏探针解析 `light-dark()` 令牌的真实计算值。
 * 若运行在无完整 CSS 引擎的测试环境（如 jsdom）中，则回退到设计系统定义的日/夜基准值。
 */
export function resolveExitTheme(host: HTMLElement): ExitTheme {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;" +
    "color:var(--surface);background-color:var(--card);border-color:var(--veil);";
  host.appendChild(probe);
  let surfaceRaw = "";
  let cardRaw = "";
  let veilRaw = "";
  try {
    const cs = getComputedStyle(probe);
    surfaceRaw = cs.color;
    cardRaw = cs.backgroundColor;
    veilRaw = cs.borderTopColor || cs.borderColor;
  } finally {
    probe.remove();
  }

  const parsedSurface = parseCssRgb(surfaceRaw);
  const dark = parsedSurface ? relativeLuminance(parsedSurface) < 0.45 : fallbackDark();
  const parsedCard = parseCssRgb(cardRaw);
  const parsedVeil = parseCssRgb(veilRaw);

  return {
    dark,
    surfaceRgb: parsedSurface ?? (dark ? NIGHT_SURFACE : DAY_SURFACE),
    cardCss: parsedCard ? cardRaw : dark ? NIGHT_CARD : DAY_CARD,
    veilCss: parsedVeil ? veilRaw : dark ? NIGHT_VEIL : DAY_VEIL,
  };
}
