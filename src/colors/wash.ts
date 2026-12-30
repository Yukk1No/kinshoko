// 颜料。色谱、墨阶、常用色、托盘和取色卡里的每一块颜色都从这里画出来：同一种纸纹，同一种积在边上的颜料。
// 看见什么颜色，点下去就是什么颜色：`washColor` 既画色谱，也回答指针底下是什么；纹理只在它上下轻轻起伏。
import { clamp, hexOf, lch, linearRgb, maxC } from "./oklab";
import { bump, canvasOf, edgeOf, fbm, mix, noise, type Pixels, pixels, remember, smooth, tooth } from "./pixels";

const RAD = Math.PI / 180;

type Lab = [number, number, number];
export const labOf = (hex: string): Lab => {
  const { L, C, h } = lch(hex);
  return [L, C * Math.cos(h * RAD), C * Math.sin(h * RAD)];
};

const GAMMA = Uint8ClampedArray.from({ length: 4097 }, (_, i) => {
  const v = i / 4096;
  return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
});
const byte = (v: number) => GAMMA[Math.round(clamp(v, 0, 1) * 4096)];

function put(out: Uint8ClampedArray, at: number, L: number, a: number, b: number, alpha: number) {
  const [red, green, blue] = linearRgb(L, a, b);
  out[at] = byte(red);
  out[at + 1] = byte(green);
  out[at + 2] = byte(blue);
  out[at + 3] = Math.round(clamp(alpha, 0, 1) * 255);
}

// ---------------------------------------------------------------- 色谱上每一处是什么颜色

export type Lane = "vivid" | "muted";

/** 从紫红处断开，常用的几种都离两头远。核心的 90 格色相也从这里数起。 */
const H0 = 335;
/** 两笔各从多浅到多深。更深的颜色落在最下面，三档的范围照样够得着；不画到发黑，纸上才透气。 */
const SPAN: Record<Lane, readonly [number, number]> = { vivid: [0.92, 0.38], muted: [0.9, 0.42] };

export const xOf = (h: number) => ((h - H0 + 360) % 360) / 360;
export const hAt = (x: number) => (H0 + x * 360) % 360;
export const yOf = (L: number, lane: Lane) => clamp((SPAN[lane][0] - L) / (SPAN[lane][0] - SPAN[lane][1]), 0, 1);
const lightAt = (y: number, lane: Lane) => mix(SPAN[lane][0], SPAN[lane][1], clamp(y, 0, 1));

const MUTE = 0.046;
/** 鲜艳那一笔也只用颜料调得出的鲜艳：再高就是屏幕才有的荧光色。找图只看色相和深浅，收下来不影响找到什么。 */
const VIVID = 0.116;
/** 再淡就会被当成灰调。 */
const LEAST = 0.074;
/** 越浅的地方水越多，鲜艳也跟着收。青绿一带同样的鲜艳看着最像荧光，再收一点。 */
const vividC = (L: number, h: number) =>
  Math.min(
    Math.max(LEAST + 0.002, mix(VIVID, 0.082, smooth(0.66, 0.9, L)) * (1 - 0.13 * bump(h - 178, 46))),
    maxC(L, h) * 0.92,
  );

/** 每种色相各有一段调得出鲜艳颜色的深浅；到头了就停在那里，免得点在鲜艳里却得到灰调。第一次用时才算。 */
let ends: (readonly [number, number])[] | null = null;
function endsAt(h: number): [number, number] {
  ends ??= Array.from({ length: 361 }, (_, hue) => {
    const ok = (L: number) => vividC(L, hue) >= LEAST;
    let lo = 0.62;
    let hi = 0.62;
    while (lo > SPAN.vivid[1] && ok(lo - 0.005)) lo -= 0.005;
    while (hi < SPAN.vivid[0] && ok(hi + 0.005)) hi += 0.005;
    return [lo, hi] as const;
  });
  const i = Math.floor(h);
  const f = h % 1;
  return [mix(ends[i][0], ends[i + 1][0], f), mix(ends[i][1], ends[i + 1][1], f)];
}

