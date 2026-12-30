// 按颜色找图的颜色换算：sRGB 与 OKLCh 互转。数值与核心 `library/palette` 用的同一套，尺上画的才和找到的对得上。
import type { Rgb } from "../ipc/colors";

export type Lch = { L: number; C: number; h: number };

const RAD = Math.PI / 180;

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encoded = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export const toHex = (rgb: readonly number[]) =>
  `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

export const toRgb = (hex: string): Rgb => {
  const at = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return [at(1), at(3), at(5)];
};

/** 亮度的近似值，0～1：只用来挑记号的墨色，不参加找图。 */
export const brightness = (hex: string) => {
  const [r, g, b] = toRgb(hex);
  return (r * 0.3 + g * 0.59 + b * 0.11) / 255;
};

export function lch(hex: string): Lch {
  const [r, g, b] = toRgb(hex).map((v) => linear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    C: Math.hypot(A, B),
    h: (Math.atan2(B, A) / RAD + 360) % 360,
  };
}

/** OKLab 换成线性 sRGB，可能超出显示得出来的范围。 */
export function linearRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const raw = (L: number, C: number, h: number) => linearRgb(L, C * Math.cos(h * RAD), C * Math.sin(h * RAD));
const inside = (c: number[]) => c.every((v) => v >= -0.0005 && v <= 1.0005);

/** 显示得出来的最鲜艳的那一档。 */
export function maxC(L: number, h: number): number {
  let lo = 0;
  let hi = 0.34;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (inside(raw(L, mid, h))) lo = mid;
    else hi = mid;
  }
  return lo;
}

export const hexOf = (L: number, C: number, h: number) =>
  toHex(raw(L, Math.min(C, maxC(L, h)), h).map((v) => 255 * encoded(clamp(v, 0, 1))));

/** 两种颜色有多远；太近的当成同一种，不重复加。 */
export function apart(a: string, b: string): number {
  const p = lch(a);
  const q = lch(b);
  const turn = (p.h - q.h) * RAD;
  return Math.hypot(p.L - q.L, Math.sqrt(Math.max(0, p.C ** 2 + q.C ** 2 - 2 * p.C * q.C * Math.cos(turn))));
}
