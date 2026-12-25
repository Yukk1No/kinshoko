/** 一种主色：`share` 是它在色卡上占的比例（0 到 1），颜色条按它分宽度。平整的底色折算过，不是它占的面积。 */
export type PaletteColor = { hex: string; share: number };

type Cell = { rgb: number[]; count: number };
/** `inside` 按像素标出哪些属于底色，`count` 是它们的个数。 */
type Backdrop = { rgb: number[]; inside: Uint8Array; count: number };

/** 取色时把图缩到这么大：细的领带和勾线还分得出，读像素不会卡住界面。 */
const SAMPLE = 96;
/** 两种颜色至少差这么多（RGB 直线距离）才各占一段。 */
const APART = 44;
/** 占不到这个比例的颜色不列。 */
const LEAST = 0.015;
/** 和底色差到这么多还算平整的底，容得下压缩的噪点。 */
const FLAT = 16;
/** 底色以外不到这么多时，整张图就是一片颜色，底色按面积算。 */
const NEARLY_SOLID = 0.05;
/** 鲜艳到这个程度才算点缀色。 */
const ACCENT = 0.4;
/** 差到这么多的鲜艳颜色算同一种点缀色的深浅。 */
const ACCENT_REACH = 72;
/** 只在像素最多的这么多种里挑点缀色：满图杂色时有几千种，全试要近百毫秒。 */
const ACCENT_CANDIDATES = 200;

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const distance = (a: number[], b: number[]) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
/** 鲜艳程度 0 到 1：小面积的点缀色（头发、眼睛）靠它排到大片灰底前面。 */
const vivid = (rgb: number[]) => (Math.max(...rgb) - Math.min(...rgb)) / 255;
const sum = (values: number[]) => values.reduce((total, one) => total + one, 0);

/** 相近的像素归成一格，每格是它们的平均色。透明的像素不算。 */
function cellsOf(pixels: Uint8ClampedArray, indexes: number[]): Cell[] {
  const cells = new Map<number, Cell>();
  for (const index of indexes) {
    const i = index * 4;
    if (pixels[i + 3] < 128) continue;
    const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { rgb: [0, 0, 0], count: 0 }));
    for (let c = 0; c < 3; c++) cell.rgb[c] += pixels[i + c];
    cell.count++;
  }
  return [...cells.values()].map(({ rgb, count }) => ({ rgb: rgb.map((v) => v / count), count }));
}

/** 格子按张数和鲜艳程度挑，挑过的颜色附近不再挑。`first` 是一定要有的颜色。 */
function pick(cells: Cell[], limit: number, first: number[][] = []): number[][] {
  const rank = ({ rgb, count }: Cell) => count * (0.35 + vivid(rgb));
  const picked = [...first];
  for (const { rgb } of [...cells].sort((a, b) => rank(b) - rank(a))) {
    if (picked.length >= limit) break;
    if (picked.every((other) => distance(other, rgb) >= APART)) picked.push(rgb);
  }
  return picked;
}

function nearest(picked: number[][], rgb: number[]): number {
  let best = 0;
  for (let i = 1; i < picked.length; i++) if (distance(picked[i], rgb) < distance(picked[best], rgb)) best = i;
  return best;
}

/** 每个像素算进最近的那一种，得出每种颜色有多少像素。 */
function divide(picked: number[][], cells: Cell[]): number[] {
  const counts = picked.map(() => 0);
  for (const { rgb, count } of cells) counts[nearest(picked, rgb)] += count;
  return counts;
}

/**
 * 包住画面的平整底色：至少三条边各有一半以上是它，从边上连着往里走，到勾线或别的颜色为止。
 * 只看位置和是否平整，不看是什么颜色；画里同色的头发、衣服隔着勾线，不算在内。没有时是 null。
 */
function backdropOf(pixels: Uint8ClampedArray, width: number): Backdrop | null {
  const size = pixels.length / 4;
  const height = size / width;
  const row = (y: number) => Array.from({ length: width }, (_, x) => y * width + x);
  const column = (x: number) => Array.from({ length: height }, (_, y) => y * width + x);
  const sides = [row(0), row(height - 1), column(0), column(width - 1)];
  const within = (index: number, rgb: number[], reach: number) => {
    const i = index * 4;
    const off = (pixels[i] - rgb[0]) ** 2 + (pixels[i + 1] - rgb[1]) ** 2 + (pixels[i + 2] - rgb[2]) ** 2;
    return pixels[i + 3] >= 128 && off <= reach ** 2;
  };
  const surrounds = (rgb: number[]) =>
    sides.filter((side) => side.filter((i) => within(i, rgb, FLAT)).length > side.length / 2).length >= 3;
  // 边上最多的不一定是底色：地面铺满下边时，地面更多。
  const rgb = cellsOf(pixels, sides.flat())
    .sort((a, b) => b.count - a.count)
    .find((cell) => surrounds(cell.rgb))?.rgb;
  if (!rgb) return null;

  const seen = new Uint8Array(size);
  const inside = new Uint8Array(size);
  const around = (index: number) => {
    const x = index % width;
    const beside = [index - width, index + width, x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1];
    return beside.filter((next) => next >= 0 && next < size);
  };
  let count = 0;
  const outline: number[] = [];
  const waiting = sides.flat().filter((i) => within(i, rgb, FLAT));
  for (let index = waiting.pop(); index !== undefined; index = waiting.pop()) {
    if (seen[index]) continue;
    seen[index] = 1;
    if (!within(index, rgb, FLAT)) {
      outline.push(index);
      continue;
    }
    inside[index] = 1;
    count++;
    waiting.push(...around(index));
  }
  // 边界多半是慢慢变过去的，就是渐变或光晕，切在哪里都不对。只有一圈浅边、再往里就变了的，是抗锯齿。
  const fades = (index: number) =>
    within(index, rgb, FLAT * 2) && around(index).some((next) => !seen[next] && within(next, rgb, FLAT * 3));
  return outline.filter(fades).length > outline.length / 2 ? null : { rgb, inside, count };
}

