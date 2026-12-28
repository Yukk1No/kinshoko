// 颜料：逐像素画湿颜料。瓷碟里的色滴、色卡上的笔触用同一种画法。
window.Paint = (() => {
  const P = new Uint8Array(512);
  let s = 77;
  const base = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = (s >>> 8) % (i + 1);
    [base[i], base[j]] = [base[j], base[i]];
  }
  for (let i = 0; i < 512; i++) P[i] = base[i & 255];
  const noise = (x, y) => {
    const [X, Y] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - X, y - Y];
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const h = (i, j) => P[P[(X + i) & 255] + ((Y + j) & 255)] / 127.5 - 1;
    return (h(0, 0) * (1 - u) + h(1, 0) * u) * (1 - v) + (h(0, 1) * (1 - u) + h(1, 1) * u) * v;
  };
  const fbm = (x, y) => noise(x, y) * 0.55 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.28 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.17;
  const step = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };

  /** at(x, y) 给出离边多远（里面是负的）与颜色。 */
  function fill(canvas, w, h, at, { gloss = 0, night = false } = {}) {
    const k = 2;
    if (canvas.width !== w * k || canvas.height !== h * k) Object.assign(canvas, { width: w * k, height: h * k });
    const ctx = canvas.getContext("2d");
    const out = ctx.createImageData(w * k, h * k);
    for (let j = 0; j < h * k; j++)
      for (let i = 0; i < w * k; i++) {
        const [x, y] = [(i + 0.5) / k, (j + 0.5) / k];
        const p = at(x, y);
        if (!p) continue;
        const sd = p.sd + fbm(x * 0.09, y * 0.09) * 3.2 + noise(x * 0.5, y * 0.5) * 0.5;
        const cover = Math.min(1, Math.max(0, 0.5 - sd * 1.4));
        if (cover <= 0) continue;
        let [L, a, b] = p.lab;
        // 边上积色，中间浓淡不匀；很深的颜色在夜里往亮处走才看得见边
        const ring = Math.exp(-(((sd + 1.3) / 1.2) ** 2)) * 0.9 + Math.exp(-(((sd + 3.5) / 3.5) ** 2)) * 0.3;
        const cloud = fbm(x * 0.05 + 40, y * 0.07 + 9);
        const grain = noise(x * 1.1, y * 1.1) * 0.35;
        const dir = night && L < 0.42 ? 1 : L < 0.2 ? 1 : -1;
        const pale = step(0.82, 0.97, L);
        L += dir * (ring * (0.085 + pale * 0.05) + cloud * 0.03 + grain * 0.02) * (p.calm ?? 1);
        // 和底色太接近的颜色，最外一圈再拉开一档：夜里的近黑、日间的纯白都要有边
        const sunk = night ? 1 - step(0.28, 0.48, p.lab[0]) : step(0.93, 0.99, p.lab[0]);
        L += sunk * (night ? 0.27 : -0.13) * Math.exp(-(((sd + 0.9) / 0.95) ** 2));
        const rich = 1 + ring * 0.25 + cloud * 0.12;
        a = a * rich + pale * ring * 0.004;
        b = b * rich - pale * ring * 0.012;
        const c = Color.rgb([L, a, b]);
        const shine = gloss && p.shine ? p.shine * gloss : 0;
        const o = (j * w * k + i) * 4;
        for (let n = 0; n < 3; n++) out.data[o + n] = c[n] + (255 - c[n]) * shine;
        out.data[o + 3] = 255 * cover * (p.alpha ?? 1);
      }
    ctx.putImageData(out, 0, 0);
  }

  const radius = (tol) => 21 + ((tol - 0.05) / 0.15) * 27;
  const tolOf = (r) => Math.min(0.2, Math.max(0.05, 0.05 + ((r - 21) / 27) * 0.15));
  const joined = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < radius(p.tol) + radius(q.tol) - 3;
  /** 碰在一起的归成一组。 */
  const pools = (drops) => {
    const left = [...drops];
    const out = [];
    while (left.length) {
      const g = [left.shift()];
      for (let i = 0; i < g.length; i++) for (let j = left.length - 1; j >= 0; j--) if (joined(g[i], left[j])) g.push(...left.splice(j, 1));
      out.push(g);
    }
    return out;
  };
  /** 瓷碟：中心是选的颜色，往外的水晕里就是这一档会一起算进来的颜色。 */
  function dish(canvas, w, h, drops, night) {
    const ds = drops.map((d) => ({ ...d, lab: Color.labOf(d.hex), r: radius(d.tol) }));
    const link = ds.map((p) => ds.map((q) => p !== q && joined(p, q)));
    fill(canvas, w, h, (x, y) => {
      let sd = 99;
      let near = -1;
      const D = ds.map((d) => Math.hypot(x - d.x, y - d.y));
      ds.forEach((d, i) => { const e = D[i] - d.r; if (e < sd) [sd, near] = [e, i]; });
      if (sd > 12) return null;
      ds.forEach((d, i) => { if (link[near]?.[i]) sd = smin(sd, D[i] - d.r, 20); });
      let W = 0;
      const lab = [0, 0, 0];
      let core = 0;
      let shine = 0;
      ds.forEach((d, i) => {
        const e = D[i] / d.r;
        if (e > 1.5) return;
        const wt = Math.exp(-((e * 1.5) ** 2) * 1.6);
        const ang = Math.atan2(y - d.y, x - d.x);
        const out = step(13 / d.r, 1, e) * d.tol * 0.72;
        // 水晕：向上变亮，向下变暗，左右换色相
        const hue = Math.atan2(d.lab[2], d.lab[1]) + Math.PI / 2;
        const side = Math.cos(ang) * out * 0.72;
        const c = [d.lab[0] - Math.sin(ang) * out * 0.95 + out * 0.3, d.lab[1] * (1 - out * 1.1) + Math.cos(hue) * side, d.lab[2] * (1 - out * 1.1) + Math.sin(hue) * side];
        for (let n = 0; n < 3; n++) lab[n] += c[n] * wt;
        W += wt;
        core = Math.max(core, 1 - step(0.4, 1, e));
        shine = Math.max(shine, Math.exp(-(((x - d.x + 6) / 5.5) ** 2) - (((y - d.y + 8) / 3) ** 2)) * 0.85);
      });
      if (!W) return null;
      return { sd, lab: lab.map((v) => v / W), alpha: 0.86 + core * 0.14, shine };
    }, { gloss: 1, night });
  }
  /** 一小块平涂。 */
  const dab = (canvas, w, h, hex, night, seed = 0) => {
    const lab = Color.labOf(hex);
    fill(canvas, w, h, (x, y) => {
      const [dx, dy] = [Math.abs(x - w / 2) - (w / 2 - 12), Math.abs(y - h / 2) - (h / 2 - 12)];
      return { sd: Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 8 + noise(x * 0.12 + seed * 9, y * 0.12) * 2.2, lab };
    }, { night });
  };
  /** 一整笔：几种颜色湿着接在一起，长短是占比。返回每种颜色的左右边界。 */
  const seams = (colors, w) => {
    const len = colors.map((c) => Math.max(c.share, 0.11));
    const sum = len.reduce((p, q) => p + q, 0);
    let x = 0;
    return [0, ...len.map((l) => (x += (l / sum) * w))];
  };
  const stroke = (canvas, w, h, colors, night, focus = -1) => {
    const at = seams(colors, w);
    const labs = colors.map((c) => Color.labOf(c.hex));
    fill(canvas, w, h, (x, y) => {
      const px = x + fbm(x * 0.05, y * 0.08 + 3) * 9;
      const lab = [0, 0, 0];
      let W = 0;
      labs.forEach((c, i) => {
        const wt = (i ? step(at[i] - 4, at[i] + 4, px) : 1) * (i < labs.length - 1 ? 1 - step(at[i + 1] - 4, at[i + 1] + 4, px) : 1);
        const pale = focus >= 0 && focus !== i ? 0.55 : 0;
        const to = night ? 0.3 : 0.96;
        lab[0] += (c[0] + (to - c[0]) * pale) * wt; lab[1] += c[1] * (1 - pale * 0.7) * wt; lab[2] += c[2] * (1 - pale * 0.7) * wt;
        W += wt;
      });
      const mid = h / 2 + Math.sin(x * 0.02) * 1.4;
      const [dx, dy] = [Math.abs(x - w / 2) - (w / 2 - 13), Math.abs(y - mid) - (h / 2 - 15)];
      return { sd: Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 10, lab: lab.map((v) => v / (W || 1)) };
    }, { night });
    return at;
  };
  return { dish, dab, stroke, seams, radius, tolOf, pools };
})();
