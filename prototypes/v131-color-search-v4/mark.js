// 选中范围的记号。三种画法共用同一份位置和手势，只有画出来的样子不同：网址写 ?mark=a、b、c 切换。
//   a 润色一道墨：选中的颜料回到足色，洇开在冲淡的底上；正在微调的那一种，底下一笔墨横，两头的顿点就是把手。
//   b 留白：不添墨，只在左右各留一道没上色的纸，像揭掉细胶带；正在微调的那两道更宽，贯通整笔。
//   c 括弧：左右各一笔弯弯的括弧；正在微调的用墨，其余用自己的颜色。
// 每一块颜料的内部都原样取自足料的色谱，记号只动边上几像素，所以看到的颜色仍然是找的颜色。
(() => {
  const { clamp } = window.App;
  const { BLEED, noise, fbm, smooth, bump, mix, scale } = window.Wash;
  const PAD = 16; // 记号可以伸到格子外面多少
  const INK = { day: [43, 39, 71], night: [244, 236, 220] };
  const PAPER = [255, 253, 248];

  const store = new Map();
  const keep = (key, make) => { let v = store.get(key); if (!v) { if (store.size > 90) store.clear(); store.set(key, (v = make())); } return v; };
  const blank = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.max(1, w), height: Math.max(1, h) });

  /** 逐像素画一小块。at(x, y) 给出 [r, g, b, 不透明度]，坐标是格子里的像素。 */
  const patch = (x0, y0, x1, y1, at) => {
    const k = scale();
    const [a, b, c, d] = [Math.floor(x0 * k), Math.floor(y0 * k), Math.ceil(x1 * k), Math.ceil(y1 * k)];
    const canvas = blank(c - a, d - b);
    const img = new ImageData(canvas.width, canvas.height);
    for (let j = 0; j < canvas.height; j++) for (let i = 0; i < canvas.width; i++) {
      const v = at((a + i + 0.5) / k, (b + j + 0.5) / k, a + i, b + j);
      if (v && v[3] > 0) img.data.set([v[0], v[1], v[2], clamp(v[3], 0, 1) * 255], (j * canvas.width + i) * 4);
    }
    canvas.getContext("2d").putImageData(img, 0, 0);
    return { canvas, x: a / k, y: b / k };
  };
  const stamp = (c, p, pad, alpha = 1) => { const k = scale(); c.globalAlpha = alpha; c.drawImage(p.canvas, Math.round((p.x + pad) * k), Math.round((p.y + pad) * k)); c.globalAlpha = 1; };

  // ---------------------------------------------------------------- 颜料的一块
  /**
   * 离边多远（里面是正的），以及这里算侧边还是上下边（1 是侧边）。
   * 上下贴着一笔的边时不另外收口，直接用那一笔自己的毛边；墨阶的一格也是。
   */
  const shape = (o, { r = 8, wave = 1 } = {}) => {
    const s = o.seed * 7.3;
    const grey = o.role === "grey";
    const R = grey ? 0.01 : Math.min(r, o.w / 2.4, o.h / 2.4);
    const A = grey ? 0.35 : wave;
    const [top, bottom] = [o.flushTop ? o.y - 9 : o.y, o.flushBottom ? o.y + o.h + 9 : o.y + o.h];
    return (x, y) => {
      // 笔锋略斜，和试色的十三笔一样；歪出去的和收进来的一样多，宽窄不变
      const lean = ((y - o.y) / o.h - 0.5) * -2.6 * A;
      const l = o.x + lean + (noise(y * 0.055 + s, 1.7) * 1.7 + noise(y * 0.2 + s, 6.1) * 0.45) * A;
      const rr = o.x + o.w + lean - (noise(y * 0.06 + s, 11.3) * 1.7 + noise(y * 0.19 + s, 16.9) * 0.45) * A;
      const t = top + (noise(x * 0.03 + s, 23.9) * 1.7 + noise(x * 0.11 + s, 31.1) * 0.6) * A;
      const b = bottom - (noise(x * 0.027 + s, 41.7) * 1.9 + noise(x * 0.1 + s, 47.3) * 0.6) * A;
      const dx = Math.max(l + R - x, x - (rr - R), 0);
      const dy = Math.max(t + R - y, y - (b - R), 0);
      const [side, flat] = [Math.min(x - l, rr - x), Math.min(y - t, b - y)];
      const d = dx && dy ? R - Math.hypot(dx, dy) : Math.min(side, flat);
      return [d, dx && dy ? dx / (dx + dy) : side < flat ? 1 : 0];
    };
  };
  /** 颜料厚一层：同一种颜色自己叠自己，越叠越深也越饱和。夜里反过来，堆厚的地方反光。 */
  const thick = (v, D, night) => 255 * (v / 255) ** (night ? 1 / (1 + D) : 1 + D);
  const soak = (o, full, night, key, { soft, rim, halo = 0, r, wave }) => keep(`${key}/${full.id}/${o.x.toFixed(1)}/${o.y.toFixed(1)}/${o.w.toFixed(1)}/${o.h.toFixed(1)}/${o.seed}/${scale()}`, () => {
    const k = scale();
    const px = full.px;
    const W = px.width;
    const off = Math.round(BLEED * k); // 缩放不是整数倍时也要落在整个像素上
    const at = shape(o, { r, wave });
    const m = 9;
    // 只画在自己那一笔里，不沾到隔壁
    const lanes = o.lanes.filter(([y, h]) => o.y < y + h - 1 && o.y + o.h > y + 1);
    return patch(Math.max(-BLEED, o.x - m), Math.max(-BLEED, o.y - m), Math.min(W / k - BLEED, o.x + o.w + m), Math.min(px.height / k - BLEED, o.y + o.h + m), (x, y, i, j) => {
      const [X, Y] = [i + off, j + off];
      if (X < 0 || Y < 0 || X >= W || Y >= px.height || !lanes.some(([ly, lh]) => y > ly - 3 && y < ly + lh + 3)) return null;
      const n = (Y * W + X) * 4;
      if (!px.data[n + 3]) return null;
      const [d, side] = at(x, y);
      if (d < -m) return null;
      const s = mix(soft[1], soft[0], side);
      let a = smooth(-s, s, d + (s > 1.2 ? fbm(x * 0.045 + o.seed, y * 0.05) * s * 1.1 : 0));
      // 水把一点颜料带到外面，越远越淡
      if (halo && d < 0) a = Math.max(a, halo * smooth(-m, 0, d + noise(x * 0.05, y * 0.08 + o.seed) * 3) * (1 - side * 0.55));
      if (a <= 0) return null;
      const D = (side && (x < 5 || x > o.host - 5) && (o.x < 3 || o.x + o.w > o.host - 3) ? 0.25 : 1) * (bump(d - 1.3, 1.1) * 0.85 + bump(d - 2.6, 2.4) * 0.35) * mix(rim[1], rim[0], side);
      let c = [0, 1, 2].map((t) => thick(px.data[n + t], D, night));
      // 接近纸色的颜料，边上的水痕要自己带一点墨，不然认不出这里有一块
      const lum = (px.data[n] * 0.3 + px.data[n + 1] * 0.59 + px.data[n + 2] * 0.11) / 255;
      const near = night ? 1 - smooth(0.1, 0.32, lum) : smooth(0.8, 0.95, lum);
      if (near > 0) { const to = night ? INK.night : [96, 92, 122]; const v = near * clamp(D * (night ? 0.5 : 0.8), 0, 0.4); c = c.map((n0, t) => mix(n0, to[t], v)); }
      return [...c, a * (px.data[n + 3] / 255)];
    });
  });

  // ---------------------------------------------------------------- 墨
  /**
   * 横着的一笔，像写“一”：起笔顿一下，中间提起来，收笔再顿一下。
   * open 是没有收住的那一头（色相绕过去接着画），笔锋越走越干。
   */
  const dash = (x0, x1, y, seed, { night, hot = 0, open = [false, false], host }) => keep(`dash/${x0.toFixed(1)}/${x1.toFixed(1)}/${y.toFixed(1)}/${seed}/${night}/${hot}/${open}/${scale()}`, () => {
    const len = x1 - x0;
    const head = Math.min(1, len / (open[0] || open[1] ? 18 : 30));
    const [a, b] = [open[0] ? 0 : x0, open[1] ? host : x1];
    const ink = night ? INK.night : INK.day;
    const [hl, hr] = [hot === -1 ? 1 : 0, hot === 1 ? 1 : 0];
    const lo = (x) => x - a;
    const hi = (x) => b - x;
    // 身子中段提起来最细，往两头慢慢压下去；起笔斜切着入纸，收笔往右下一顿
    const half = (x) => 1 + noise(x * 0.05 + seed, 3.3) * 0.18
      + head * (open[0] ? 0 : 0.5 * Math.exp(-lo(x) / 15) + (0.62 + hl * 0.8) * Math.exp(-(((lo(x) - 1.8) / 3.6) ** 2)))
      + head * (open[1] ? 0 : 0.6 * Math.exp(-hi(x) / 13) + (0.8 + hr * 0.8) * Math.exp(-(((hi(x) - 2.6) / 3.4) ** 2)));
    const mid = (x) => y + 0.35 - Math.sin(clamp(lo(x) / (b - a || 1), 0, 1) ** 1.25 * Math.PI) * Math.min(1, len / 110) * 0.8 + noise(x * 0.03 + seed, 8.8) * 0.3
      + head * ((open[0] ? 0 : -0.5 * Math.exp(-lo(x) / 3)) + (open[1] ? 0 : 0.45 * Math.exp(-hi(x) / 4)));
    return patch(open[0] ? 0 : a - 5, y - 7, open[1] ? host : b + 5, y + 7, (px, py) => {
      const c = clamp(px, a, b);
      const dy = py - mid(c);
      // 两头斜着切，不是圆头
      const cut = Math.min(open[0] ? 9 : px - x0 + 0.1 + dy * 0.55 * head, open[1] ? 9 : x1 + 0.1 - px - dy * 0.5 * head);
      const d = Math.min(half(c) + noise(px * 0.5, py * 0.5 + seed) * 0.14 - Math.abs(dy), cut);
      let v = clamp(d * scale() * 0.8 + 0.5, 0, 1);
      if (v <= 0) return null;
      const run = Math.min(24, len * 0.55); // 露出来的一截很短时，干笔也跟着短，免得只剩几根毛
      const dry = Math.max(open[0] ? 1 - smooth(0, run, px) : 0, open[1] ? 1 - smooth(0, run, host - px) : 0);
      if (dry) v *= mix(1, smooth(-0.1, 0.35, noise(px * 0.11 + seed, py * 1.5) + 0.34 - dry * 0.45), Math.min(1, dry * 1.5));
      return [...ink, v * (0.93 + noise(px * 0.3, py * 0.9) * 0.07)];
    });
  });
  /** 一笔括弧：入笔轻，肚子重，出笔提走。side -1 是左边那只。 */
  const arc = (x, y0, y1, side, seed, { rgb, wide, room = 99, broken = false, alpha = 1, hot = false }) => keep(`arc/${room < 60 ? room.toFixed(1) : 0}/${broken}/${x.toFixed(1)}/${y0.toFixed(1)}/${y1.toFixed(1)}/${side}/${seed}/${rgb.map(Math.round)}/${wide}/${hot}/${scale()}`, () => {
    const h = y1 - y0;
    const bow = Math.min(5, 2.2 + h * 0.055, 1.2 + room * 0.07);
    const w = wide * (hot ? 1.35 : 1);
    const at = (t) => x + side * (bow * (1 - (2 * t - 1) ** 2) - bow * 0.72) + noise(t * 3 + seed, side * 5) * 0.5;
    const half = (t) => Math.max(0.28, w * (0.16 + 0.84 * Math.sin(clamp(t * 0.94 + 0.04, 0, 1) ** 0.86 * Math.PI) ** 0.9));
    return patch(x - 9, y0 - 3, x + 9, y1 + 3, (px, py) => {
      const t = clamp((py - y0) / h, 0, 1);
      const slope = Math.abs(side * bow * -4 * (2 * t - 1)) / h;
      const d = half(t) + noise(px * 0.5 + seed, py * 0.5) * 0.18 - Math.hypot((px - at(t)) / Math.hypot(1, slope), py - (y0 + t * h));
      const v = clamp(d * scale() * 0.8 + 0.5, 0, 1) * (broken ? smooth(-0.5, 0.3, Math.cos((py - y0) * 1.15)) : 1);
      return v > 0 ? [...rgb, v * alpha * (0.94 + noise(px * 0.4, py * 0.35) * 0.08)] : null;
    });
  });
  /** 手点的一串点，竖着或横着。 */
  const dots = (c, pad, x0, y0, x1, y1, rgb, alpha, r = 0.75, gap = 4.6) => {
    const k = scale();
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / gap));
    c.fillStyle = `rgba(${rgb}, ${alpha})`;
    c.beginPath();
    for (let i = 0; i <= n; i++) {
      const [x, y] = [mix(x0, x1, i / n) + noise(i * 1.7, x0 * 0.1) * 0.5, mix(y0, y1, i / n) + noise(i * 1.3, y0 * 0.1 + 9) * 0.5];
      const q = (r + noise(i * 2.1, 5) * 0.16) * k;
      c.moveTo((x + pad) * k + q, (y + pad) * k);
      c.ellipse((x + pad) * k, (y + pad) * k, q, q * 1.12, 0.4, 0, Math.PI * 2);
    }
    c.fill();
  };
  /** 选到的那一点：蘸了白粉点上去的一小点，周围的颜料被水推开一圈。 */
  const speck = (x, y, r, rgb, seed, ring) => keep(`speck/${x.toFixed(1)}/${y.toFixed(1)}/${r}/${rgb}/${seed}/${ring}/${scale()}`, () => patch(x - r - 4, y - r - 4, x + r + 4, y + r + 4, (px, py) => {
    const an = Math.atan2(py - y, px - x);
    const d = r + noise(Math.cos(an) * 0.42 + seed, Math.sin(an) * 0.42) * r * 0.3 - Math.hypot(px - x, py - y);
    const v = clamp(d * scale() * 0.8 + 0.5, 0, 1);
    const out = ring * bump(d + 0.8, 1.3);
    const a = v + (1 - v) * out;
    return a > 0.01 ? [0, 1, 2].map((t) => (rgb[t] * v + (1 - v) * out * [30, 26, 52][t]) / a).concat(a) : null;
  }));
  const lumOf = (hex) => [1, 3, 5].reduce((s, i, t) => s + parseInt(hex.slice(i, i + 2), 16) * [0.3, 0.59, 0.11][t], 0) / 255;
  const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

  // ---------------------------------------------------------------- 三种画法。below 画在色谱上，above 画在色谱上面的一层
  const lineY = (o) => o.y + o.h + (o.flushBottom ? 3.4 : 2.7);
  const ends = (o) => [o.x < -0.5 && o.role === "hue", o.x + o.w > o.host + 0.5 && o.role === "hue"];
  const seen = (o) => [Math.max(0, o.x), Math.min(o.host, o.x + o.w)];
  /** 另外两档的虚点落在足色的颜料上时，夜里也用深墨，不然亮上加亮看不见。 */
  const over = (e, o, x) => (e.night && lumOf(o.hex) > 0.3 && e.list.some((v) => v.kind === "on" && x > v.x && x < v.x + v.w && o.y >= v.y - 1 && o.y + o.h <= v.y + v.h + 1) ? INK.day : e.night ? INK.night : INK.day);
  const A = {
    below(c, e) {
      for (const o of e.list) stamp(c, soak(o, e.full, e.night, `a${e.night}`, { soft: [0.7, 0.9], rim: e.night ? [0.42, 0.3] : [0.55, 0.45], halo: 0.16, r: 8 }), BLEED);
      // 墨横底下先用清水提掉一点颜料，压在别的颜色上也看得清
      for (const o of e.list.filter((v) => v.kind === "on")) {
        const y = lineY(o);
        const [x0, x1] = seen(o);
        const k = scale();
        const lift = keep(`lift/${e.thin.id}/${x0}/${x1}/${y}/${k}`, () => patch(x0 - 4, y - 5, x1 + 4, y + 5, (x, yy, i, j) => {
          const off = Math.round(BLEED * k);
          const [X, Y] = [i + off, j + off];
          const px = e.thin.px;
          if (X < 0 || Y < 0 || X >= px.width || Y >= px.height) return null;
          const n = (Y * px.width + X) * 4;
          const d = 2.9 - Math.hypot(x - clamp(x, x0 + 1, x1 - 1), yy - y);
          return [px.data[n], px.data[n + 1], px.data[n + 2], smooth(-0.9, 0.9, d) * (px.data[n + 3] / 255)];
        }));
        if (e.list.some((v) => v !== o && v.y < y + 4 && v.y + v.h > y - 4 && v.x < x1 && v.x + v.w > x0)) stamp(c, lift, BLEED);
      }
    },
    above(c, e) {
      const ink = e.night ? INK.night : INK.day;
      for (const o of e.detents) for (const x of [o.x, o.x + o.w]) if (x > 0 && x < o.host) dots(c, PAD, x, o.y + 2, x, o.y + o.h - 2, over(e, o, x), 0.66);
      for (const o of e.list) {
        const [x0, x1] = seen(o);
        if (o.kind === "ghost") { dots(c, PAD, x0 + 1, lineY(o), x1 - 1, lineY(o), ink, 0.85, 0.85, 4.8); continue; }
        if (o.kind === "on" || o.near) {
          const p = dash(x0, x1, lineY(o), o.seed, { night: e.night, hot: o.hot ?? 0, open: ends(o), host: o.host });
          c.save();
          if (o.kind === "on" && e.grow < 1) { c.beginPath(); c.rect(0, 0, (x0 + (x1 - x0) * e.grow + PAD) * scale(), c.canvas.height); c.clip(); }
          stamp(c, p, PAD, o.kind === "on" ? 1 : 0.5);
          c.restore();
        }
      }
      for (const o of e.list) {
        if (!o.dot) continue;
        const pale = lumOf(o.hex) > 0.86;
        stamp(c, speck(o.dot[0], o.dot[1], o.kind === "on" ? 3.1 : 2.1, pale ? INK.day : PAPER, o.seed, pale ? 0 : 0.34), PAD);
      }
    },
  };

  /** 揭掉细胶带以后露出来的一道纸：在颜料上擦出来。 */
  const slit = (c, x, y0, y1, g, seed, broken = false) => {
    const p = keep(`slit/${x.toFixed(1)}/${y0}/${y1}/${g}/${seed}/${broken}/${scale()}`, () => patch(x - g - 2, y0 - 3, x + g + 2, y1 + 3, (px, py) => {
      const v = smooth(-0.45, 0.45, g / 2 - Math.abs(px - x - noise(py * 0.06 + seed, 2) * 0.7) + noise(px * 0.4, py * 0.4) * 0.4);
      return [0, 0, 0, broken ? v * smooth(-0.6, 0.6, Math.cos((py - y0) * 1.05) * 2 + 0.7) : v];
    }));
    c.globalCompositeOperation = "destination-out";
    stamp(c, p, BLEED);
    c.globalCompositeOperation = "source-over";
  };
  const B = {
    below(c, e) {
      const G = (o) => (o.kind === "on" ? 3.4 : 1.8);
      // 纸缝只开在自己那一笔里；同色系跨两笔时两笔都开
      const band = (o) => { const hit = o.lanes.filter(([y, h]) => o.y < y + h - 1 && o.y + o.h > y + 1); return [Math.min(...hit.map((l) => l[0])), Math.max(...hit.map((l) => l[0] + l[1]))]; };
      for (const o of e.list) stamp(c, soak(o, e.full, e.night, `b${e.night}`, { soft: [0.5, 4], rim: [0.16, 0], r: 2, wave: 0.4 }), BLEED);
      for (const o of e.detents) for (const x of [o.x, o.x + o.w]) if (x > 0 && x < o.host) slit(c, x, ...band(o), 2, o.seed, true);
      for (const o of e.list) for (const [i, x] of [o.x - G(o) / 2, o.x + o.w + G(o) / 2].entries()) {
        if (x < 1 || x > o.host - 1) continue;
        // 正在微调的一道贯通整笔，别的只开到自己那么高
        const [y0, y1] = o.kind === "on" ? band(o) : [o.flushTop ? band(o)[0] : o.y - 1, o.flushBottom ? band(o)[1] : o.y + o.h + 1];
        slit(c, x, y0, y1, G(o) + (o.hot === (i ? 1 : -1) ? 1.6 : 0), o.seed + i, o.kind === "ghost");
      }
      for (const o of e.list) if (o.dot) {
        c.globalCompositeOperation = "destination-out";
        stamp(c, speck(o.dot[0], o.dot[1], o.kind === "on" ? 3.3 : 2.2, [0, 0, 0], o.seed, 0), BLEED);
        c.globalCompositeOperation = "source-over";
      }
    },
    above(c, e) {
      // 纸色的颜料上，白点看不见，改点一点墨
      for (const o of e.list) if (o.dot && (e.night ? lumOf(o.hex) < 0.2 : lumOf(o.hex) > 0.86)) stamp(c, speck(o.dot[0], o.dot[1], o.kind === "on" ? 3.1 : 2.1, e.night ? INK.night : INK.day, o.seed, 0), PAD);
    },
  };
  const C = {
    below(c, e) { for (const o of e.list) stamp(c, soak(o, e.full, e.night, `c${e.night}`, { soft: [2, 4], rim: [0, 0], halo: 0.18, r: 10 }), BLEED); },
    above(c, e) {
      const ink = e.night ? INK.night : INK.day;
      for (const o of e.detents) for (const [i, x] of [o.x, o.x + o.w].entries()) if (x > 0 && x < o.host) stamp(c, arc(x, o.y, o.y + o.h, i ? 1 : -1, o.seed, { rgb: over(e, o, x), wide: 0.62, broken: true, room: o.w }), PAD, 0.7);
      for (const o of e.list) {
        const on = o.kind === "on";
        const own = rgbOf(o.hex).map((v) => (e.night ? mix(v, 255, 0.45) : v * 0.56));
        const [y0, y1] = [o.y - 3, o.y + o.h + 3];
        for (const [i, x] of [o.x, o.x + o.w].entries()) {
          if (x < -0.5 || x > o.host + 0.5) continue;
          stamp(c, arc(x, y0, y1, i ? 1 : -1, o.seed + i, { rgb: on ? ink : o.kind === "ghost" ? ink : own, wide: on ? 1.75 : o.kind === "ghost" ? 0.7 : 1.15, hot: o.hot === (i ? 1 : -1), room: o.w, broken: o.kind === "ghost" }), PAD, o.kind === "ghost" ? 0.9 : 1);
        }
      }
      for (const o of e.list) {
        if (!o.dot) continue;
        const pale = lumOf(o.hex) > 0.5;
        stamp(c, speck(o.dot[0], o.dot[1], o.kind === "on" ? 2.9 : 1.9, pale ? INK.day : PAPER, o.seed, 0), PAD);
      }
    },
  };

  const WAYS = { a: A, b: B, c: C };
  const NAMES = { a: "润色一道墨", b: "留白", c: "括弧" };
  /** 记号那一层，比格子四边各大一圈。 */
  const above = (canvas, way, w, h, e) => {
    const k = scale();
    const [W, H] = [Math.round((w + PAD * 2) * k), Math.round((h + PAD * 2) * k)];
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; Object.assign(canvas.style, { width: `${w + PAD * 2}px`, height: `${h + PAD * 2}px` }); }
    const c = canvas.getContext("2d");
    c.clearRect(0, 0, W, H);
    WAYS[way].above(c, e);
  };
  window.Mark = { WAYS, NAMES, below: (c, way, e) => WAYS[way].below(c, e), above };
})();