/** 色谱上的一点：[明度, 鲜艳, 色相]。x、y 都从 0 到 1。 */
function washColor(lane: Lane, x: number, y: number): [number, number, number] {
  const h = hAt(clamp(x, 0, 0.9999));
  if (lane === "muted") return [lightAt(y, lane), MUTE, h];
  const [lo, hi] = endsAt(h);
  const L = clamp(lightAt(y, lane), lo, hi);
  return [L, vividC(L, h), h];
}
export const washHex = (lane: Lane, x: number, y: number) => hexOf(...washColor(lane, x, y));
/** 按明度和色相反查，方向键挪动时用。 */
export const washAt = (lane: Lane, L: number, h: number) => washHex(lane, xOf(h), yOf(L, lane));

/** 墨分十色：0 是墨黑，9 是纸白。 */
export const GREYS: readonly string[] = Array.from({ length: 10 }, (_, s) =>
  s === 0 ? "#17161d" : s === 9 ? "#faf8f3" : hexOf((s * 10 + 5 + 16) / 116, 0.004, 90),
);

// ---------------------------------------------------------------- 一幅画两张：颜料足的一张，加水冲淡的一张

/** 笔触的毛边伸到量出来的格子外面一点。 */
export const BLEED = 4;
export type Sheet = { full: Pixels; thin: Pixels };
/** [上边, 高]，量出来的。 */
export type Strip = readonly [top: number, height: number];
/** 每种颜色有多少图，`key` 变了才重画。 */
export type Counts = { hue: readonly number[]; grey: readonly number[]; most: number; key: string };
type Ground = { night: boolean; paper: string; scale: number };

/** 冲淡：明度往纸靠，色相留着，和详情色卡退淡其余颜色是同一个办法。 */
const thinner = (night: boolean) => ({ L: night ? 0.58 : 0.6, C: night ? 0.44 : 0.36 });

type Draw = (x: number, y: number, at: number, full: Uint8ClampedArray, thin: Uint8ClampedArray) => void;
function sheet(w: number, h: number, scale: number, draw: Draw): Sheet {
  const W = Math.round((w + BLEED * 2) * scale);
  const H = Math.round((h + BLEED * 2) * scale);
  const full = pixels(W, H);
  const thin = pixels(W, H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++)
      draw((i + 0.5) / scale - BLEED, (j + 0.5) / scale - BLEED, (j * W + i) * 4, full.data, thin.data);
  return { full, thin };
}

const sheets = remember<Sheet>(24);

/** 山形：库里这种颜色的图越多，山越高。先抹平，再当成一道淡彩远山来画：脊线积着颜料，往下化进雾里。 */
function ridgeOf(list: readonly number[], most: number, round: boolean) {
  const n = list.length;
  const pickFrom = (from: readonly number[], i: number) => from[round ? (i + n) % n : clamp(i, 0, n - 1)] ?? 0;
  const soft = list.map((_, i) => (pickFrom(list, i - 1) + pickFrom(list, i) * 2 + pickFrom(list, i + 1)) / 4);
  return (x: number) => {
    const p = clamp(x, 0, 1) * n - 0.5;
    const i = Math.floor(p);
    const f = p - i;
    const [a, b, c, d] = [i - 1, i, i + 1, i + 2].map((at) => pickFrom(soft, at));
    return Math.max(0, b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))) / most;
  };
}

