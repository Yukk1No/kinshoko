import type { PaletteColor } from "./imagePalette";

/**
 * 一笔色卡的形状：扁平笔蘸了几种颜料一次扫过去，一种颜色扫多长就是占多少，交界处笔毛互相咬合，收尾是露出纸面的枯笔。
 * 起伏都由固定的种子算出，同一张图每次画出来都一样。
 */
export const STROKE = { width: 280, height: 44 };

const HAIRS = 52;
/** 再少的颜色也扫出一小段，枯笔里才认得出来，也点得到。 */
const LEAST_SWEEP = 0.1;
/** 枯笔收尾处留给最后一种颜色的边。 */
const SWEEP = 276;
const MIDDLE = 22;
/** 从这里往后颜料越来越少。 */
const DRY_FROM = 128;

type Run = [from: number, to: number];

/** 0 到 1 的固定随机数。 */
const noise = (seed: number) => {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** 前后连贯的随机起伏，-1 到 1。 */
const drift = (at: number, seed: number) => {
  const from = Math.floor(at);
  const t = at - from;
  const ease = t * t * (3 - 2 * t);
  return (noise(from + seed * 57) * (1 - ease) + noise(from + 1 + seed * 57) * ease) * 2 - 1;
};

/** 第 `hair` 根笔毛走到 `x` 时的高低：整笔微微起伏，中段压得重一点。 */
function track(hair: number, x: number) {
  const t = x / STROKE.width;
  const press = 16.6 + Math.sin(t * Math.PI * 1.15 + 0.35) * 2.4 - t * 1.6;
  const across = (hair / (HAIRS - 1)) * 2 - 1;
  return MIDDLE + Math.sin(t * Math.PI * 1.9 + 0.5) * 2 + across * press + drift(x / 34, hair) * 0.16;
}

function hairPath(hair: number, from: number, to: number) {
  const steps = Math.max(1, Math.ceil((to - from) / 9));
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const x = from + ((to - from) * i) / steps;
    return `${x.toFixed(2)} ${track(hair, x).toFixed(2)}`;
  });
  return `M${points.join(" L")}`;
}

/** 每根笔毛从哪里落、到哪里干，中间哪几段没沾上纸。 */
const BRISTLES = Array.from({ length: HAIRS }, (_, hair) => {
  const across = Math.abs((hair / (HAIRS - 1)) * 2 - 1);
  const clump = drift(hair / 3.2, 5);
  const start = 1.5 + across ** 5 * 5 + (drift(hair / 4, 2) + 1) * 1.5 + noise(hair + 9) * 1.4;
  const end = STROKE.width - 1 - across ** 4 * 8 - (1 - clump) * 4.5 - noise(hair + 60) * 6;
  const gaps: Run[] = [];
  // 越往后颜料越少，成簇的笔毛先断开。
  for (let x = DRY_FROM + noise(hair + 20) * 40; x < end; ) {
    const dry = (x - DRY_FROM) / (STROKE.width - DRY_FROM);
    const thirst = dry * 1.15 + drift(hair / 2.1, 8) * 0.5 + drift(x / 26, hair % 7) * 0.22 - 0.34;
    const run = 7 + noise(hair * 3 + x) * 17;
    if (thirst > noise(hair * 5 + x * 0.7)) gaps.push([x, x + run * (0.5 + dry * 0.9)]);
    x += run * (1.2 + noise(hair + x));
  }
  return { start, end, gaps };
});

/** 一根笔毛在 `from` 到 `to` 之间真正留下颜料的几段。 */
function painted(hair: number, from: number, to: number): Run[] {
  const { start, end, gaps } = BRISTLES[hair];
  const runs: Run[] = [];
  let x = Math.max(from, start);
  const stop = Math.min(to, end);
  for (const [a, b] of gaps) {
    if (b <= x || a >= stop) continue;
    if (a > x) runs.push([x, a]);
    x = b;
  }
  if (stop - x > 0.5) runs.push([x, stop]);
  return runs;
}

/** 相对亮度，0 到 1。 */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 贴近日间或夜间的纸色：排在末尾的枯笔里会看不见。 */
const nearPaper = ({ hex }: PaletteColor) => {
  const light = luminance(hex);
  return light > 0.72 || light < 0.06;
};

/** 按占比从大到小；第三种起，贴近纸色的往前挪，不落在枯笔收尾处。 */
export function arrange(colors: PaletteColor[]): PaletteColor[] {
  const rest = colors.slice(2);
  return [...colors.slice(0, 2), ...rest.filter(nearPaper), ...rest.filter((color) => !nearPaper(color))];
}

export type Dab = PaletteColor & {
  /** 能点的一段，从哪里到哪里（0 到 `STROKE.width`）。 */
  from: number;
  to: number;
  /** 颜料、暗纹、亮纹，和积在两侧边上的颜料。 */
  paint: string;
  dark: string;
  lit: string;
  pool: string;
};

/** 几种颜色各自的一段笔触，次序同 `colors`。 */
export function strokeOf(colors: PaletteColor[]): Dab[] {
  const lengths = colors.map(({ share }) => Math.max(share, LEAST_SWEEP));
  const whole = lengths.reduce((sum, length) => sum + length, 0);
  const last = colors.length - 1;
  let x = 0;
  const seams = lengths.map((length) => {
    x += (length / whole) * SWEEP;
    return x;
  });
  // 颜色交界处，笔毛有的走得远、有的停得早。
  const seam = (i: number, hair: number) => {
    if (i < 0) return 0;
    if (i === last) return STROKE.width;
    return seams[i] + drift(hair / 5, i + 11) * 4.5 + (noise(hair * 3 + i * 71) - 0.5) * 7;
  };
  return colors.map((color, i) => {
    const draw = (keep: (hair: number) => boolean, inset = 0) =>
      BRISTLES.flatMap((_, hair) =>
        keep(hair)
          ? painted(hair, seam(i - 1, hair), seam(i, hair))
              .filter(([a, b]) => b - a > inset * 2)
              .map(([a, b]) => hairPath(hair, a + inset, b - inset))
          : [],
      ).join("");
    return {
      ...color,
      from: i > 0 ? seams[i - 1] : 0,
      to: i < last ? seams[i] : STROKE.width,
      paint: draw(() => true),
      dark: draw((hair) => noise(hair + 33) > 0.74, 1.5),
      lit: draw((hair) => noise(hair + 133) > 0.8, 2),
      pool: draw((hair) => hair === 0 || hair === HAIRS - 1),
    };
  });
}
