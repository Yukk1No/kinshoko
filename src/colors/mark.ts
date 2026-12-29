// 选中范围的记号“润色一道墨”：选中的颜料回到足色，洇开在冲淡的底上，中间一点白粉；正在微调的那一种底下一笔墨横，
// 两头的顿点就是把手。每一块颜料的内部都原样取自足料的色谱，记号只动边上几像素，所以看到的颜色仍然是找的颜色。
import { brightness, clamp, toHex } from "./oklab";
import { bump, canvasOf, fbm, mix, noise, type Pixels, pixels, remember, smooth } from "./pixels";
import { BLEED, type Sheet, type Strip } from "./wash";

type Ink = readonly [number, number, number];

/** 记号可以伸到格子外面多少。 */
export const PAD = 16;
export const INK: { readonly day: Ink; readonly night: Ink } = { day: [43, 39, 71], night: [244, 236, 220] };
const POWDER: Ink = [255, 253, 248];

/** 一处选中的范围。色相跨过两头时，另一头再给一处。 */
export type Mark = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** `on` 正在微调，`set` 也在找，`ghost` 指针底下还没加的，`detent` 拖边界时另外两档。 */
  kind: "on" | "set" | "ghost" | "detent";
  seed: number;
  hex: string;
  role: "hue" | "grey";
  /** 整条尺多宽。 */
  host: number;
  /** 这条尺上各笔的 [上边, 高]。 */
  lanes: readonly Strip[];
  /** 指针在它上面。 */
  near?: boolean;
  /** 指着哪一头的把手。 */
  hot?: -1 | 0 | 1;
  flushTop: boolean;
  flushBottom: boolean;
  /** 选到的那一点。 */
  dot: readonly [number, number] | null;
};

type Patch = { image: Pixels; x: number; y: number };
const patches = remember<Patch>(90);

/** 逐像素画一小块。at(x, y) 给出 [r, g, b, 不透明度]，坐标是格子里的像素。 */
function patch(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  scale: number,
  at: (x: number, y: number, i: number, j: number) => readonly number[] | null,
): Patch {
  const a = Math.floor(x0 * scale);
  const b = Math.floor(y0 * scale);
  const image = pixels(Math.max(1, Math.ceil(x1 * scale) - a), Math.max(1, Math.ceil(y1 * scale) - b));
  for (let j = 0; j < image.height; j++)
    for (let i = 0; i < image.width; i++) {
      const v = at((a + i + 0.5) / scale, (b + j + 0.5) / scale, a + i, b + j);
      if (v && v[3] > 0)
        image.data.set([v[0], v[1], v[2], Math.round(clamp(v[3], 0, 1) * 255)], (j * image.width + i) * 4);
    }
  return { image, x: a / scale, y: b / scale };
}

const stamp = (c: CanvasRenderingContext2D, p: Patch, pad: number, scale: number, alpha = 1) => {
  c.globalAlpha = alpha;
  c.drawImage(canvasOf(p.image), Math.round((p.x + pad) * scale), Math.round((p.y + pad) * scale));
  c.globalAlpha = 1;
};

// ---------------------------------------------------------------- 颜料的一块

/**
 * 离边多远（里面是正的），以及这里算侧边还是上下边（1 是侧边）。
 * 上下贴着一笔的边时不另外收口，直接用那一笔自己的毛边；墨阶的一格也是。
 */
