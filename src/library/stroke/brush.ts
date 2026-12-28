import { clamp, mix, step, bump, noise, fbm, put, lift, paintsOf, each } from "./pigment";
import { type Scene, seamsOf } from "./scene";

/** 排笔飞白：一支宽排笔侧锋走过，几种颜色顺着笔毛带进下一种；笔上颜料走着走着少了，纸纹把它一点点咬开。 */
export function brush(scene: Scene, out: Uint8ClampedArray) {
  const { width: W, height: H, scale, colors, focus, night } = scene;
  const paints = paintsOf(scene);
  const seams = seamsOf("brush", colors, W);
  const last = colors.length - 1;
  const weights = new Float32Array(colors.length);
  const tailFrom = W * 0.8;
  each(scene, (x, y, at) => {
    const t = x / W;
    // 笔势：落笔重，中段提一提，再压下去带出收锋
    const press = 17.4 + 3 * bump(t - 0.13, 0.17) + 1.2 * bump(t - 0.66, 0.2) - 3.4 * step(0.74, 1.02, t);
    const mid = H / 2 + Math.sin(t * Math.PI * 1.55 + 0.25) * 2.1 - 1 - step(0.8, 1, t) * 1.2;
    const vRaw = (y - mid) / press;
    // 笔毛：沿着走向很长、横着很细
    const hair = noise(vRaw * 21 + 4, x * 0.009 + 2);
    const tuft = noise(vRaw * 7.5 + 40, x * 0.006 + 7);
    const hairs = noise(vRaw * 46 + 9, x * 0.016 + 20);
    const tooth = fbm(x * 0.55, y * 0.6, 2);
    for (let k = 0; k <= last; k++) weights[k] = 1;
    for (let k = 0; k < last; k++) {
      const s = seams[k + 1];
      const room = Math.min(s - seams[k], seams[k + 2] - s);
      const reach = clamp(room / 46, 0.35, 1);
      const off = noise(vRaw * 1.6 + k * 6.1, k * 3.3) * 5 + noise(vRaw * 6 + k * 9.7, 1.5) * 3.5;
      const drag = mix(9, 24, step(-0.4, 0.6, noise(vRaw * 8 + k * 17, x * 0.01)));
      const u = (x - s) / reach - off - vRaw * 2.5;
      const m = clamp(step(-drag * 0.55, drag * 0.62, u + hairs * drag * 0.42 + hair * drag * 0.3));
      for (let q = k + 1; q <= last; q++) weights[q] *= m;
      weights[k] *= 1 - m;
    }
    let L = 0;
    let A = 0;
    let B = 0;
    let near = 0;
    let dense = 0;
    let lit = 0;
    let hold = 0;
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
    const v = (y - mid) / (press + lit * 1.4);
    // 上下两边由最外几根笔毛走出来：很长的起伏，偶尔叉开一根
    const side = v < 0 ? 0 : 50;
    const fray = noise(x * 0.018 + side, 3.7) * 0.035 + noise(x * 0.07 + side, 9.2) * 0.02;
    const edge = (1 + fray - Math.abs(v)) * press;
    const head = x - 2.2 - (v + 1) * 1.7 - noise(vRaw * 9, 31.5) * 1.3 - Math.abs(hairs) * 1.6 - 2.2 * Math.abs(v) ** 5;
    // 收锋：每束笔毛停在不同的地方
    const stop = W - 1 - (tuft + 0.4) * 8 - Math.abs(hair) * 5 - Math.abs(v) ** 3 * 3 + v * 2;
    // 颜料越走越少；中段偏下还有一缕先干的
    const lane =
      (bump(vRaw - 0.44, 0.15) * step(0.6, 0.95, t) * 0.3 + bump(vRaw + 0.5, 0.1) * step(0.72, 1, t) * 0.2) *
      (0.6 + tuft);
    const load = 1.2 - step(tailFrom - W * 0.1, W + 8, x) * 0.72 - lane;
    const thirst = hair * 0.42 + tuft * 0.34 + hairs * 0.2 + tooth * 0.42;
    const wet = load + thirst * mix(0.5, 1, step(0.2, 0.9, t));
    // 贴近纸色的颜料断开了就看不见，少断一点
    const laid = step(0.18, 0.5, wet + near * 0.3);
    const cover =
      clamp(edge * scale * 0.7 + 0.4 + tooth * 0.5) *
      clamp(head * scale * 0.6 + 0.4) *
      step(-1.5, 3.5, stop - x + tooth * 4) *
      laid;
    if (cover <= 0.004) return void (out[at + 3] = 0);
    // 颜料的厚薄：笔毛犁出的浓淡、两侧和落笔处积的颜料
    const plough = hair * 0.4 + hairs * 0.35 + tuft * 0.25;
    const pool = bump(edge - 0.8, 0.8) * (0.55 + near * 0.75) + bump(head - 1.1, 1.4) * (0.4 + near * 0.7);
    const calm = 1 - hold * 0.45;
    const D =
      (plough * (0.55 + near * mix(0.45, 1.1, step(tailFrom - 20, W, x))) +
        pool +
        near * bump(stop - x - 1, 2.4) * 0.5 +
        tooth * 0.12) *
      calm;
    L = lift(L, dense < 0 ? -D : D) + dense * D * (0.1 + near * 0.03);
    const rich = 1 + clamp(D, -0.6, 1) * 0.3;
    put(out, at, L, A * rich, B * rich, cover);
  });
}