/** 整块色谱：上面是山，中间鲜艳一笔，下面灰调一笔。 */
export function spectrum(
  w: number,
  h: number,
  lanes: { ridge: Strip; vivid: Strip; muted: Strip },
  counts: Counts,
  { night, paper, scale }: Ground,
): Sheet {
  const key = ["hue", w, h, lanes.ridge, lanes.vivid, lanes.muted, counts.key, night, paper, scale].join("/");
  return sheets(key, () => {
    const P = labOf(paper);
    const t = thinner(night);
    const high = ridgeOf(counts.hue, counts.most, true);
    const [ry, rh] = lanes.ridge;
    // 每一列的色相、山高只算一次
    const cols = new Map<number, { u: number; cos: number; sin: number; low: number; top: number | null }>();
    const column = (x: number) => {
      const at = Math.round(x * 4);
      let c = cols.get(at);
      if (!c) {
        const u = clamp(x / w, 0, 0.9999);
        const hue = hAt(u) * RAD;
        const v = high(u);
        c = {
          u,
          cos: Math.cos(hue),
          sin: Math.sin(hue),
          low: smooth(0.012, 0.07, v),
          top: v < 0.012 ? null : ry + rh - (2.5 + v * (rh - 4)) + noise(x * 0.16, 77) * 0.7,
        };
        cols.set(at, c);
      }
      return c;
    };
    const table = new Map<number, [number, number, number]>();
    const colorAt = (lane: Lane, u: number, y: number) => {
      const across = Math.round(u * 720);
      const down = Math.round(clamp(y, 0, 1) * 200);
      const at = (lane === "vivid" ? 0 : 4e6) + across * 256 + down;
      let v = table.get(at);
      if (!v) {
        v = washColor(lane, across / 720, down / 200);
        table.set(at, v);
      }
      return v;
    };
    const strokes = [
      { name: "vivid", k: 0, at: lanes.vivid },
      { name: "muted", k: 1, at: lanes.muted },
    ] as const;
    return sheet(w, h, scale, (x, y, i, full, thin) => {
      const c = column(x);
      if (y < ry + rh + 0.5) {
        if (c.top === null || x < 0 || x > w) return;
        const d = y - c.top;
        if (d < -1) return;
        const cover = clamp(d * 1.6 + 0.6, 0, 1);
        const down = clamp(d / Math.max(6, ry + rh - c.top), 0, 1);
        // 脊线最浓，山脚化开
        const ink = cover * (bump(d - 0.7, 1.1) * 0.34 + mix(0.64, 0.02, down ** 0.9) + tooth(x, y) * 0.12);
        const alpha = ink * Math.min(1, x / 6, (w - x) / 6) * c.low;
        const L = night ? 0.72 : 0.72 - bump(d - 0.7, 1.2) * 0.06;
        const C = night ? 0.088 : 0.1;
        put(full, i, L, C * c.cos, C * c.sin, alpha);
        put(thin, i, mix(L, P[0], 0.25), C * 0.6 * c.cos, C * 0.6 * c.sin, alpha * (night ? 0.42 : 0.46));
        return;
      }
      for (const {
        name,
        k,
        at: [ly, lh],
      } of strokes) {
        if (y < ly - BLEED || y > ly + lh + BLEED) continue;
        const d = edgeOf(x, y - ly, w, lh, 11 + k * 37);
        const cover = clamp(d * scale * 0.8 + 0.5, 0, 1);
        if (cover <= 0) continue;
        const [L, C] = colorAt(name, c.u, (y - ly) / lh);
        // 笔走过的浓淡：横着的长笔毛、水团、纸窝里的颗粒，再加积在边上的一圈
        const hair = noise(x * 0.012 + k * 9, y * 0.62 + 5) * 0.55 + noise(x * 0.03, y * 1.4 + 31) * 0.3;
        const cloud = fbm(x * 0.018 + 60 + k * 20, y * 0.05 + 4);
        const pool = bump(d - 0.9, 0.9) * 0.9 + bump(d - 1.8, 2.4) * 0.3;
        const D = (hair * 0.5 + cloud * 0.95 + tooth(x, y) * 0.62) * 0.036 + pool * 0.055;
        const l = L - (night && L < 0.42 ? -D * 0.8 : D);
        const rich = 1 + clamp(D, -0.04, 0.06) * 1.6;
        put(full, i, l, C * rich * c.cos, C * rich * c.sin, cover);
        const tl = mix(l, P[0], t.L) - pool * (night ? -0.02 : 0.03);
        put(thin, i, tl, C * t.C * c.cos + P[1] * 0.4, C * t.C * c.sin + P[2] * 0.4, cover);
      }
    });
  });
}

