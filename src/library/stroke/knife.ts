import { clamp, mix, step, bump, noise, fbm, put, lift, paintsOf } from "./pigment";
import { type Scene, seamsOf } from "./scene";

/** 刮刀厚涂：画刀把几坨颜料依次抹开，前一坨的刀口压着后一坨；边上挤出棱，收刀处推高，左上来光。 */
export function knife(scene: Scene, out: Uint8ClampedArray) {
  const { width: W, height: H, scale, colors, focus, night } = scene;
  const paints = paintsOf(scene);
  const seams = seamsOf("knife", colors, W);
  const n = colors.length;
  const w = Math.round(W * scale);
  const h = Math.round(H * scale);
  const mid = H / 2 - 0.6;
  type Slab = { from: number; to: number; dist: Float32Array; tall: Float32Array };
  const slabs = colors.map((_, k): Slab => {
    const from = clamp(Math.floor((seams[k] - 12) * scale), 0, w);
    const to = clamp(Math.ceil((seams[k + 1] + 12) * scale), 0, w);
    const cols = to - from;
    const dist = new Float32Array(cols * h);
    const tall = new Float32Array(cols * h);
    const swell = focus === k ? 1.4 : 0;
    const long = seams[k + 1] - seams[k];
    const centre = (seams[k] + seams[k + 1]) / 2;
    const tilt = noise(k * 5.3 + 1.5, 2.5) * 0.034;
    const lift = noise(k * 3.7 + 0.4, 7.5) * 1.5;
    const reach = 18.7 + noise(k * 2.9 + 0.7, 4.4) * 1.7 + swell;
    const lean = -0.1 + noise(k * 8.1, 6.2) * 0.22;
    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) / scale;
      for (let i = from; i < to; i++) {
        const x = (i + 0.5) / scale;
        const v = y - mid - (x - centre) * tilt - lift;
        const under = v > 0 ? 31 : 0;
        // 收尾处颜料刮薄了
        const spent = k === n - 1 ? step(30, 2, W - 7 - x) : 0;
        const half = reach + fbm(x * 0.03 + k * 13 + under, 5.5, 2) * 2 + noise(x * 0.13 + k * 5 + under, 3.1) * 0.6;
        const edge = half - Math.abs(v) + noise(x * 0.6, y * 0.5) * 0.12;
        // 刀口：一道缓缓的弧，偶尔拖出一点尾巴
        const arc = (1 - (v / half - 0.12) ** 2) * 5.4;
        let right =
          seams[k + 1] -
          1.6 +
          arc +
          v * lean +
          noise(v * 0.07 + k * 9, 3.3) * 3.6 +
          noise(v * 0.2 + k * 4, 9.3) * 0.7 -
          x +
          swell * 0.8;
        // 最后一坨抹到颜料用完：顺着刀痕断开
        if (k === n - 1)
          right =
            W -
            7.5 -
            x -
            v * 0.2 +
            arc * 0.5 +
            noise(v * 0.09, 1.7) * 6 +
            noise(v * 0.33, 5.1) * 1.5 +
            noise(v * 1.1, 2.2) * 0.5;
        const left =
          k === 0
            ? x - 2.8 - v * 0.07 + noise(v * 0.12, 12.2) * 1.8
            : x - (seams[k] - 7 + noise(v * 0.2 + k * 3, 8.8) * 3 + Math.abs(v) * 0.12);
        const end = Math.min(right, left);
        const c = v < 0 ? 3 : 5;
        const d = end < c && edge < c ? c - Math.hypot(c - end, c - edge) : Math.min(end, edge);
        const at = j * cols + i - from;
        dist[at] = d;
        if (d < -1) continue;
        const sway = noise(x * 0.02 + k * 4, 5.5) * 1.8;
        // 刀面不平带出的缓坡，和几处刮出来的细沟
        const plane = noise(x * 0.015 + k * 21, (v + sway) * 0.13 + k * 3);
        const comb = step(-0.05, 0.5, noise(x * 0.02 + k * 9, v * 0.09 + 40));
        const scratch = fbm(x * 0.016 + k * 5, (v + sway) * 0.7, 2) * comb;
        const crest = 1.25 + noise(x * 0.07 + k * 8, under) * 0.9;
        const push = k < n - 1 ? 1.5 * bump(right - 2.4, 2) + 0.8 * step(Math.min(22, long * 0.7), 2, right) : 0;
        tall[at] =
          (1.9 - spent * 1.1) * (1 - Math.exp(-Math.max(d, 0) / 0.8)) +
          crest * (1 - spent * 0.75) * bump(d - 1.8, 1.3) +
          push +
          (plane * 1.7 + scratch * 0.8) * step(0.5, 4, d) +
          noise(x * 0.45, v * 0.6 + k * 9) * 0.06;
      }
    }
    return { from, to, dist, tall };
  });
  /** 第 k 坨在 (x, y) 处离边多远；不在它的范围里就是很远。 */
  const distance = (k: number, x: number, y: number) => {
    const { from, to, dist } = slabs[k];
    const i = Math.round(x * scale - 0.5);
    const j = Math.round(y * scale - 0.5);
    return i < from || i >= to || j < 0 || j >= h ? -99 : dist[j * (to - from) + i - from];
  };
  // 落在纸上的一点点影子，贴着下沿；再重就像浮在纸上的贴片
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / scale;
      const y = (j + 0.5) / scale;
      let d = -99;
      for (let k = 0; k < n; k++) d = Math.max(d, distance(k, x - 0.7, y - 1.3));
      const at = (j * w + i) * 4;
      out[at] = night ? 6 : 60;
      out[at + 1] = night ? 5 : 44;
      out[at + 2] = night ? 14 : 58;
      out[at + 3] = Math.round(step(-1.5, 1, d) * (night ? 0.275 : 0.143) * 255);
    }
  const ink = new Uint8ClampedArray(4);
  for (let k = n - 1; k >= 0; k--) {
    const { from, to, dist, tall } = slabs[k];
    const cols = to - from;
    const p = paints[k];
    const faded = focus >= 0 && focus !== k;
    const c = faded ? p.thin : p.own;
    const dark = step(0.45, 0.1, c[0]);
    const pale = step(0.72, 0.96, c[0]);
    const strength = faded ? 0.62 : focus === k ? 1.12 : 1;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < cols; i++) {
        const at = j * cols + i;
        const cover = clamp(dist[at] * scale + 0.5);
        if (cover <= 0) continue;
        const gx = ((tall[at + (i < cols - 1 ? 1 : 0)] - tall[at - (i > 0 ? 1 : 0)]) * scale) / 2;
        const gy = ((tall[at + (j < h - 1 ? cols : 0)] - tall[at - (j > 0 ? cols : 0)]) * scale) / 2;
        const light = (gx * 0.46 + gy * 0.76) / Math.hypot(gx, gy, 1.3);
        const x = (i + from + 0.5) / scale;
        const y = (j + 0.5) / scale;
        const cast = k > 0 ? step(-3.4, 0.6, distance(k - 1, x - 1.7, y - 1)) : 0;
        const down = Math.max(0, -light);
        const up = Math.max(0, light);
        const gloss = clamp(Math.max(0, light - 0.34) ** 1.5 * mix(1.15, 0.85, dark)) * strength;
        let L =
          lift(c[0], up * 1.6 - down * 0.8 - cast * 0.6) -
          (down * mix(0.21, 0.27, pale) + cast * mix(0.17, 0.12, dark)) * strength +
          up * mix(0.09, 0.18, dark) * strength;
        const rich = (1 + (down + cast) * 0.3) * (1 - gloss * 0.6);
        L = mix(L, Math.max(L, mix(0.995, 0.8, dark)), gloss);
        // 近白的颜色背光面是冷灰紫，不发黄
        const cool = (down + cast * 0.7) * pale;
        put(ink, 0, L, c[1] * rich + cool * 0.006, c[2] * rich - cool * 0.016, 1);
        const to4 = (j * w + i + from) * 4;
        const back = (out[to4 + 3] / 255) * (1 - cover);
        const alpha = cover + back;
        for (let q = 0; q < 3; q++) out[to4 + q] = (ink[q] * cover + out[to4 + q] * back) / alpha;
        out[to4 + 3] = alpha * 255;
      }
  }
}
