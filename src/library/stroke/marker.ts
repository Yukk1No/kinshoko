import { clamp, mix, step, bump, noise, fbm, labOf, put, lift, paintsOf, each, type Lab } from "./pigment";
import { toLinear } from "./lightness";
import { type Scene, seamsOf } from "./scene";

/** 酒精马克笔：斜头，每种颜色上下各扫一道：平、透、边缘利落；两道相接处和两色相叠处深一层，起笔处洇一点。 */
export function marker(scene: Scene, out: Uint8ClampedArray) {
  const { width: W, height: H, scale, colors, focus, night } = scene;
  const paints = paintsOf(scene);
  const seams = seamsOf("marker", colors, W);
  const n = colors.length;
  const mid = H / 2;
  // 两色相叠：墨水透明，叠起来更深
  const linear = (hex: string) => [1, 3, 5].map((at) => toLinear(Number.parseInt(hex.slice(at, at + 2), 16) / 255));
  const tone = (k: number) => (focus >= 0 && focus !== k ? paints[k].thin : paints[k].own);
  const crossed = colors.slice(1).map((one, k): Lab => {
    const a = linear(colors[k].hex);
    const b = linear(one.hex);
    const both = labOf(a.map((v, q) => v * b[q]) as Lab);
    const [p, q] = [tone(k), tone(k + 1)];
    // 色相跟着更浓更深的一方：互补的两色直接平均会发灰
    const pull = (v: Lab) => (Math.hypot(v[1], v[2]) * (1.05 - v[0])) ** 2.5 + 1e-9;
    const w = pull(paints[k + 1].own) / (pull(paints[k].own) + pull(paints[k + 1].own));
    const c1 = Math.hypot(p[1], p[2]);
    const c2 = Math.hypot(q[1], q[2]);
    const hue: Lab = [(p[0] + q[0]) / 2, mix(p[1], q[1], w), mix(p[2], q[2], w)];
    const rich = clamp((mix(c1, c2, w) * 0.95) / Math.max(1e-4, Math.hypot(hue[1], hue[2])), 1, 1.8);
    const quiet = focus >= 0 && focus !== k && focus !== k + 1;
    if (quiet) return [hue[0] - (night ? -0.03 : 0.05), hue[1] * rich, hue[2] * rich];
    const t = focus >= 0 ? 0.25 : 0.45;
    const low = Math.min(p[0], q[0]);
    const l = mix(Math.min(hue[0], low + 0.04), both[0], t);
    // 叠得越深，浓度跟着收，免得暗处冒出艳色
    const keep = rich * clamp(l / mix(p[0], q[0], w), 0.3, 1) ** 0.9;
    return [l, hue[1] * keep, hue[2] * keep];
  });
  const room = (k: number) => clamp((seams[k + 1] - seams[k]) / 40, 0.45, 1);
  const lap = (k: number) => 2.7 * Math.min(room(k), room(k + 1));
  each(scene, (x, y, at) => {
    const tooth = noise(x * 0.7 + y * 0.3, y * 0.7 - x * 0.3);
    let L = 0;
    let A = 0;
    let B = 0;
    let alpha = 0;
    let D = 0;
    let near = 0;
    let dense = 0;
    let first = -1;
    let shown = 0;
    for (let k = 0; k < n; k++) {
      if (x < seams[k] - 14 || x > seams[k + 1] + 14) continue;
      const swell = focus === k ? 1.2 : 0;
      let cover = 0;
      let twice = 0;
      let deep = 0;
      const cx = (seams[k] + seams[k + 1]) / 2;
      const turn = noise(k * 6.7 + 2, 8.3) * 11; // 两道相接的高低，每种颜色不一样
      for (const side of [-1, 1]) {
        const seed = k * 9.1 + side * 3.7;
        const tilt = clamp(noise(seed, 1.3) * 0.05, -1.4 / (cx - seams[k]), 1.4 / (cx - seams[k]));
        const outer =
          18.6 +
          noise(k * 3.3 + side * 5, 7.7) * 1.3 +
          swell +
          noise(x * 0.035 + side * 40, 4.4) * 1.5 +
          noise(x * 0.11 + seed, 2.2) * 0.35;
        const inner = turn + (x - cx) * tilt + side * 1.7 + noise(x * 0.05 + seed, 6.6) * 0.8;
        // 从外沿到相接处
        const a = side < 0 ? y - (mid - outer) : mid + outer - y;
        const b = side < 0 ? mid + inner + 3.4 - y : y - (mid + inner - 3.4);
        const v = y - mid;
        const slant = v * (0.13 + noise(seed + 3, 3.9) * 0.08);
        const bow = 2.2 * (v / 19) ** 2;
        const from =
          (k ? seams[k] - lap(k - 1) : 3) + bow + noise(seed + 2, 9.9) * 1.6 * room(k) + noise(y * 0.2, seed) * 0.7;
        const to =
          (k < n - 1 ? seams[k + 1] + lap(k) : W - 3.6) -
          bow +
          noise(seed + 8, 2.9) * 1.8 * room(k) +
          noise(y * 0.2 + 9, seed) * 0.8;
        const left = x - from + slant;
        const right = to - x - slant;
        const end = Math.min(left, right);
        const long = Math.min(a, b);
        const c = a < b ? 5 : 1.5;
        const d = (end < c && long < c ? c - Math.hypot(c - end, c - long) : Math.min(end, long)) + tooth * 0.3;
        const one = clamp(d * scale * 0.7 + 0.5);
        twice += one;
        cover = Math.max(cover, one);
        // 起笔、收笔停一下，墨洇开；边上留一线
        deep = Math.max(
          deep,
          one *
            (bump(left - 1.6, 3.2) * 0.34 +
              bump(right - 1.2, 2.4) * 0.26 +
              bump(Math.min(a, end) - 0.7, 1.15) * (0.34 + paints[k].near * 0.5)),
        );
      }
      if (cover <= 0) continue;
      const p = paints[k];
      const faded = focus >= 0 && focus !== k;
      const c = tone(k);
      const v = y - mid;
      const streak = noise(v * 0.6 + k * 13, x * 0.014) * 0.16 + noise(v * 1.7 + k * 7, x * 0.02) * 0.06;
      const blot = fbm(x * 0.035 + k * 5, y * 0.05, 2) * 0.42;
      const own = (deep + step(0, 1, twice - 1) * 0.36 + streak + blot) * (faded ? 0.55 : 1);
      if (first < 0) {
        [L, A, B] = c;
        D = own;
        near = p.near;
        dense = faded ? (night ? 0.4 : -1) : p.dense;
        shown = cover;
      } else {
        const cross = crossed[k - 1];
        // 前一道盖到的地方用叠色，没盖到的地方是自己
        const under = shown;
        const l = mix(c[0], cross[0], under);
        const a = mix(c[1], cross[1], under);
        const b = mix(c[2], cross[2], under);
        L = mix(L, l, cover);
        A = mix(A, a, cover);
        B = mix(B, b, cover);
        D = mix(D, own * 0.8 + under * near * 0.5, cover);
        near = mix(near, p.near, cover);
        dense = mix(dense, faded ? (night ? 0.4 : -1) : p.dense, cover);
        shown = Math.max(shown, cover);
      }
      first = k;
      alpha = Math.max(alpha, cover);
    }
    if (alpha <= 0) return void (out[at + 3] = 0);
    L = lift(L, dense < 0 ? -D : D) + dense * D * (0.1 + near * 0.05);
    const rich = 1 + clamp(D, -0.4, 1) * 0.28;
    const cool = Math.max(0, D) * near * (dense < 0 ? 1 : 0);
    put(out, at, Math.min(1, L), A * rich + cool * 0.004, B * rich - cool * 0.01, alpha);
  });
}
