import { clamp, mix, step, bump, noise, fbm, put, lift, paintsOf } from "./pigment";
import { type Scene, seamsOf } from "./scene";

/** 油画棒：一支短粗的油画棒来回涂几道：蜡卡在纸纹的凸处，凹处露出一点纸；换色时后一支压着前一支，颗粒咬在一起。 */
export function crayon(scene: Scene, out: Uint8ClampedArray) {
  const { width: W, height: H, scale, colors, focus, night } = scene;
  const paints = paintsOf(scene);
  const seams = seamsOf("crayon", colors, W);
  const last = colors.length - 1;
  const w = Math.round(W * scale);
  const h = Math.round(H * scale);
  const mid = H / 2;
  const wax = new Float32Array(w * h);
  const laid = new Float32Array(w * h);
  const edge = new Float32Array(w * h);
  const who = new Float32Array(w * h);
  // 三道往返：各有各的高低和两头
  const lanes = [-10.6, 0.2, 10.8].map((y, i) => ({
    y,
    half: 8 + noise(i * 4.1, 2.2),
    from: 4 + (noise(i * 7.3 + 1, 5.1) + 0.5) * 5,
    to: W - 4.5 - (noise(i * 5.7 + 3, 8.1) + 0.5) * 8,
  }));
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / scale;
      const y = (j + 0.5) / scale;
      const at = j * w + i;
      const px = x * 0.88 + y * 0.47;
      const py = y * 0.88 - x * 0.47;
      const tooth = fbm(px * 0.5, py * 0.5, 2) + noise(px * 1.25 + 9, py * 1.25) * 0.3;
      const drag = noise(x * 0.075 + 4, y * 0.42 + 9) * 0.65 + noise(x * 0.17 + 30, y * 0.95) * 0.35;
      let d = -99;
      let ridge = 0;
      const sway = noise(x * 0.018 + 2, 6.4) * 2.2;
      for (const lane of lanes) {
        const cx = clamp(x, lane.from + lane.half * 0.72, lane.to - lane.half * 0.72);
        const one = lane.half - Math.hypot((x - cx) * 1.25, y - mid - lane.y - sway);
        if (one > d) d = one;
        ridge += bump(one - 1.2, 1.4);
      }
      edge[at] = d;
      if (d < -5) continue;
      const press = 0.66 + step(-1.1, 2, d) * 0.5 + step(2, 6, d) * 0.12;
      laid[at] = step(0.5, 0.86, press + tooth * 0.9 + drag * 0.42) * step(-2.2, -0.6, d + tooth * 1.6);
      wax[at] = tooth * 0.7 + drag * 1.3 + ridge * 0.34;
      who[at] = tooth * 5.2 + drag * 5 + noise(y * 0.13, 3.1) * 4;
    }
  const weights = new Float32Array(colors.length);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const at = j * w + i;
      const cover = laid[at];
      if (cover <= 0.01) {
        out[at * 4 + 3] = 0;
        continue;
      }
      const x = (i + 0.5) / scale;
      for (let k = 0; k <= last; k++) weights[k] = 1;
      let over = 0;
      for (let k = 0; k < last; k++) {
        const room = clamp(Math.min(seams[k + 1] - seams[k], seams[k + 2] - seams[k + 1]) / 40, 0.4, 1);
        const u = x - seams[k + 1] + who[at] * room;
        const m = step(-0.9, 0.9, u);
        // 后一支的蜡薄薄盖过前一支
        const thin = m * mix(0.72, 1, step(0, 9 * room, u));
        for (let q = k + 1; q <= last; q++) weights[q] *= thin;
        weights[k] *= 1 - thin;
        over += bump(u - 3 * room, 4 * room) * 0.14;
      }
      let L = 0;
      let A = 0;
      let B = 0;
      let near = 0;
      let dense = 0;
      let hold = 0;
      let lit = 0;
      for (let k = 0; k <= last; k++) {
        const v = weights[k];
        if (v <= 0) continue;
        const p = paints[k];
        const faded = focus >= 0 && focus !== k;
        const c = faded ? p.thin : p.own;
        L += c[0] * v;
        A += c[1] * v;
        B += c[2] * v;
        near += p.near * v;
        dense += (faded ? (night ? 0.4 : -1) : p.dense) * v;
        if (faded) hold += v;
        else if (focus === k) lit += v;
      }
      // 蜡堆起来的高低，左上来光
      const gx = ((wax[at + (i < w - 1 ? 1 : 0)] - wax[at - (i > 0 ? 1 : 0)]) * scale) / 2;
      const gy = ((wax[at + (j < h - 1 ? w : 0)] - wax[at - (j > 0 ? w : 0)]) * scale) / 2;
      const light = clamp((gx * 0.5 + gy * 0.8) * 0.9, -1, 1);
      const rim = bump(edge[at] - 0.4, 1.5) * (0.35 + near * 0.9);
      const calm = 1 - hold * 0.45;
      const D = (rim + wax[at] * 0.32 + over * 0.4) * calm + lit * 0.04;
      L =
        lift(L, (dense < 0 ? -D : D) + light * 0.5) +
        dense * D * (0.085 + near * 0.05) +
        light * (0.045 + near * 0.045) * calm;
      const rich = 1 + clamp(D, -0.5, 1) * 0.22;
      const cool = Math.max(0, D - light * 0.5) * near * (dense < 0 ? 1 : 0);
      put(out, at * 4, Math.min(L, 1), A * rich + cool * 0.004, B * rich - cool * 0.012, cover);
    }
}
