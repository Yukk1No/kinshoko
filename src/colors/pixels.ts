// 颜料的底子：纸纹、毛边和逐像素的小画板。只算像素，不碰画布；上屏由 `canvasOf` 换成一张画布再贴。
import { clamp } from "./oklab";

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const bump = (v: number, w: number) => Math.exp(-(v * v) / (w * w));

/** 每次打开都是同一份纹路。 */
const PERM = (() => {
  let seed = 20261228;
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = (seed >>> 8) % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return Uint8Array.from({ length: 512 }, (_, i) => order[i & 255]);
})();
const GX = Float32Array.from({ length: 256 }, (_, i) => Math.cos((i / 128) * Math.PI));
const GY = Float32Array.from({ length: 256 }, (_, i) => Math.sin((i / 128) * Math.PI));

export function noise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const X = xi & 255;
  const Y = yi & 255;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const left = PERM[X];
  const right = PERM[(X + 1) & 255];
  const above = Y;
  const below = (Y + 1) & 255;
  const a = PERM[left + above];
  const b = PERM[right + above];
  const c = PERM[left + below];
  const d = PERM[right + below];
  const top = mix(GX[a] * fx + GY[a] * fy, GX[b] * (fx - 1) + GY[b] * fy, u);
  const bottom = mix(GX[c] * fx + GY[c] * (fy - 1), GX[d] * (fx - 1) + GY[d] * (fy - 1), u);
  return mix(top, bottom, v) * 1.5;
}

export const fbm = (x: number, y: number) => noise(x, y) * 0.62 + noise(x * 2.03 + 17.3, y * 2.03 + 9.1) * 0.38;

/** 纸纹：颜料沉在窝里。两张色谱、所有色样用同一份。 */
export function tooth(x: number, y: number): number {
  const a = x * 0.82 + y * 0.57;
  const b = y * 0.82 - x * 0.57;
  return fbm(a * 0.42, b * 0.42) * 0.7 + noise(a * 1.15 + 40, b * 1.15) * 0.3;
}

/** 一笔的边：离边多远（里面是正的）。四条边各走各的，不是尺子裁的。 */
export function edgeOf(x: number, y: number, w: number, h: number, seed: number, r = 7, rough = 1): number {
  const top = noise(x * 0.021 + seed, 3.1) * 1.9 + noise(x * 0.09 + seed, 8.7) * 0.9;
  const bottom = noise(x * 0.019 + seed + 60, 5.3) * 2.1 + noise(x * 0.1 + seed, 14.7) * 0.9;
  const left = noise(y * 0.06 + seed, 21.3) * 2.2;
  const right = noise(y * 0.07 + seed, 27.9) * 2.4;
  const x0 = -1 + left * rough;
  const x1 = w + 1 - right * rough;
  const y0 = -0.4 + top * rough;
  const y1 = h + 0.4 - bottom * rough;
  const dx = Math.max(x0 + r - x, x - (x1 - r), 0);
  const dy = Math.max(y0 + r - y, y - (y1 - r), 0);
  const inner = Math.min(x - x0, x1 - x, y - y0, y1 - y);
  return (dx && dy ? r - Math.hypot(dx, dy) : inner) + noise(x * 0.33 + seed, y * 0.33) * 0.7 * rough;
}

/** 一张算好的位图。`id` 每张不同，画在它上面的记号按它记。 */
export type Pixels = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer>; id: number };

let made = 0;
export const pixels = (width: number, height: number): Pixels => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4),
  id: ++made,
});

/** 记住最近算过的若干份，满了就清空重来。 */
export function remember<T>(most: number) {
  const kept = new Map<string, T>();
  return (key: string, make: () => T): T => {
    let value = kept.get(key);
    if (value === undefined) {
      if (kept.size >= most) kept.clear();
      value = make();
      kept.set(key, value);
    }
    return value;
  };
}

const canvases = new WeakMap<Pixels, HTMLCanvasElement>();
/** 同一张位图只换成一次画布。 */
export function canvasOf(image: Pixels): HTMLCanvasElement {
  let canvas = canvases.get(image);
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")!.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    canvases.set(image, canvas);
  }
  return canvas;
}