/** 墨分十色：从纸白到墨黑，一笔里十段，后一段压着前一段。 */
export function inks(
  w: number,
  h: number,
  lanes: { ridge: Strip; steps: Strip },
  counts: Counts,
  { night, paper, scale }: Ground,
): Sheet {
  const key = ["grey", w, h, lanes.ridge, lanes.steps, counts.key, night, paper, scale].join("/");
  return sheets(key, () => {
    const P = labOf(paper);
    const t = thinner(night);
    const tones = GREYS.map(labOf).reverse();
    const [ry, rh] = lanes.ridge;
    const [ly, lh] = lanes.steps;
    const cell = w / 10;
    const high = ridgeOf([...counts.grey].reverse(), counts.most, false);
    return sheet(w, h, scale, (x, y, i, full, thin) => {
      if (y < ry + rh + 0.5) {
        const v = high(x / w);
        if (v < 0.012 || x < 0 || x > w) return;
        const top = ry + rh - (2.5 + v * (rh - 4)) + noise(x * 0.16, 90) * 0.7;
        const d = y - top;
        if (d < -1) return;
        const down = clamp(d / Math.max(6, ry + rh - top), 0, 1);
        const ink =
          clamp(d * 1.6 + 0.6, 0, 1) *
          (bump(d - 0.7, 1.1) * 0.34 + mix(0.5, 0.02, down ** 0.9) + tooth(x, y) * 0.12) *
          Math.min(1, x / 4, (w - x) / 4) *
          smooth(0.012, 0.07, v);
        const L = night ? 0.74 : 0.52;
        put(full, i, L, 0.006, -0.016, ink);
        put(thin, i, L, 0.006, -0.016, ink * 0.42);
        return;
      }
      const d = edgeOf(x, y - ly, w, lh, 91, 6);
      const cover = clamp(d * scale * 0.8 + 0.5, 0, 1);
      if (cover <= 0) return;
      // 每段的接缝略微弯，压着的那一线深一层
      const bend = noise(y * 0.05, 5.5) * 0.9 + noise(y * 0.3, 44) * 0.35;
      const p = clamp((x + bend) / cell, 0, 9.999);
      const s = Math.floor(p);
      const f = (p - s) * cell;
      const [L, a, b] = tones[s];
      const near = 1 - smooth(0.02, 0.24, Math.abs(L - P[0]));
      const lap = s ? bump(f - 0.5, 0.8) : 0;
      const pool = bump(d - 0.9, 0.9) + bump(d - 1.8, 2.2) * 0.35;
      // 夜里的墨压在深纸上，堆厚的地方反光
      const up = night && L < 0.5 ? -1 : 1;
      const D =
        ((noise(x * 0.5 + s * 7, y * 0.02) * 0.5 + tooth(x, y) * 0.6) * 0.03 * (1 + near * 0.6) +
          lap * (0.035 + near * 0.03) +
          pool * (0.05 + near * 0.1)) *
        up;
      const l = L - D + (L < 0.25 ? 0.03 : 0);
      put(full, i, l, a + near * pool * 0.004, b - near * pool * 0.012, cover);
      const tl = mix(l, P[0], t.L - 0.02) - near * pool * 0.03 * up;
      put(thin, i, tl, mix(a, P[1], 0.6), mix(b, P[2], 0.6), cover);
    });
  });
}

/** 一段要亮着的山。 */
export type Ridge = { x: number; y: number; w: number; h: number };

/**
 * 把一张色谱合出来：整张先铺冲淡的，选中的地方换回足料的颜色。选中的一块画成什么样，在 mark.ts 里。
 * wet 从 0 到 1，是选中以外还剩几分颜料；没有选颜色时整张都是足料的。
 */
