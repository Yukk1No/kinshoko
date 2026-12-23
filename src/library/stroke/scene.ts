import type { PaletteColor } from "../imagePalette";

/** 六种画材，一张图用其中一种。 */
export const MEDIA = ["watercolor", "knife", "brush", "crayon", "marker", "woodblock"] as const;
export type Medium = (typeof MEDIA)[number];

/** 要画的一幅。画法是纯函数：两幅的这些都相同，画出来就逐像素相同，所以它也是缓存的键。 */
export type Scene = {
  medium: Medium;
  /** 纹路的种子，跟着图片走。 */
  seed: number;
  colors: PaletteColor[];
  /** CSS 像素；画出来的位图再乘 `scale`。 */
  width: number;
  height: number;
  scale: number;
  night: boolean;
  /** 正在看的那一种颜色，别的退淡；-1 是没有在看。 */
  focus: number;
};

export const STROKE_HEIGHT = 48;

/** 一笔落在什么颜色的纸上：详情侧栏的 `--surface`，日间与夜间。 */
export const PAPER = { day: "#fffdf8", night: "#252336" };

/** 一张图用哪种画材、什么纹路，只由它的 ID 决定：换宽度、换主题、进查看器、下次再看都不变。 */
export function strokeStyle(imageId: string): { medium: Medium; seed: number } {
  // FNV-1a
  let seed = 0x811c9dc5;
  for (let i = 0; i < imageId.length; i++) seed = Math.imul(seed ^ imageId.charCodeAt(i), 0x01000193);
  seed >>>= 0;
  return { medium: MEDIA[seed % MEDIA.length], seed };
}

/** 相对亮度，0 到 1。 */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 贴近日间或夜间的纸色：排在末尾，颜料用尽的地方会看不见。 */
const nearPaper = ({ hex }: PaletteColor) => {
  const light = luminance(hex);
  return light > 0.72 || light < 0.06;
};

/** 按占比从大到小；第三种起，贴近纸色的往前挪，不落在收笔处。 */
export function arrange(colors: PaletteColor[]): PaletteColor[] {
  const rest = colors.slice(2);
  return [...colors.slice(0, 2), ...rest.filter(nearPaper), ...rest.filter((color) => !nearPaper(color))];
}

/** 再少的颜色也占一小段，才看得见、点得到。 */
const LEAST = 0.1;
/** 一笔的两头离左右边各多远。 */
const INSET: Record<Medium, [head: number, tail: number]> = {
  watercolor: [2, 2],
  knife: [1, 2],
  brush: [1, 1],
  crayon: [3, 4],
  marker: [2, 3],
  woodblock: [2, 3],
};

/** 画的时候相邻颜色在哪里分界（CSS 像素），头尾是整笔的两端。 */
export function seamsOf(medium: Medium, colors: PaletteColor[], width: number): number[] {
  const [head, tail] = INSET[medium];
  const lengths = colors.map(({ share }) => Math.max(share, LEAST));
  const whole = lengths.reduce((sum, one) => sum + one, 0);
  let x = head;
  return [head, ...lengths.map((one) => (x += (one / whole) * (width - head - tail)))];
}

/** 前一刀的刀口鼓出去、压着后一坨，看上去的分界比 `seamsOf` 靠右这么多。 */
const KNIFE_OVERHANG = 3;

/** 点哪里算哪种颜色：和看上去的分界对齐，两头铺满整条。 */
export function hitsOf(medium: Medium, colors: PaletteColor[], width: number): number[] {
  const shift = medium === "knife" ? KNIFE_OVERHANG : 0;
  const inner = seamsOf(medium, colors, width).slice(1, -1);
  return [0, ...inner.map((x) => x + shift), width];
}
