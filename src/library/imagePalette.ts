/** 一种主色：`share` 是它占的比例（0 到 1），颜色条按它分宽度。 */
export type PaletteColor = { hex: string; share: number };

/** 取色时把图缩到这么大：够分出主色，读像素不会卡住界面。 */
const SAMPLE = 48;
/** 两种颜色至少差这么多（RGB 直线距离）才各占一段。 */
const APART = 44;
/** 占不到这个比例的颜色不列。 */
const LEAST = 0.015;

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const distance = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** 鲜艳程度 0 到 1：小面积的点缀色（头发、眼睛）靠它排到大片灰底前面。 */
const vivid = (rgb: number[]) => (Math.max(...rgb) - Math.min(...rgb)) / 255;

/**
 * 从像素（RGBA）里取几种主色。相近的像素先归成一格，格子按张数和鲜艳程度挑，挑过的颜色附近不再挑；
 * 剩下的像素算进最近的那一种，所以各段比例加起来是 1。透明的像素不算。
 */
export function paletteOf(pixels: Uint8ClampedArray, limit = 5): PaletteColor[] {
  const cells = new Map<number, { sum: number[]; count: number }>();
  let total = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
    const cell = cells.get(key) ?? { sum: [0, 0, 0], count: 0 };
    for (let c = 0; c < 3; c++) cell.sum[c] += pixels[i + c];
    cell.count++;
    cells.set(key, cell);
    total++;
  }
  const colors = [...cells.values()].map(({ sum, count }) => ({ rgb: sum.map((v) => v / count), count }));
  const ranked = [...colors].sort((a, b) => b.count * (0.35 + vivid(b.rgb)) - a.count * (0.35 + vivid(a.rgb)));
  const picked: number[][] = [];
  for (const { rgb } of ranked) {
    if (picked.length === limit) break;
    if (picked.every((other) => distance(other, rgb) >= APART)) picked.push(rgb);
  }
  const counts = picked.map(() => 0);
  for (const { rgb, count } of colors) {
    let nearest = 0;
    for (let i = 1; i < picked.length; i++) if (distance(picked[i], rgb) < distance(picked[nearest], rgb)) nearest = i;
    counts[nearest] += count;
  }
  return picked
    .map((rgb, i) => ({ hex: hex(rgb), share: counts[i] / total }))
    .filter((color) => color.share >= LEAST)
    .sort((a, b) => b.share - a.share);
}

/** 从已经读到的图片里取主色；读不了画布时没有颜色条。 */
export function readPalette(image: HTMLImageElement): PaletteColor[] {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE;
  canvas.height = SAMPLE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return [];
  context.drawImage(image, 0, 0, SAMPLE, SAMPLE);
  return paletteOf(context.getImageData(0, 0, SAMPLE, SAMPLE).data);
}