function shape(o: Mark) {
  const s = o.seed * 7.3;
  const grey = o.role === "grey";
  const R = grey ? 0.01 : Math.min(8, o.w / 2.4, o.h / 2.4);
  const A = grey ? 0.35 : 1;
  const top = o.flushTop ? o.y - 9 : o.y;
  const bottom = o.flushBottom ? o.y + o.h + 9 : o.y + o.h;
  return (x: number, y: number): [number, number] => {
    // 笔锋略斜，和试色的十三笔一样；歪出去的和收进来的一样多，宽窄不变
    const lean = ((y - o.y) / o.h - 0.5) * -2.6 * A;
    const l = o.x + lean + (noise(y * 0.055 + s, 1.7) * 1.7 + noise(y * 0.2 + s, 6.1) * 0.45) * A;
    const r = o.x + o.w + lean - (noise(y * 0.06 + s, 11.3) * 1.7 + noise(y * 0.19 + s, 16.9) * 0.45) * A;
    const t = top + (noise(x * 0.03 + s, 23.9) * 1.7 + noise(x * 0.11 + s, 31.1) * 0.6) * A;
    const b = bottom - (noise(x * 0.027 + s, 41.7) * 1.9 + noise(x * 0.1 + s, 47.3) * 0.6) * A;
    const dx = Math.max(l + R - x, x - (r - R), 0);
    const dy = Math.max(t + R - y, y - (b - R), 0);
    const side = Math.min(x - l, r - x);
    const flat = Math.min(y - t, b - y);
    const d = dx && dy ? R - Math.hypot(dx, dy) : Math.min(side, flat);
    return [d, dx && dy ? dx / (dx + dy) : side < flat ? 1 : 0];
  };
}

/** 颜料厚一层：同一种颜色自己叠自己，越叠越深也越饱和。夜里反过来，堆厚的地方反光。 */
const thick = (v: number, D: number, night: boolean) => 255 * (v / 255) ** (night ? 1 / (1 + D) : 1 + D);

const SOFT = [0.7, 0.9] as const;
const RIM = { day: [0.55, 0.45], night: [0.42, 0.3] } as const;
const HALO = 0.16;

/** 选中的一块颜料：足色取自 `full`，边上自然积一圈，水把一点颜料带到外面。 */
export function soak(o: Mark, full: Pixels, night: boolean, scale: number): Patch {
  const box = [o.x, o.y, o.w, o.h].map((v) => v.toFixed(1));
  return patches(["soak", night, full.id, ...box, o.seed, scale].join("/"), () => {
    const off = Math.round(BLEED * scale); // 缩放不是整数倍时也要落在整个像素上
    const at = shape(o);
    const m = 9;
    const rim = night ? RIM.night : RIM.day;
    // 只画在自己那一笔里，不沾到隔壁
    const lanes = o.lanes.filter(([y, h]) => o.y < y + h - 1 && o.y + o.h > y + 1);
    return patch(
      Math.max(-BLEED, o.x - m),
      Math.max(-BLEED, o.y - m),
      Math.min(full.width / scale - BLEED, o.x + o.w + m),
      Math.min(full.height / scale - BLEED, o.y + o.h + m),
      scale,
      (x, y, i, j) => {
        const X = i + off;
        const Y = j + off;
        if (X < 0 || Y < 0 || X >= full.width || Y >= full.height) return null;
        if (!lanes.some(([ly, lh]) => y > ly - 3 && y < ly + lh + 3)) return null;
        const n = (Y * full.width + X) * 4;
        if (!full.data[n + 3]) return null;
        const [d, side] = at(x, y);
        if (d < -m) return null;
        const s = mix(SOFT[1], SOFT[0], side);
        let a = smooth(-s, s, d + (s > 1.2 ? fbm(x * 0.045 + o.seed, y * 0.05) * s * 1.1 : 0));
        // 水把一点颜料带到外面，越远越淡
        if (d < 0)
          a = Math.max(a, HALO * smooth(-m, 0, d + noise(x * 0.05, y * 0.08 + o.seed) * 3) * (1 - side * 0.55));
        if (a <= 0) return null;
        const wraps = side && (x < 5 || x > o.host - 5) && (o.x < 3 || o.x + o.w > o.host - 3);
        const D =
          (wraps ? 0.25 : 1) * (bump(d - 1.3, 1.1) * 0.85 + bump(d - 2.6, 2.4) * 0.35) * mix(rim[1], rim[0], side);
        let c = [0, 1, 2].map((t) => thick(full.data[n + t], D, night));
        // 接近纸色的颜料，边上的水痕要自己带一点墨，不然认不出这里有一块
        const light = (full.data[n] * 0.3 + full.data[n + 1] * 0.59 + full.data[n + 2] * 0.11) / 255;
        const near = night ? 1 - smooth(0.1, 0.32, light) : smooth(0.8, 0.95, light);
        if (near > 0) {
          const to = night ? INK.night : [96, 92, 122];
          const v = near * clamp(D * (night ? 0.5 : 0.8), 0, 0.4);
          c = c.map((now, t) => mix(now, to[t], v));
        }
        return [...c, a * (full.data[n + 3] / 255)];
      },
    );
  });
}