/**
 * 挑出来的都不鲜艳时，把最显眼的点缀色也放进来。没有空位就从最接近的两种里换掉一种：块小、离其余颜色也近的那种。
 * 底色不换，也不算鲜艳。
 */
function withAccent(chosen: number[][], cells: Cell[], limit: number, ground: number[]): number[][] {
  const isGround = (rgb: number[]) => distance(rgb, ground) < APART;
  const enough = sum(cells.map(({ count }) => count)) * LEAST;
  // 占不够、反正不列的先去掉：几粒鲜艳的杂点不能顶掉真正的点缀色。
  const shares = divide(chosen, cells);
  const picked = chosen.filter((rgb, i) => isGround(rgb) || shares[i] >= enough);
  if (picked.some((rgb) => !isGround(rgb) && vivid(rgb) >= ACCENT)) return picked;
  const lively = cells
    .filter(({ rgb }) => vivid(rgb) >= ACCENT)
    .map((cell) => ({ ...cell, gap: distance(picked[nearest(picked, cell.rgb)], cell.rgb) }))
    .filter(({ gap }) => gap >= APART);
  // 只数最后会算到它名下的：离挑好的某种颜色更近的，换进来也归不了它。
  const reach = (from: Cell) => {
    let count = 0;
    for (const cell of lively) if (distance(cell.rgb, from.rgb) < Math.min(cell.gap, ACCENT_REACH)) count += cell.count;
    return count;
  };
  const [accent] = [...lively]
    .sort((a, b) => b.count - a.count)
    .slice(0, ACCENT_CANDIDATES)
    .map((cell) => ({ ...cell, reach: reach(cell) }))
    .filter((cell) => cell.reach >= enough)
    .sort((a, b) => b.reach * vivid(b.rgb) - a.reach * vivid(a.rgb) || b.count - a.count);
  if (!accent) return picked;
  if (picked.length < limit) return [...picked, accent.rgb];
  const counts = divide(picked, cells);
  // 底色不参加比较：和它接近的大块颜色不该因此被换掉。
  const own = picked.map((rgb, i) => ({ rgb, count: counts[i] })).filter(({ rgb }) => !isGround(rgb));
  const [spare] = own
    .map(({ rgb, count }) => {
      const [closest = Number.POSITIVE_INFINITY, next = 1] = own
        .filter((other) => other.rgb !== rgb)
        .map((other) => distance(other.rgb, rgb))
        .sort((a, b) => a - b);
      return { rgb, closest, loss: count * next };
    })
    .sort((a, b) => a.closest - b.closest || a.loss - b.loss);
  return spare ? picked.map((rgb) => (rgb === spare.rgb ? accent.rgb : rgb)) : picked;
}

/**
 * 底色以外的格子怎么挑：底色最多补到和画里最大的另一种颜色一样长，画里同色的部分已经够长就不补，再给点缀色留一格。
 */
function besideBackdrop(
  subject: Cell[],
  { rgb, count }: Backdrop,
  limit: number,
): { cells: Cell[]; picked: number[][] } {
  const picked = pick(subject, limit);
  const counts = divide(picked, subject);
  const same = picked.map((one) => distance(one, rgb) < APART);
  const own = sum(counts.filter((_, i) => same[i]));
  const added = Math.min(count, Math.max(...counts.filter((_, i) => !same[i]), 0) - own);
  if (added <= 0) return { cells: subject, picked: withAccent(picked, subject, limit, rgb) };
  const cells = [...subject, { rgb, count: added }];
  return { cells, picked: withAccent(pick(cells, limit, [rgb]), cells, limit, rgb) };
}

/**
 * 从像素（RGBA，一行 `width` 个）里取几种主色，各段比例加起来是 1。透明的像素不算。
 * 有平整的底色包住画面时，底色不按面积算，免得一片白底占满色卡。
 */
export function paletteOf(pixels: Uint8ClampedArray, width: number, limit = 5): PaletteColor[] {
  const all = Array.from({ length: pixels.length / 4 }, (_, index) => index);
  const backdrop = backdropOf(pixels, width);
  const subject = cellsOf(pixels, backdrop ? all.filter((index) => backdrop.inside[index] === 0) : all);
  const left = sum(subject.map(({ count }) => count));
  const byArea = () => {
    const cells = backdrop ? cellsOf(pixels, all) : subject;
    return { cells, picked: pick(cells, limit) };
  };
  const { cells, picked } =
    backdrop && left >= (left + backdrop.count) * NEARLY_SOLID ? besideBackdrop(subject, backdrop, limit) : byArea();
  const counts = divide(picked, cells);
  const total = sum(counts);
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
  const { data, width } = context.getImageData(0, 0, SAMPLE, SAMPLE);
  return paletteOf(data, width);
}
