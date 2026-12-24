import { clamp, mix, step, bump, noise, fbm, put, lift, paintsOf, each } from "./pigment";
import { type Scene, seamsOf } from "./scene";

/** 水彩湿接：一支蘸饱水的平头笔，几种颜料趁湿接在一起：边上积出一圈深色，中间化开，颜料沉进纸窝。 */
export function watercolor(scene: Scene, out: Uint8ClampedArray) {
  const { width: W, height: H, scale, colors, focus, night } = scene;
  const paints = paintsOf(scene);
  const seams = seamsOf("watercolor", colors, W);
  const last = colors.length - 1;
  const weights = new Float32Array(colors.length);
  each(scene, (x, y, at) => {
    // 纸：冷压纹，颜料沉在窝里
    const px = x * 0.82 + y * 0.57;
    const py = y * 0.82 - x * 0.57;
    const tooth = fbm(px * 0.42, py * 0.42, 2);
    const fine = noise(px * 1.15 + 40, py * 1.15);
    // 湿接：分界被水推开，有的地方化得远，有的地方收得住
    const wx = fbm(x * 0.05 + 3, y * 0.055 + 8, 2) * 15 + fbm(x * 0.13 + 9, y * 0.15 + 30, 3) * 7;
    let hold = 0;
    let line = 0;
    for (let k = 0; k <= last; k++) weights[k] = 1;
    for (let k = 0; k < last; k++) {
      const s = seams[k + 1];
      if (Math.abs(x - s) > 34) {
        if (x < s) for (let m = k + 1; m <= last; m++) weights[m] = 0;
        else weights[k] = 0;
        continue;
      }
      const room = Math.min(seams[k + 1] - seams[k], seams[k + 2] - s);
      const reach = clamp(room / 42, 0.35, 1);
      const u = x - s + (wx + noise(k * 7.7, y * 0.05) * 4) * reach;
      const soft = mix(1.8, 11, step(-0.25, 0.45, noise(x * 0.05 + k * 11, y * 0.08 + 50))) * reach;
      const t = step(-soft, soft, u);
      for (let m = k + 1; m <= last; m++) weights[m] *= t;
      weights[k] *= 1 - t;
      // 化开的边缘留一道水痕
      line += bump(u - soft * 0.9, 1.1) * 0.5 * (1 - step(2, 6.5, soft));
    }
    let L = 0;
    let A = 0;
    let B = 0;
    let near = 0;
    let dense = 0;
    let lit = 0;
    for (let k = 0; k <= last; k++) {
      const w = weights[k];
      if (w <= 0) continue;
      const p = paints[k];
      const faded = focus >= 0 && focus !== k;
      const c = faded ? p.thin : p.own;
      L += c[0] * w;
      A += c[1] * w;
      B += c[2] * w;
      near += p.near * w;
      dense += (faded ? (night ? 0.4 : -1) : p.dense) * w;
      if (focus === k) lit += w;
      if (faded) hold += w;
    }
    // 轮廓：落笔饱满，中段略收，收笔又积一点水
    const t = x / W;
    const mid = H / 2 + Math.sin(t * 4.4 + 0.3) * 1.3;
    const low = step(-7, 7, y - mid);
    // 上下两条边各走各的，不是平行线
    const half =
      18.4 +
      mix(Math.sin(t * 6.3 + 0.2) * 1.2 + 0.4, Math.sin(t * 4.7 + 2.2) * 1.4, low) -
      step(0.84, 1, t) * 2.6 +
      lit * 1.5;
    const rough = fbm(x * 0.05 + 5, y * 0.05 + low * 1.4, 3) * 2.4 + tooth * 0.45;
    const endL = 3.4 + (y - mid) * -0.1 + noise(y * 0.055, 6.6) * 2.6;
    const endR = W - 3.6 - (y - mid) * 0.12 + noise(y * 0.1, 1.6) * 2.2;
    const r = x < W / 2 ? 9 : 10;
    const hx = Math.max(endL + r - x, x - (endR - r), 0);
    const vy = Math.max(Math.abs(y - mid) - (half - r), 0);
    const d = r - Math.hypot(hx, vy) + rough;
    const cover = clamp(d * scale * 0.8 + 0.5);
    if (cover <= 0) return void (out[at + 3] = 0);
    // 颜料浓淡：水团、积色的边、沉在纸窝里的颗粒
    const cloud = fbm(x * 0.026 + 60, y * 0.04 + 4, 3) + (y - mid) * 0.011;
    const ring = bump(d - 0.75, 0.7) * 0.8 + bump(d - 1.4, 2.2) * 0.3 - bump(d - 6.5, 3.2) * 0.2;
    const grain = Math.max(0, -tooth - 0.1) * 0.55 - Math.max(0, tooth - 0.15) * 0.45 + fine * 0.2;
    // 回水：先干的一块被水冲开，留下一道花边
    const back = noise(x * 0.021 + 47, y * 0.03 + 6) + fbm(x * 0.13, y * 0.13 + 70, 3) * 0.2;
    const bloom = bump(back - 0.3, 0.05) * 0.16 - step(0.2, 0.75, back) * 0.32;
    const calm = 1 - hold * 0.45;
    const pale = step(0.7, 0.95, L);
    // 浓淡：中间调最明显，很深和很浅的颜色收着点，免得起雾、泛白
    const range = mix(1, 0.5, Math.max(pale, step(0.42, 0.2, L) * 1.35));
    const D = (ring * (0.8 + cloud * 0.5) + line * 0.55 + (bloom + cloud * 0.6) * range + grain * 0.7) * calm;
    const deep = mix(0.13, 0.1, pale) + near * mix(0.04, 0.085, ring > 0.25 ? 1 : 0.2);
    L = lift(L, dense < 0 ? -D : D) + dense * D * deep;
    const rich = 1 + clamp(D, -0.6, 1.2) * (dense < 0 ? 0.24 : 0.2);
    A *= rich;
    B *= rich;
    // 近白的颜色堆厚了是冷灰紫的影子，不是黄
    if (dense < 0) {
      const shadow = Math.max(0, D) * pale * near;
      A += shadow * 0.006;
      B -= shadow * 0.012;
    }
    put(out, at, L, A, B, cover);
  });
}
