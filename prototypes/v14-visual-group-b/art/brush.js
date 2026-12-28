// 画样图用的底子：随机、路径、图层、云、收尾。只在 tools/build-art.cjs 里跑，页面本身不加载。
const B = (() => {
  const rng = (seed) => {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.in = (lo, hi) => lo + (hi - lo) * next();
    next.pick = (list) => list[Math.floor(next() * list.length)];
    return next;
  };
  const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.ceil(w), height: Math.ceil(h) });

  /** 在同样大小、同样变换的一层上画，再按混合方式贴回去。 */
  const layer = (ctx, draw, { op = "source-over", alpha = 1, blur = 0 } = {}) => {
    const c = canvas(ctx.canvas.width, ctx.canvas.height);
    const x = c.getContext("2d");
    x.setTransform(ctx.getTransform());
    draw(x);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = alpha;
    if (blur) ctx.filter = `blur(${blur * ctx.unit}px)`;
    ctx.drawImage(c, 0, 0);
    ctx.restore();
    return c;
  };
  /** 先铺形状，再只在形状里上明暗。 */
  const form = (ctx, shape, base, shading, opts) =>
    layer(
      ctx,
      (x) => {
        x.unit = ctx.unit;
        x.fillStyle = base;
        x.beginPath();
        shape(x);
        x.fill();
        x.globalCompositeOperation = "source-atop";
        shading?.(x);
        // 里面用过别的混合方式，最后按形状再收一次边
        x.globalCompositeOperation = "destination-in";
        x.fillStyle = "#000";
        x.beginPath();
        shape(x);
        x.fill();
      },
      opts,
    );
  const lin = (ctx, x0, y0, x1, y1, stops) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([at, c]) => g.addColorStop(at, c));
    return g;
  };
  const rad = (ctx, x, y, r, stops, r0 = 0) => {
    const g = ctx.createRadialGradient(x, y, r0, x, y, r);
    stops.forEach(([at, c]) => g.addColorStop(at, c));
    return g;
  };
  const glow = (ctx, x, y, r, color, alpha = 1, op = "screen") => {
    ctx.save();
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = rad(ctx, x, y, r, [[0, color], [0.35, fade(color, 0.45)], [1, fade(color, 0)]]);
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.restore();
  };
  const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const fade = (hex, a) => `rgba(${rgb(hex).join(",")},${a})`;
  const mix = (a, b, t) => {
    const [p, q] = [rgb(a), rgb(b)];
    return `#${p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
  };
  /** 过这些点的平滑曲线，取样成折线。 */
  const spline = (pts, n = 14) => {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [p0, p1, p2, p3] = [pts[i - 1] ?? pts[i], pts[i], pts[i + 1], pts[i + 2] ?? pts[i + 1]];
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const f = (j) =>
          0.5 *
          (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t +
            (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t ** 3);
        out.push([f(0), f(1)]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  };
  /** 一笔：粗细沿着走向变化，两头收尖。width(t) 给半宽。 */
  const taper = (ctx, pts, width, n = 14) => {
    const line = spline(pts, n);
    const L = [];
    const R = [];
    line.forEach(([x, y], i) => {
      const [ax, ay] = line[Math.max(0, i - 1)];
      const [bx, by] = line[Math.min(line.length - 1, i + 1)];
      const d = Math.hypot(bx - ax, by - ay) || 1;
      const w = width(i / (line.length - 1));
      L.push([x - ((by - ay) / d) * w, y + ((bx - ax) / d) * w]);
      R.push([x + ((by - ay) / d) * w, y - ((bx - ax) / d) * w]);
    });
    ctx.moveTo(...L[0]);
    L.forEach((p) => ctx.lineTo(...p));
    R.reverse().forEach((p) => ctx.lineTo(...p));
    ctx.closePath();
  };
  const ink = (ctx, pts, w, color, shape = (t) => Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.08)) ** 0.8) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    taper(ctx, pts, (t) => (w / 2) * shape(t));
    ctx.fill();
  };

  /** 积云：很多团，从后往前叠，亮面朝着光。 */
  const cloud = (ctx, r, { x, y, w, h, lit, mid, dark, lx = -0.5, ly = -0.7, n = 90, flat = true }) => {
    const puffs = [];
    const towers = Array.from({ length: 5 }, () => ({ at: r.in(-0.75, 0.75), up: r.in(0.5, 1) }));
    towers[2].at = r.in(-0.2, 0.2);
    towers[2].up = 1;
    for (let i = 0; i < n; i++) {
      const u = r.in(-1, 1);
      const top = Math.max(0.14, ...towers.map((t) => t.up * Math.exp(-(((u - t.at) / 0.26) ** 2)))) * (1 - Math.abs(u) ** 4);
      const v = r() ** 0.7;
      const size = (0.09 + 0.13 * (1 - v) + 0.05 * r()) * h * (1.15 - 0.5 * Math.abs(u));
      puffs.push({ x: x + (u * w) / 2, y: y - top * h * v, s: size, v });
    }
    puffs.sort((a, b) => b.v - a.v);
    layer(ctx, (c) => {
      c.unit = ctx.unit;
      for (const p of puffs) {
        const deep = mix(dark, mid, Math.min(1, p.v * 1.2));
        c.fillStyle = rad(c, p.x + lx * p.s * 0.55, p.y + ly * p.s * 0.55, p.s * 1.75, [
          [0, lit], [0.34, mix(lit, mid, 0.25)], [0.62, mid], [1, deep],
        ]);
        c.beginPath();
        // 边上是一圈小团，不是正圆
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2 + p.s;
          const rr = p.s * r.in(0.3, 0.46);
          c.moveTo(p.x + Math.cos(a) * p.s * 0.68 + rr, p.y + Math.sin(a) * p.s * 0.6);
          c.arc(p.x + Math.cos(a) * p.s * 0.68, p.y + Math.sin(a) * p.s * 0.6, rr, 0, 7);
        }
        c.moveTo(p.x + p.s * 0.8, p.y);
        c.arc(p.x, p.y, p.s * 0.8, 0, 7);
        c.fill();
      }
      if (flat) {
        c.globalCompositeOperation = "destination-out";
        c.fillStyle = lin(c, 0, y - h * 0.16, 0, y + h * 0.12, [[0, "rgba(0,0,0,0)"], [1, "rgba(0,0,0,1)"]]);
        c.fillRect(x - w, y - h * 0.16, w * 2, h);
      }
    });
  };

  const NOISE = {};
  const noiseTile = (seed, cell) => {
    const key = `${seed}/${cell}`;
    if (NOISE[key]) return NOISE[key];
    const r = rng(seed);
    const small = canvas(256 / cell, 256 / cell);
    const s = small.getContext("2d");
    const d = s.createImageData(small.width, small.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = 128 + (r() - 0.5) * 190;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 255;
    }
    s.putImageData(d, 0, 0);
    const c = canvas(256, 256);
    const x = c.getContext("2d");
    x.imageSmoothingQuality = "high";
    x.drawImage(small, 0, 0, 256, 256);
    return (NOISE[key] = c);
  };
  /** 收尾：辉光、上下色调、画布纹、四角。 */
  const finish = (ctx, W, H, { bloom = 0.35, top, bottom, grade = 0.35, grain = 0.1, edge = 0.18, edgeColor = "#1a1430" } = {}) => {
    const src = ctx.canvas;
    if (bloom) {
      const c = canvas(src.width / 4, src.height / 4);
      const x = c.getContext("2d");
      x.filter = `blur(${4 * ctx.unit}px) contrast(1.35) brightness(0.82)`;
      x.drawImage(src, 0, 0, c.width, c.height);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = bloom;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(c, 0, 0, src.width, src.height);
      ctx.restore();
    }
    const over = (op, alpha, fill) => {
      ctx.save();
      ctx.globalCompositeOperation = op;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    };
    if (top) over("soft-light", grade, lin(ctx, 0, 0, W * 0.2, H, [[0, top], [1, bottom]]));
    if (edge)
      over("multiply", edge, rad(ctx, W / 2, H * 0.46, Math.hypot(W, H) * 0.6, [[0.45, "#ffffff"], [1, edgeColor]]));
    if (grain) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "soft-light";
      for (const [cell, a] of [[1, grain], [4, grain * 0.8], [16, grain * 0.7]]) {
        ctx.globalAlpha = a;
        ctx.fillStyle = ctx.createPattern(noiseTile(7 + cell, cell), "repeat");
        ctx.fillRect(0, 0, src.width, src.height);
      }
      ctx.restore();
    }
  };
  /** 宽 W、高 H 的坐标，画成长边 `long` 像素。 */
  const sheet = (W, H, long) => {
    const k = long / Math.max(W, H);
    const c = canvas(W * k, H * k);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.scale(k, k);
    ctx.unit = k;
    return ctx;
  };
  return { rng, canvas, layer, form, lin, rad, glow, fade, mix, rgb, spline, taper, ink, cloud, finish, sheet };
})();