// ---------------------------------------------------------------- 墨

/**
 * 横着的一笔，像写“一”：起笔顿一下，中间提起来，收笔再顿一下。
 * open 是没有收住的那一头（色相绕过去接着画），笔锋越走越干。
 */
export function dash(
  x0: number,
  x1: number,
  y: number,
  seed: number,
  {
    night,
    hot = 0,
    open,
    host,
    scale,
  }: {
    night: boolean;
    hot?: -1 | 0 | 1;
    open: readonly [boolean, boolean];
    host: number;
    scale: number;
  },
): Patch {
  const key = ["dash", x0.toFixed(1), x1.toFixed(1), y.toFixed(1), seed, night, hot, open, host, scale].join("/");
  return patches(key, () => {
    const len = x1 - x0;
    const head = Math.min(1, len / (open[0] || open[1] ? 18 : 30));
    const a = open[0] ? 0 : x0;
    const b = open[1] ? host : x1;
    const ink = night ? INK.night : INK.day;
    const hl = hot === -1 ? 1 : 0;
    const hr = hot === 1 ? 1 : 0;
    const lo = (x: number) => x - a;
    const hi = (x: number) => b - x;
    // 身子中段提起来最细，往两头慢慢压下去；起笔斜切着入纸，收笔往右下一顿
    const start = (x: number) =>
      open[0] ? 0 : 0.5 * Math.exp(-lo(x) / 15) + (0.62 + hl * 0.8) * Math.exp(-(((lo(x) - 1.8) / 3.6) ** 2));
    const finish = (x: number) =>
      open[1] ? 0 : 0.6 * Math.exp(-hi(x) / 13) + (0.8 + hr * 0.8) * Math.exp(-(((hi(x) - 2.6) / 3.4) ** 2));
    const half = (x: number) => 1 + noise(x * 0.05 + seed, 3.3) * 0.18 + head * start(x) + head * finish(x);
    const bow = Math.min(1, len / 110) * 0.8;
    const mid = (x: number) =>
      y +
      0.35 -
      Math.sin(clamp(lo(x) / (b - a || 1), 0, 1) ** 1.25 * Math.PI) * bow +
      noise(x * 0.03 + seed, 8.8) * 0.3 +
      head * ((open[0] ? 0 : -0.5 * Math.exp(-lo(x) / 3)) + (open[1] ? 0 : 0.45 * Math.exp(-hi(x) / 4)));
    return patch(open[0] ? 0 : a - 5, y - 7, open[1] ? host : b + 5, y + 7, scale, (px, py) => {
      const c = clamp(px, a, b);
      const dy = py - mid(c);
      // 两头斜着切，不是圆头
      const cut = Math.min(
        open[0] ? 9 : px - x0 + 0.1 + dy * 0.55 * head,
        open[1] ? 9 : x1 + 0.1 - px - dy * 0.5 * head,
      );
      const d = Math.min(half(c) + noise(px * 0.5, py * 0.5 + seed) * 0.14 - Math.abs(dy), cut);
      let v = clamp(d * scale * 0.8 + 0.5, 0, 1);
      if (v <= 0) return null;
      // 露出来的一截很短时，干笔也跟着短，免得只剩几根毛
      const run = Math.min(24, len * 0.55);
      const dry = Math.max(open[0] ? 1 - smooth(0, run, px) : 0, open[1] ? 1 - smooth(0, run, host - px) : 0);
      if (dry) {
        const bristle = smooth(-0.1, 0.35, noise(px * 0.11 + seed, py * 1.5) + 0.34 - dry * 0.45);
        v *= mix(1, bristle, Math.min(1, dry * 1.5));
      }
      return [...ink, v * (0.93 + noise(px * 0.3, py * 0.9) * 0.07)];
    });
  });
}

