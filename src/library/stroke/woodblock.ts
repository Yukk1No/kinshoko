import { clamp, mix, step, bump, noise, fbm, lab, put, lift, paintsOf, each } from "./pigment";
import { PAPER, type Scene, seamsOf } from "./scene";

/** 木版水印：一整块木版分色套印，刀刻的边，木纹从头贯到尾，上沿一道晕染；印到末尾墨少了，只剩木纹的筋。 */
export function woodblock(scene: Scene, out: Uint8ClampedArray) {
  const { width: W, height: H, scale, colors, focus, night } = scene;
  const paints = paintsOf(scene);
  const seams = seamsOf("woodblock", colors, W);
  const paperL = lab(night ? PAPER.night : PAPER.day)[0];
  const last = colors.length - 1;
  const mid = H / 2;
  // 刀口：一段一段的直线，转折处有个小角
  const cut = (v: number, seed: number) => {
    const a = Math.floor(v);
    const t = v - a;
    return mix(noise(a * 1.37 + seed, seed * 0.7 + 0.3), noise((a + 1) * 1.37 + seed, seed * 0.7 + 0.3), t);
  };
  each(scene, (x, y, at) => {
    const px = x * 0.8 + y * 0.6;
    const py = y * 0.8 - x * 0.6;
    const tooth = fbm(px * 0.55, py * 0.55, 2);
    const v = y - mid;
    // 木纹：年轮被剖开，缓缓起伏，偶尔绕过一个节
    const kx = (x - W * 0.36) / 34;
    const ky = (v - 5) / 9;
    const knot = Math.exp(-(kx * kx + ky * ky)) * 7.5;
    const ring =
      v * 0.29 +
      noise(x * 0.0068 + 3, v * 0.016 + 5) * 3.6 +
      noise(x * 0.024 + 8, v * 0.045) * 0.7 +
      (ky > 0 ? knot : -knot) * 0.2;
    const phase = ring - Math.floor(ring);
    // 早材慢慢变密，到晚材一道细筋，再突然放开
    const vein = phase ** 2.8 * (1 - step(0.86, 1, phase)) * (0.75 + noise(x * 0.03 + 5, ring) * 0.6);
    const pore = step(0.4, 0.7, noise(x * 0.085 + 60, y * 1.25));
    let k = 0;
    let gap = 99;
    let trap = 0;
    for (let q = 0; q < last; q++) {
      const s = seams[q + 1] + v * (noise(q * 5.3, 2.7) * 0.12) + cut(y * 0.16, q * 3 + 1) * 1.5;
      const u = x - s;
      if (u > 0) k = q + 1;
      if (Math.abs(u) < Math.abs(gap)) {
        gap = u;
        trap = q;
      }
    }
    const lit = focus === k ? 1.2 : 0;
    const shift = noise(k * 4.7 + 1, 6.1) * 1.3;
    const top = v + 18.9 + lit + shift + cut(x * 0.042, 21) * 2.2 + cut(x * 0.16, 9) * 0.5;
    const low = 18.7 + lit - v - shift * 0.6 + cut(x * 0.038, 43) * 2.2 + cut(x * 0.15, 5) * 0.5;
    const head = x - 3 - v * 0.05 + cut(y * 0.13, 11) * 1.8;
    const tail = W - 3 - x - v * 0.07 + cut(y * 0.15, 17) * 2.4;
    const d = Math.min(top, low, head, tail) + tooth * 0.18;
    const edge = clamp(d * scale * 0.9 + 0.5);
    if (edge <= 0) return void (out[at + 3] = 0);
    const p = paints[k];
    const faded = focus >= 0 && focus !== k;
    const c = faded ? p.thin : p.own;
    let [L, A, B] = c;
    // 套色错开一线：有的地方压着，有的地方差一点
    const side = clamp(0.5 - Math.abs(gap) * scale * 0.5 + 0.35);
    if (last > 0 && side > 0) {
      const other = gap > 0 ? trap : trap + 1;
      const o = focus >= 0 && focus !== other ? paints[other].thin : paints[other].own;
      const t = clamp(0.5 - Math.abs(gap) * scale * 0.5);
      L = mix(L, (L + o[0]) / 2, t);
      A = mix(A, (A + o[1]) / 2, t);
      B = mix(B, (B + o[2]) / 2, t);
    }
    const dense = faded ? (night ? 0.4 : -1) : p.dense;
    const calm = faded ? 0.55 : 1;
    const far = step(19, -2, W - 3 - x + noise(y * 0.16, 5.5) * 9);
    const fade = step(13, 0, top);
    const baren = fbm(x * 0.03 + 12, y * 0.05 + 40, 2);
    const D =
      ((vein - 0.18) * (0.75 + p.near * 0.4) +
        fade * 0.75 +
        bump(d - 0.55, 0.6) * (0.4 + p.near * 0.8) +
        baren * 0.35 +
        (last > 0 ? bump(gap, 0.9) * 0.35 : 0) +
        tooth * 0.12) *
      calm;
    // 没吃上墨的地方：纸窝、木眼，末尾只剩筋
    // 末尾墨将尽：顺着木筋一缕一缕地淡掉，筋上还挂着颜色
    const starve =
      step(0.42, 1.05, far * 0.95 + noise(x * 0.04 + 7, ring * 2.4) * 0.95 + tooth * 0.4 - vein * 0.35) *
      step(0, 0.3, far);
    const stark = step(0.35, 0.8, Math.abs(c[0] - paperL));
    const dry = (step(0.26, 0.58, tooth) * 0.3 + pore * 0.16) * mix(1, 0.55, stark) + starve * 0.85;
    const cover = edge * (1 - clamp(dry * (1 - p.near * 0.55)));
    L = lift(L, (dense < 0 ? -D : D) * 0.9) + dense * D * (0.1 + p.near * 0.035);
    const rich = 1 + clamp(D, -0.4, 1) * 0.3;
    const cool = Math.max(0, D) * p.near * (dense < 0 ? 1 : 0);
    put(out, at, Math.min(1, L), A * rich + cool * 0.004, B * rich - cool * 0.012, cover);
  });
}
