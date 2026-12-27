import { toLinear } from "./lightness";
import type { Scene } from "./scene";

/** 几种画材共用的底子：噪声、OKLab 颜色、颜料浓淡，和逐像素走一遍。 */
export type Lab = [number, number, number];

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const step = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const bump = (v: number, w: number) => Math.exp(-(v * v) / (w * w));

const PERM = new Uint8Array(512);

/** 按种子重排噪声：同一个种子每次都是同一份纹路。画一幅之前先调用。 */
export function reseed(seed: number) {
  let s = seed >>> 0;
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = (s >>> 8) % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}

const GX = new Float32Array(256);
const GY = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  GX[i] = Math.cos((i / 256) * Math.PI * 2);
  GY[i] = Math.sin((i / 256) * Math.PI * 2);
}
/** 梯度噪声，大约 -1 到 1。 */
export function noise(x: number, y: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const X = xi & 255;
  const Y = yi & 255;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const aa = PERM[PERM[X] + Y];
  const ab = PERM[PERM[X] + ((Y + 1) & 255)];
  const ba = PERM[PERM[(X + 1) & 255] + Y];
  const bb = PERM[PERM[(X + 1) & 255] + ((Y + 1) & 255)];
  const a = GX[aa] * fx + GY[aa] * fy;
  const b = GX[ba] * (fx - 1) + GY[ba] * fy;
  const c = GX[ab] * fx + GY[ab] * (fy - 1);
  const d = GX[bb] * (fx - 1) + GY[bb] * (fy - 1);
  return mix(mix(a, b, u), mix(c, d, u), v) * 1.5;
}
export const fbm = (x: number, y: number, n: number) => {
  let sum = 0;
  let amp = 0.55;
  for (let i = 0; i < n; i++) {
    sum += noise(x, y) * amp;
    x = x * 2.03 + 17.3;
    y = y * 2.03 + 9.1;
    amp *= 0.5;
  }
  return sum;
};

const GAMMA = new Uint8ClampedArray(4097);
for (let i = 0; i <= 4096; i++) {
  const v = i / 4096;
  GAMMA[i] = Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
}
const toByte = (v: number) => GAMMA[Math.round(clamp(v) * 4096)];
export function lab(hex: string): Lab {
  return labOf([1, 3, 5].map((at) => toLinear(Number.parseInt(hex.slice(at, at + 2), 16) / 255)) as Lab);
}
export const paperOf = ({ paper }: Scene) =>
  labOf(
    paper
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((v) => toLinear(Number(v) / 255)) as Lab,
  );
export function labOf([r, g, b]: Lab): Lab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7825717662 * m - 0.808675766 * s,
  ];
}
export function put(out: Uint8ClampedArray, at: number, L: number, a: number, b: number, alpha: number) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  out[at] = toByte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  out[at + 1] = toByte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  out[at + 2] = toByte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  out[at + 3] = Math.round(clamp(alpha) * 255);
}

/** 接近纯黑时明度再往下没有余地，浓淡改成往上走：薄处透一点光，黑颜料也看得出笔触。 */
export const lift = (L: number, thin: number) => {
  const black = step(0.3, 0.05, L);
  return L + black * clamp(0.13 + thin * 0.13, 0, 0.32);
};

type Paint = {
  own: Lab;
  /** 加水冲淡后的样子：明度靠近纸，色相留着，不发灰。 */
  thin: Lab;
  /** 0 到 1，越贴近纸色越大：要靠边和纹理才看得出来。 */
  near: number;
  /** 颜料堆厚的地方往哪边走：-1 变深，1 变亮（夜间纸上的深色）。 */
  dense: number;
};

export function paintsOf(scene: Scene): Paint[] {
  const { colors, night } = scene;
  const P = paperOf(scene);
  return colors.map(({ hex }) => {
    const own = lab(hex);
    const apart = Math.hypot(own[0] - P[0], (own[1] - P[1]) * 1.6, (own[2] - P[2]) * 1.6);
    const chroma = Math.hypot(own[1], own[2]);
    const L = mix(own[0], P[0], night ? 0.5 : 0.6);
    // 很深、很灰的颜色冲淡后只剩一点点色相，补足一点才不像脏水。
    const keep = clamp(chroma * 0.62, Math.min(chroma * 1.6, 0.024), 0.085);
    const turn = chroma > 1e-4 ? keep / chroma : 0;
    // 纯灰是 0：冲淡后仍是灰，不借纸色，也不添色相；带一点色相的才有下面两样
    const hued = step(5e-4, 0.006, chroma);
    // 越没有色相的颜色，透出的纸色越多
    const tint = night ? hued * mix(0.5, mix(1.3, 0.5, step(0.012, 0.035, chroma)), step(0.35, 0.7, own[0])) : 0;
    const ash = night ? 0 : hued * step(0.012, 0, chroma) * step(0.7, 0.35, own[0]);
    return {
      own,
      // 夜间冲淡时透出纸的蓝紫，米白退成雾紫而不是脏灰
      // 日间很灰的深色几乎没有色相可留，退成一点墨紫
      thin: [L, own[1] * turn + P[1] * tint + ash * 0.006, own[2] * turn + P[2] * tint - ash * 0.02],
      near: 1 - step(0.05, 0.22, apart),
      dense: night ? mix(1, -1, step(0.42, 0.62, own[0])) : -1,
    };
  });
}

/** 逐像素走一遍。 */
export function each({ width, height, scale }: Scene, draw: (x: number, y: number, at: number) => void) {
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) draw((i + 0.5) / scale, (j + 0.5) / scale, (j * w + i) * 4);
}