/** 手点的一串点，竖着或横着。 */
function dots(
  c: CanvasRenderingContext2D,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  ink: Ink,
  scale: number,
  { alpha, r, gap }: { alpha: number; r: number; gap: number },
) {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / gap));
  c.save();
  c.globalAlpha = alpha;
  c.fillStyle = toHex(ink);
  c.beginPath();
  for (let i = 0; i <= n; i++) {
    const x = (mix(x0, x1, i / n) + noise(i * 1.7, x0 * 0.1) * 0.5 + PAD) * scale;
    const y = (mix(y0, y1, i / n) + noise(i * 1.3, y0 * 0.1 + 9) * 0.5 + PAD) * scale;
    const q = (r + noise(i * 2.1, 5) * 0.16) * scale;
    c.moveTo(x + q, y);
    c.ellipse(x, y, q, q * 1.12, 0.4, 0, Math.PI * 2);
  }
  c.fill();
  c.restore();
}

/** 选到的那一点：蘸了白粉点上去的一小点，周围的颜料被水推开一圈。 */
const speck = (x: number, y: number, r: number, ink: Ink, seed: number, ring: number, scale: number) =>
  patches(["speck", x.toFixed(1), y.toFixed(1), r, ink, seed, ring, scale].join("/"), () =>
    patch(x - r - 4, y - r - 4, x + r + 4, y + r + 4, scale, (px, py) => {
      const turn = Math.atan2(py - y, px - x);
      const d = r + noise(Math.cos(turn) * 0.42 + seed, Math.sin(turn) * 0.42) * r * 0.3 - Math.hypot(px - x, py - y);
      const v = clamp(d * scale * 0.8 + 0.5, 0, 1);
      const out = ring * bump(d + 0.8, 1.3);
      const a = v + (1 - v) * out;
      if (a <= 0.01) return null;
      const water = [30, 26, 52];
      return [...[0, 1, 2].map((t) => (ink[t] * v + (1 - v) * out * water[t]) / a), a];
    }),
  );

// ---------------------------------------------------------------- below 画在色谱上，above 画在色谱上面的一层

export type Marks = { list: readonly Mark[]; detents: readonly Mark[] };
export type Drawn = Marks & {
  sheet: Sheet;
  night: boolean;
  scale: number;
  /** 墨横从左到右写到哪里，0～1。 */
  grow: number;
};

/** 墨横写在哪里：贴着选中那一块的下沿。 */
export const lineY = (o: Mark) => o.y + o.h + (o.flushBottom ? 3.4 : 2.7);
/** 哪一头没有收住：色相绕过去，另一头接着画。 */
export const openEnds = (o: Mark): [boolean, boolean] => [
  o.role === "hue" && o.x < -0.5,
  o.role === "hue" && o.x + o.w > o.host + 0.5,
];
const seen = (o: Mark): [number, number] => [Math.max(0, o.x), Math.min(o.host, o.x + o.w)];

/** 另外两档的虚点落在足色的颜料上时，夜里也用深墨，不然亮上加亮看不见。 */
const detentInk = (e: Drawn, o: Mark, x: number) => {
  if (!e.night) return INK.day;
  const covered = e.list.some(
    (v) => v.kind === "on" && x > v.x && x < v.x + v.w && o.y >= v.y - 1 && o.y + o.h <= v.y + v.h + 1,
  );
  return covered && brightness(o.hex) > 0.3 ? INK.day : INK.night;
};

/** 墨横底下先用清水提掉一点颜料，压在别的颜色上也看得清。 */
const lift = (o: Mark, thin: Pixels, scale: number) => {
  const y = lineY(o);
  const [x0, x1] = seen(o);
  return patches(["lift", thin.id, x0, x1, y, scale].join("/"), () => {
    const off = Math.round(BLEED * scale);
    return patch(x0 - 4, y - 5, x1 + 4, y + 5, scale, (x, py, i, j) => {
      const X = i + off;
      const Y = j + off;
      if (X < 0 || Y < 0 || X >= thin.width || Y >= thin.height) return null;
      const n = (Y * thin.width + X) * 4;
      const d = 2.9 - Math.hypot(x - clamp(x, x0 + 1, x1 - 1), py - y);
      return [thin.data[n], thin.data[n + 1], thin.data[n + 2], smooth(-0.9, 0.9, d) * (thin.data[n + 3] / 255)];
    });
  });
};