export function compose(
  canvas: HTMLCanvasElement,
  { full: fullPixels, thin }: Sheet,
  ridges: readonly Ridge[],
  wet: number,
  scale: number,
  mark: (c: CanvasRenderingContext2D) => void,
) {
  const full = canvasOf(fullPixels);
  if (canvas.width !== full.width || canvas.height !== full.height) {
    canvas.width = full.width;
    canvas.height = full.height;
  }
  const c = canvas.getContext("2d")!;
  c.globalAlpha = 1;
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.drawImage(wet >= 1 ? full : canvasOf(thin), 0, 0);
  if (wet > 0 && wet < 1) {
    c.globalAlpha = wet;
    c.drawImage(full, 0, 0);
    c.globalAlpha = 1;
  }
  // 山的一段两头化开，不是一刀切下来的
  const FADE = 7;
  for (const { x, y, w, h } of ridges) {
    for (let i = 0; i < w * scale; i++) {
      const at = i / scale;
      const left = x > 0 ? at : FADE;
      const right = x + w < canvas.width / scale - BLEED * 2 ? w - at : FADE;
      c.globalAlpha = smooth(0, FADE, Math.min(left, right));
      const sx = Math.round((x + BLEED) * scale) + i;
      if (sx < 0 || sx >= full.width || c.globalAlpha <= 0) continue;
      const top = (y + BLEED) * scale;
      c.drawImage(full, sx, top, 1, h * scale, sx, top, 1, h * scale);
    }
    c.globalAlpha = 1;
  }
  mark(c);
}

const dabs = remember<Pixels>(160);

/** 一小块色样：短短一笔。贴近纸色的靠积在边上的颜料认出来，不描边。 */
export function dab(
  hex: string,
  w: number,
  h: number,
  { night, paper, scale }: Ground,
  { rough = 1, r = h * 0.3 }: { rough?: number; r?: number } = {},
): Pixels {
  return dabs([hex, w, h, rough, r, night, paper, scale].join("/"), () => {
    const seed = [...hex].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) % 97, 7) + 1;
    const [L, a, b] = labOf(hex);
    const P = labOf(paper);
    const near = 1 - smooth(0.06, 0.26, Math.hypot(L - P[0], (a - P[1]) * 1.6, (b - P[2]) * 1.6));
    const C = Math.hypot(a, b);
    const up = L < 0.4 && night ? -1 : 1;
    const small = clamp(h / 22, 0.55, 1);
    return sheet(w, h, scale, (x, y, i, full) => {
      // 笔锋略斜
      const lean = (y / h - 0.5) * -h * 0.1;
      const d = edgeOf(x + lean, y, w, h, seed * 13.7, r, rough * small * 0.62) - 0.6;
      const cover = clamp(d * scale * 0.8 + 0.5, 0, 1);
      if (cover <= 0) return;
      const hair = noise(x * 0.02 + seed, y * 0.7) * 0.5;
      const cloud = fbm(x * 0.05 + seed * 3, y * 0.09);
      const pool = bump(d - 0.8, 0.8) + bump(d - 1.8, 2) * 0.35;
      const D = (hair + cloud + tooth(x, y) * 0.7) * 0.03 + pool * (0.042 + near * 0.11);
      const l = L - D * up + (L < 0.25 ? 0.025 : 0);
      const rich = 1 + clamp(D, -0.04, 0.08) * (C > 0.02 ? 1.8 : 0);
      const cool = near * pool * (L > 0.8 ? 1 : 0);
      put(full, i, l, a * rich + cool * 0.006, b * rich - cool * 0.014, cover);
    }).full;
  });
}

/** 画布跟随屏幕倍率，至少两倍：一倍屏上毛边和纸纹也细。 */
export const washScale = (dpr: number) => Math.max(2, dpr);