export function below(c: CanvasRenderingContext2D, e: Drawn) {
  for (const o of e.list) stamp(c, soak(o, e.sheet.full, e.night, e.scale), BLEED, e.scale);
  for (const o of e.list) {
    if (o.kind !== "on") continue;
    const y = lineY(o);
    const [x0, x1] = seen(o);
    if (e.list.some((v) => v !== o && v.y < y + 4 && v.y + v.h > y - 4 && v.x < x1 && v.x + v.w > x0))
      stamp(c, lift(o, e.sheet.thin, e.scale), BLEED, e.scale);
  }
}

/** 记号那一层，比格子四边各大一圈。 */
export function above(canvas: HTMLCanvasElement, w: number, h: number, e: Drawn) {
  const { scale } = e;
  const W = Math.round((w + PAD * 2) * scale);
  const H = Math.round((h + PAD * 2) * scale);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
    canvas.style.width = `${w + PAD * 2}px`;
    canvas.style.height = `${h + PAD * 2}px`;
  }
  const c = canvas.getContext("2d")!;
  c.clearRect(0, 0, W, H);
  const ink = e.night ? INK.night : INK.day;
  for (const o of e.detents)
    for (const x of [o.x, o.x + o.w])
      if (x > 0 && x < o.host)
        dots(c, [x, o.y + 2, x, o.y + o.h - 2], detentInk(e, o, x), scale, { alpha: 0.66, r: 0.75, gap: 4.6 });
  for (const o of e.list) {
    const [x0, x1] = seen(o);
    const y = lineY(o);
    if (o.kind === "ghost") {
      dots(c, [x0 + 1, y, x1 - 1, y], ink, scale, { alpha: 0.85, r: 0.85, gap: 4.8 });
      continue;
    }
    if (o.kind !== "on" && !o.near) continue;
    const stroke = dash(x0, x1, y, o.seed, { night: e.night, hot: o.hot, open: openEnds(o), host: o.host, scale });
    c.save();
    if (o.kind === "on" && e.grow < 1) {
      c.beginPath();
      c.rect(0, 0, (x0 + (x1 - x0) * e.grow + PAD) * scale, H);
      c.clip();
    }
    stamp(c, stroke, PAD, scale, o.kind === "on" ? 1 : 0.5);
    c.restore();
  }
  for (const o of e.list) {
    if (!o.dot) continue;
    const pale = brightness(o.hex) > 0.86;
    const r = o.kind === "on" ? 3.1 : 2.1;
    stamp(c, speck(o.dot[0], o.dot[1], r, pale ? INK.day : POWDER, o.seed, pale ? 0 : 0.34, scale), PAD, scale);
  }
}

/** 详情色卡的墨画在多高的一条画布上，四边各留多少给笔锋。 */
export const UNDER = { height: 12, pad: 4 } as const;

/**
 * 详情色卡下面的记号，和色谱上同一支笔：横是已经在找的，点是指着、还没定的。
 * 只画在纸上，不碰颜料，纯白和纯黑底下也看得清。
 */
export function underline(
  canvas: HTMLCanvasElement,
  width: number,
  { kind, seed, night, scale }: { kind: "on" | "ghost"; seed: number; night: boolean; scale: number },
) {
  const { height, pad } = UNDER;
  canvas.width = Math.round((width + pad * 2) * scale);
  canvas.height = Math.round(height * scale);
  const c = canvas.getContext("2d");
  if (!c) return;
  const y = height / 2;
  if (kind === "on") {
    const stroke = dash(0, width, y, seed, { night, open: [false, false], host: width, scale });
    c.drawImage(canvasOf(stroke.image), Math.round((stroke.x + pad) * scale), Math.round(stroke.y * scale));
    return;
  }
  c.translate((pad - PAD) * scale, -PAD * scale);
  dots(c, [1, y, width - 1, y], night ? INK.night : INK.day, scale, { alpha: 0.85, r: 0.85, gap: 4.8 });
}
