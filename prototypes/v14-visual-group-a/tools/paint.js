// 样图的画具：全部用 Canvas 2D 画，不引用任何外部图片。
// 这里是通用的光、云、灯、水面、人物；每一张图的构图在 scenes.js。
(() => {
  const TAU = Math.PI * 2;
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
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const rgba = (hex, a = 1) => `rgba(${rgb(hex).join(",")},${a})`;
  const mix = (a, b, t) => {
    const [p, q] = [rgb(a), rgb(b)];
    return `#${p.map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
  };
  const layer = (W, H) => {
    const c = new OffscreenCanvas(Math.ceil(W), Math.ceil(H));
    return c.getContext("2d");
  };
  const stops = (g, list) => {
    list.forEach((s, i) => (Array.isArray(s) ? g.addColorStop(s[0], s[1]) : g.addColorStop(i / (list.length - 1), s)));
    return g;
  };
  const linear = (c, x0, y0, x1, y1, list) => stops(c.createLinearGradient(x0, y0, x1, y1), list);
  const radial = (c, x, y, r, list, r0 = 0) => stops(c.createRadialGradient(x, y, r0, x, y, r), list);

  /** 一团光：叠加上去，越近越亮。 */
  const glow = (c, x, y, r, color, a = 1, mode = "screen") => {
    c.save();
    c.globalCompositeOperation = mode;
    c.fillStyle = radial(c, x, y, r, [
      [0, rgba(color, a)],
      [0.18, rgba(color, a * 0.58)],
      [0.45, rgba(color, a * 0.2)],
      [1, rgba(color, 0)],
    ]);
    c.fillRect(x - r, y - r, r * 2, r * 2);
    c.restore();
  };
  const oval = (c, x, y, rx, ry, rot = 0) => {
    c.beginPath();
    c.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot, 0, TAU);
  };
  const poly = (c, pts) => {
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
  };
  /** 两头尖、中间粗的一笔。 */
  const stroke = (c, pts, w, color, taper = 1) => {
    const [a, b, d, e] = pts.length === 3 ? [pts[0], pts[1], pts[1], pts[2]] : pts;
    const at = (t) => {
      const u = 1 - t;
      return [0, 1].map((i) => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * d[i] + t * t * t * e[i]);
    };
    const n = 24;
    const L = [];
    const R = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const [x, y] = at(t);
      const [x1, y1] = at(Math.min(1, t + 0.01));
      const [x0, y0] = at(Math.max(0, t - 0.01));
      const l = Math.hypot(x1 - x0, y1 - y0) || 1;
      const k = (w / 2) * (taper === 2 ? 1 - t : Math.sin(Math.PI * Math.min(1, t * 0.94 + 0.03)) ** 0.7);
      const nx = (-(y1 - y0) / l) * k;
      const ny = ((x1 - x0) / l) * k;
      L.push([x + nx, y + ny]);
      R.push([x - nx, y - ny]);
    }
    poly(c, [...L, ...R.reverse()]);
    c.fillStyle = color;
    c.fill();
  };

  /** 高光溢出：把亮的部分模糊后叠回来。 */
  const bloom = (c, W, H, blur, a, floor = 150) => {
    const s = 0.25;
    const small = layer(W * s, H * s);
    small.drawImage(c.canvas, 0, 0, W * s, H * s);
    const img = small.getImageData(0, 0, small.canvas.width, small.canvas.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.max(img.data[i], img.data[i + 1], img.data[i + 2]);
      const k = Math.max(0, (v - floor) / (255 - floor));
      for (let j = 0; j < 3; j++) img.data[i + j] *= k;
    }
    small.putImageData(img, 0, 0);
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = "screen";
    c.globalAlpha = a;
    c.filter = `blur(${blur}px)`;
    c.drawImage(small.canvas, 0, 0, W, H);
    c.restore();
  };
  /** 细颗粒，去掉渐变的条带。 */
  const grain = (c, W, H, amount, r) => {
    const img = c.getImageData(0, 0, W, H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (r() + r() - 1) * amount;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    c.putImageData(img, 0, 0);
  };
  const vignette = (c, W, H, color, a) => {
    c.save();
    c.globalCompositeOperation = "multiply";
    c.fillStyle = radial(c, W / 2, H * 0.46, Math.hypot(W, H) * 0.62, [
      [0, "rgba(255,255,255,1)"],
      [0.55, "rgba(255,255,255,1)"],
      [1, mix("#ffffff", color, a)],
    ]);
    c.fillRect(0, 0, W, H);
    c.restore();
  };

  const starsky = (c, W, H, r, n, a = 1) => {
    for (let i = 0; i < n; i++) {
      const big = r() < 0.06;
      const s = big ? r.in(1.6, 2.6) : r.in(0.5, 1.3);
      c.globalAlpha = a * r.in(0.25, 1);
      c.fillStyle = r.pick(["#ffffff", "#dfe9ff", "#fff0d2"]);
      const x = r() * W;
      const y = r() ** 1.3 * H;
      oval(c, x, y, s, s);
      c.fill();
      if (big) glow(c, x, y, s * 9, "#cfe0ff", 0.5 * a);
    }
    c.globalAlpha = 1;
  };

  /** 积云：许多圆团从暗到亮叠起来，光从一侧来。 */
  const cloud = (c, x, y, w, h, r, { shade, body, light, dir = -1, puffs = 90 }) => {
    const cl = layer(w * 1.6, h * 1.7);
    const cx = w * 0.8;
    const base = h * 1.4;
    const spots = [];
    for (let i = 0; i < puffs; i++) {
      const t = r();
      const px = cx + (t - 0.5) * w * (1.05 - 0.1 * r());
      const env = Math.sin(Math.PI * t) ** 0.7 * (0.55 + 0.45 * Math.sin(t * 9 + r() * 0.6));
      const py = base - r() ** 0.8 * h * Math.max(0.12, env);
      const size = h * r.in(0.1, 0.24) * (0.6 + 0.5 * (1 - (base - py) / h));
      spots.push([px, py, size]);
    }
    spots.sort((a, b) => a[1] - b[1]);
    for (const [px, py, s] of spots) {
      const up = Math.min(1, (base - py) / h);
      cl.fillStyle = radial(cl, px + dir * s * 0.42, py - s * 0.5, s * 1.55, [
        [0, mix(body, light, 0.45 + 0.55 * up)],
        [0.4, mix(shade, body, 0.55 + 0.45 * up)],
        [0.86, mix(shade, body, 0.15 + 0.3 * up)],
        [1, mix(shade, body, 0.1)],
      ]);
      oval(cl, px, py, s, s * 0.94);
      cl.fill();
    }
    // 底部化进空气里
    cl.globalCompositeOperation = "destination-out";
    cl.fillStyle = linear(cl, 0, base - h * 0.42, 0, base + h * 0.08, ["rgba(0,0,0,0)", "rgba(0,0,0,1)"]);
    cl.fillRect(0, base - h * 0.42, w * 1.6, h);
    c.drawImage(cl.canvas, x - cx, y - base);
  };

  /** 薄云：横着拉开、边缘化开的几缕。 */
  const wisps = (c, x, y, w, h, r, { shade, body, light, n = 46 }) => {
    const l = layer(w * 1.4, h * 3);
    l.translate(w * 0.7, h * 1.5);
    for (let i = 0; i < n; i++) {
      const t = (r() + r() - 1) * 0.5;
      const lift = Math.cos(t * Math.PI) ** 1.4;
      const py = r.in(-0.5, 0.35) * h * lift;
      l.globalAlpha = r.in(0.16, 0.5);
      l.fillStyle = py < -h * 0.12 ? light : py < h * 0.12 ? body : shade;
      oval(l, t * w, py, w * r.in(0.05, 0.17), h * r.in(0.05, 0.17) * (0.5 + lift));
      l.fill();
    }
    c.save();
    c.filter = `blur(${Math.max(3, h * 0.045)}px)`;
    c.drawImage(l.canvas, x - w * 0.7, y - h * 1.5);
    c.restore();
  };

  /** 虚化的光斑。 */
  const bokeh = (c, x, y, s, color, a) => {
    c.save();
    c.globalCompositeOperation = "screen";
    c.fillStyle = radial(c, x, y, s, [
      [0, rgba(color, a * 0.5)],
      [0.82, rgba(color, a * 0.62)],
      [0.93, rgba(color, a)],
      [1, rgba(color, 0)],
    ]);
    oval(c, x, y, s, s);
    c.fill();
    c.restore();
  };

  /** 楼群：一排矮墙，窗里亮着灯。 */
  const skyline = (c, W, y, r, { face, lit = [], minH, maxH, minW, maxW, chance = 0.3, win = 5, haze }) => {
    let x = -r.in(0, maxW);
    while (x < W) {
      const w = r.in(minW, maxW);
      const h = r.in(minH, maxH);
      c.fillStyle = linear(c, 0, y - h, 0, y, [face, haze ?? face]);
      c.fillRect(x, y - h, w + 1, h + 4);
      if (r() < 0.4) c.fillRect(x + w * r.in(0.2, 0.6), y - h - r.in(6, 22), 2, 24);
      for (let wy = y - h + win * 1.6; wy < y - win; wy += win * 2.2)
        for (let wx = x + win; wx < x + w - win; wx += win * 1.9)
          if (r() < chance) {
            c.fillStyle = r.pick(lit);
            c.globalAlpha = r.in(0.45, 1);
            c.fillRect(wx, wy, win, win * 1.15);
            c.globalAlpha = 1;
          }
      x += w + r.in(0, 3);
    }
  };

  /** 水面：把上面的画面翻下来，一条一条错开。 */
  const reflect = (c, W, H, line, r, { wobble = 10, dim = 0.75, tint, rows = 3 }) => {
    const src = layer(W, line);
    src.drawImage(c.canvas, 0, 0, W, line, 0, 0, W, line);
    const depth = H - line;
    for (let y = 0; y < depth; y += rows) {
      const k = y / depth;
      const sy = line - 1 - (y / depth) * Math.min(line, depth * 1.15);
      const dx = Math.sin(y * 0.21 + Math.sin(y * 0.043) * 4) * wobble * (0.25 + k) + (r() - 0.5) * wobble * k;
      c.globalAlpha = dim;
      c.drawImage(src.canvas, 0, Math.max(0, sy - rows), W, rows, dx - 14, line + y, W + 28, rows + 0.6);
    }
    c.globalAlpha = 1;
    if (tint) {
      c.fillStyle = tint;
      c.fillRect(0, line, W, depth);
    }
  };

  const leaves = (c, x, y, w, h, n, r, colors, size) => {
    for (let i = 0; i < n; i++) {
      const a = r() * TAU;
      const d = Math.sqrt(r());
      c.save();
      c.translate(x + Math.cos(a) * d * w, y + Math.sin(a) * d * h);
      c.rotate(r() * TAU);
      c.fillStyle = r.pick(colors);
      c.globalAlpha = r.in(0.6, 1);
      const s = size * r.in(0.6, 1.3);
      oval(c, 0, 0, s, s * 0.48);
      c.fill();
      c.restore();
    }
    c.globalAlpha = 1;
  };

  // ---------------------------------------------------------------- 人物

  /** 一只眼睛，画在半宽约 25 的格子里。side：-1 画面左眼，1 右眼。 */
  const eye = (c, { iris, deep, glint, lash, side, open = 1, look = 0, sclera = "#f6f3f7" }) => {
    c.save();
    c.scale(side, 1); // 统一按“外眼角在右”来画
    if (open < 0.2) {
      stroke(c, [[-25, 2], [-10, 17], [10, 17], [27, -1]], 5.2, lash);
      for (const [x, y, dx, dy] of [[14, 11, 8, 6], [21, 6, 9, 3], [6, 13.5, 5, 7]])
        stroke(c, [[x, y], [x + dx * 0.5, y + dy * 0.8], [x + dx, y + dy]], 2.4, lash, 2);
      stroke(c, [[-18, -9], [-4, -4], [8, -4], [20, -11]], 1.1, rgba(lash, 0.45));
      c.restore();
      return;
    }
    const shape = () => {
      c.beginPath();
      c.moveTo(-23, 8);
      c.bezierCurveTo(-22, -8 * open, -12, -20.5 * open, 4, -20.5 * open);
      c.bezierCurveTo(18, -20.5 * open, 27, -10 * open, 27, 1);
      c.bezierCurveTo(25, 13, 17, 23, 3, 24);
      c.bezierCurveTo(-10, 24.5, -21, 19, -23, 8);
      c.closePath();
    };
    c.save();
    shape();
    c.clip();
    c.fillStyle = linear(c, 0, -24, 0, 24, [mix(sclera, deep, 0.42), mix(sclera, deep, 0.1), sclera]);
    c.fillRect(-30, -30, 60, 60);
    // 虹膜
    const ix = 1.5 + look * side;
    const iy = 1.5;
    const rx = 18.6;
    const ry = 22.8;
    oval(c, ix, iy, rx, ry);
    c.save();
    c.clip();
    c.fillStyle = linear(c, 0, iy - ry, 0, iy + ry, [
      [0, mix(deep, "#0b0a18", 0.35)],
      [0.34, deep],
      [0.62, iris],
      [1, mix(iris, glint, 0.62)],
    ]);
    c.fillRect(-30, -30, 60, 60);
    // 放射的纤维
    for (let i = 0; i < 74; i++) {
      const a = (i / 74) * TAU;
      const far = 0.72 + 0.26 * Math.abs(Math.sin(i * 7.3));
      c.strokeStyle = i % 3 ? rgba(glint, 0.17) : rgba(deep, 0.4);
      c.lineWidth = i % 3 ? 0.55 : 0.8;
      c.beginPath();
      c.moveTo(ix + Math.cos(a) * rx * 0.44, iy + Math.sin(a) * ry * 0.44);
      c.lineTo(ix + Math.cos(a) * rx * far, iy + Math.sin(a) * ry * far);
      c.stroke();
    }
    // 下半圈透过来的光
    c.globalCompositeOperation = "screen";
    c.fillStyle = radial(c, ix, iy + ry * 0.72, rx * 1.05, [
      [0, rgba(glint, 0.85)],
      [0.5, rgba(iris, 0.5)],
      [1, rgba(iris, 0)],
    ]);
    c.fillRect(-30, -30, 60, 60);
    c.globalCompositeOperation = "source-over";
    // 瞳孔
    c.fillStyle = radial(c, ix, iy - 1, 10.5, [
      [0, mix(deep, "#05040c", 0.82)],
      [0.72, mix(deep, "#05040c", 0.75)],
      [1, rgba(deep, 0)],
    ]);
    oval(c, ix, iy - 1, 8.6, 11.6);
    c.fill();
    // 上半边眼皮的影子
    c.fillStyle = linear(c, 0, iy - ry, 0, iy + 2, [rgba(mix(deep, "#07060f", 0.7), 0.85), rgba(deep, 0)]);
    c.fillRect(-30, -30, 60, 32);
    c.restore();
    c.lineWidth = 1.5;
    c.strokeStyle = mix(deep, "#0a0916", 0.45);
    oval(c, ix, iy, rx, ry);
    c.stroke();
    c.fillStyle = linear(c, 0, -24, 0, -8, [rgba(lash, 0.42), rgba(lash, 0)]);
    c.fillRect(-30, -30, 60, 24);
    c.restore();
    // 高光：主光永远在画面左上
    c.save();
    c.scale(side, 1);
    c.fillStyle = "#ffffff";
    const gx = ix * side;
    oval(c, gx - 6.8, -8.5, 5, 6.6, 0.35);
    c.fill();
    c.globalAlpha = 0.92;
    oval(c, gx + 7.2, 10.5, 2.5, 3.1, 0.3);
    c.fill();
    c.globalAlpha = 0.65;
    c.fillStyle = mix(glint, "#ffffff", 0.45);
    oval(c, gx - 1, 17, 7.2, 2.2);
    c.fill();
    oval(c, gx + 5.8, -11, 1.4, 1.7);
    c.fill();
    c.restore();
    // 上睫毛：外侧更粗，尾巴挑出去
    c.fillStyle = lash;
    c.beginPath();
    c.moveTo(-25.5, 9);
    c.bezierCurveTo(-23, -9 * open, -13, -24.5 * open, 4, -25 * open);
    c.bezierCurveTo(20, -25.5 * open, 31, -14 * open, 37, -9);
    c.bezierCurveTo(33, -6.5, 30, -1, 28, 7);
    c.bezierCurveTo(26, -8 * open, 17, -17.4 * open, 4, -17.8 * open);
    c.bezierCurveTo(-9, -18 * open, -20, -7 * open, -25.5, 9);
    c.fill();
    for (const [x, y, dx, dy, w] of [
      [27, -13, 9, -5.5, 4.2],
      [20, -19, 8, -6, 3.4],
      [29, -3, 7, -0.5, 3],
      [-17, -13, -3.6, -3.4, 1.7],
    ])
      stroke(c, [[x, y * open], [x + dx * 0.45, y * open + dy * 0.2], [x + dx, y * open + dy]], w, lash, 2);
    // 双眼皮与下睫毛
    stroke(c, [[-17, -23 * open], [-4, -32 * open], [13, -32 * open], [28, -20 * open]], 1.4, rgba(lash, 0.62));
    stroke(c, [[2, 25.5], [12, 25.5], [21, 19], [26, 8]], 2, rgba(lash, 0.8));
    for (const [x, y, dx, dy] of [[17, 21.5, 4, 4.4], [22, 16, 5, 3], [10, 24.4, 2, 4]])
      stroke(c, [[x, y], [x + dx * 0.5, y + dy * 0.7], [x + dx, y + dy]], 1.6, rgba(lash, 0.75), 2);
    c.restore();
  };

  /** 一绺头发：从 root 到 tip，宽 w，弯 bend；带深浅与发丝。 */
  const lock = (c, [x0, y0], [x1, y1], w, bend, col, r, { tip = 0, strands = 4, edge = 0.5 } = {}) => {
    const mx = (x0 + x1) / 2 + bend;
    const my = (y0 + y1) / 2;
    const path = (k) => {
      const h = (w / 2) * k;
      c.beginPath();
      c.moveTo(x0 - h, y0);
      c.bezierCurveTo(x0 - h * 1.25 + bend * 0.5, y0 + (my - y0) * 0.7, mx - h * 1.05, my + (y1 - my) * 0.35, x1 + tip, y1);
      c.bezierCurveTo(mx + h * 1.0, my + (y1 - my) * 0.28, x0 + h * 1.3 + bend * 0.5, y0 + (my - y0) * 0.6, x0 + h, y0);
      c.closePath();
    };
    path(1);
    c.fillStyle = linear(c, x0, y0, x1, y1, [
      [0, col.root ?? col.dark],
      [0.34, col.base],
      [0.72, mix(col.base, col.light, 0.35)],
      [1, col.tip ?? mix(col.base, col.light, 0.55)],
    ]);
    c.fill();
    c.save();
    c.clip();
    // 背光的一侧
    c.globalAlpha = col.root ? 0.3 : 0.5;
    stroke(c, [[x0 + w * 0.5, y0 + (y1 - y0) * (col.root ? 0.3 : 0)], [mx + w * 0.62, my], [x1 + tip + 2, y1]], w * 0.55, col.dark);
    c.globalAlpha = 1;
    for (let i = 0; i < strands; i++) {
      const o = ((i + 0.5) / strands - 0.5) * w * 0.8 + r.in(-1, 1);
      stroke(
        c,
        [[x0 + o + (x1 - x0) * (col.root ? 0.12 : 0), y0 + (y1 - y0) * (col.root ? 0.24 : 0)], [mx + o * 0.9, my], [x1 + tip + o * 0.16, y1 - r.in(0, 12)]],
        r.in(0.7, 1.9),
        rgba(i % 2 ? col.light : col.dark, r.in(0.25, 0.6)),
      );
    }
    c.restore();
    path(1);
    c.strokeStyle = linear(c, x0, y0, x1, y1, [[0, rgba(col.line, 0)], [0.32, rgba(col.line, 0)], [0.6, rgba(col.line, edge)], [1, rgba(col.line, edge)]]);
    c.lineWidth = 1.1;
    c.stroke();
  };

  /**
   * 半身人像，头的中心在原点，脸宽约 200。返回一层透明底的图，光照在外面再加。
   * o：hair{base,dark,light,line,tip}, eyes{iris,deep,glint}, skin, style, wear, brow, mouth, open, look
   */
  const girl = (c, o, r) => {
    const { hair, skin } = o;
    const style = o.style ?? "long";
    const lash = o.lash ?? mix(hair.dark, "#140f1e", 0.62);
    const skinShade = skin.shade;

    // 后发
    const back = (pts, close) => {
      c.beginPath();
      c.moveTo(...pts[0]);
      for (let i = 1; i < pts.length; i += 3) c.bezierCurveTo(...pts[i], ...pts[i + 1], ...pts[i + 2]);
      if (close) c.closePath();
    };
    const long = style === "long" || style === "wind";
    const wind = style === "wind" ? 120 : 0;
    back(
      long
        ? [[0, -172], [-92, -172], [-146, -104], [-140, -10], [-138, 90], [-158 + wind * 0.6, 190], [-172 + wind, 330], [-40 + wind, 372], [60 + wind, 372], [176 + wind, 330], [156 + wind * 0.6, 190], [138, 90], [140, -10], [146, -104], [92, -172], [0, -172]]
        : [[0, -172], [-92, -172], [-148, -104], [-142, -6], [-142, 60], [-140, 104], [-108, 150], [-50, 168], [50, 168], [108, 150], [140, 104], [142, 60], [142, -6], [148, -104], [92, -172], [0, -172]],
      true,
    );
    c.fillStyle = linear(c, 0, -170, 0, long ? 350 : 170, [mix(hair.base, hair.dark, 0.5), hair.dark, mix(hair.dark, hair.base, 0.3)]);
    c.fill();
    c.save();
    c.clip();
    for (let i = 0; i < 46; i++) {
      const x = r.in(-165, 165);
      const end = x * 1.12 + wind * 0.9;
      stroke(
        c,
        [[x * 0.6, -120], [x, 40], [x * 1.05 + wind * 0.3, 170], [end, 360]],
        r.in(1.4, 6),
        rgba(r() < 0.45 ? hair.light : hair.line, r.in(0.1, 0.34)),
      );
    }
    c.restore();

    // 双马尾 / 马尾
    if (style === "twin")
      for (const s of [-1, 1])
        for (let i = 0; i < 9; i++)
          lock(c, [s * (118 + i * 2.5), -62 + i * 5], [s * r.in(168, 268), r.in(180, 350)], r.in(28, 48), s * r.in(34, 78), hair, r, { strands: 6, tip: s * r.in(-26, 26) });
    // 脖子与肩
    c.fillStyle = linear(c, 0, 96, 0, 200, [skinShade, mix(skinShade, skin.base, 0.55)]);
    c.beginPath();
    c.moveTo(-34, 92);
    c.bezierCurveTo(-33, 140, -40, 168, -96, 186);
    c.lineTo(-120, 330);
    c.lineTo(120, 330);
    c.lineTo(96, 186);
    c.bezierCurveTo(40, 168, 33, 140, 34, 92);
    c.closePath();
    c.fill();
    c.fillStyle = rgba(mix(skinShade, hair.dark, 0.3), 0.5);
    c.beginPath();
    c.moveTo(-34, 96);
    c.quadraticCurveTo(4, 172, 35, 118);
    c.lineTo(34, 92);
    c.closePath();
    c.fill();
    stroke(c, [[-60, 190], [-34, 194], [-12, 204]], 2, rgba(skin.line, 0.5));
    stroke(c, [[60, 190], [34, 194], [12, 204]], 2, rgba(skin.line, 0.5));
    o.wear?.(c, r);

    // 脸
    const face = () => {
      c.beginPath();
      c.moveTo(-97, -46);
      c.bezierCurveTo(-100, 6, -97, 38, -84, 66);
      c.bezierCurveTo(-70, 95, -33, 121, -8, 132);
      c.quadraticCurveTo(0, 136, 8, 132);
      c.bezierCurveTo(33, 121, 70, 95, 84, 66);
      c.bezierCurveTo(97, 38, 100, 6, 97, -46);
      c.bezierCurveTo(94, -140, -94, -140, -97, -46);
      c.closePath();
    };
    // 耳朵
    for (const s of [-1, 1]) {
      c.fillStyle = skinShade;
      oval(c, s * 97, 22, 12, 24, s * -0.15);
      c.fill();
    }
    face();
    c.fillStyle = linear(c, -60, -90, 40, 130, [skin.base, skin.base, mix(skin.base, skinShade, 0.45)]);
    c.fill();
    c.save();
    c.clip();
    // 颧红与脸侧的影
    for (const s of [-1, 1]) {
      c.fillStyle = radial(c, s * 60, 62, 36, [rgba(skin.blush, 0.6), rgba(skin.blush, 0)]);
      c.fillRect(-110, 0, 220, 130);
      for (let i = 0; i < 3; i++)
        stroke(c, [[s * 58 + i * 7 - 9, 66], [s * 58 + i * 7 - 7, 62], [s * 58 + i * 7 - 4, 57]], 1.2, rgba(skin.line, 0.34));
    }
    c.fillStyle = linear(c, 40, 0, 104, 10, [rgba(skinShade, 0), rgba(skinShade, 0.85)]);
    c.fillRect(-110, -150, 220, 290);
    // 刘海落在额头的影
    c.fillStyle = rgba(mix(skinShade, hair.base, 0.24), 0.72);
    c.beginPath();
    c.moveTo(-110, -150);
    c.lineTo(-110, 34);
    c.quadraticCurveTo(-92, 26, -84, -4);
    c.quadraticCurveTo(-68, 14, -60, -6);
    c.quadraticCurveTo(-42, 12, -28, -8);
    c.quadraticCurveTo(-10, 16, 6, -6);
    c.quadraticCurveTo(22, 14, 40, -8);
    c.quadraticCurveTo(58, 12, 74, -4);
    c.quadraticCurveTo(90, 24, 110, 34);
    c.lineTo(110, -150);
    c.fill();
    c.restore();
    face();
    c.strokeStyle = rgba(skin.line, 0.75);
    c.lineWidth = 1.7;
    c.stroke();

    // 五官
    const open = o.open ?? 1;
    for (const s of [-1, 1]) {
      c.save();
      c.translate(s * 45, 27);
      c.scale(1.12, 1.1);
      eye(c, { ...o.eyes, lash, side: s, open, look: o.look ?? 0 });
      c.restore();
      const b = o.brow ?? 0;
      stroke(c, [[s * 20, -22 - b], [s * 40, -32], [s * 58, -32], [s * 76, -20]], 4.2, rgba(mix(hair.dark, skin.line, 0.25), 0.82));
    }
    stroke(c, [[-2.5, 68], [1.5, 73], [4.5, 70]], 2.4, rgba(skin.line, 0.8));
    c.fillStyle = "rgba(255,255,255,.75)";
    oval(c, -3, 62, 1.7, 2.6);
    c.fill();
    if (o.mouth === "open") {
      c.fillStyle = "#a94a55";
      c.beginPath();
      c.moveTo(-13, 91);
      c.quadraticCurveTo(0, 95, 13, 91);
      c.quadraticCurveTo(9, 109, 0, 109);
      c.quadraticCurveTo(-9, 109, -13, 91);
      c.fill();
      c.fillStyle = "#ef9a98";
      oval(c, 0, 106, 6, 3.6);
      c.fill();
    } else {
      stroke(c, [[-14, 93], [-5, 97.5], [5, 97.5], [14, 92.5]], 2.6, mix(skin.line, "#a8404e", 0.4));
      c.fillStyle = rgba("#ffffff", 0.45);
      oval(c, 0, 102.5, 4.4, 1.2);
      c.fill();
      stroke(c, [[-6, 107], [0, 109], [6, 107]], 1.3, rgba(skin.line, 0.5));
    }

    // 前发：先两侧长绺，再刘海，最后盖住发际的几绺
    const sideLen = long || style === "twin" ? 205 : 132;
    for (const s of [-1, 1]) {
      lock(c, [s * 102, -96], [s * 104 + wind * 0.2, sideLen], 42, s * 22, hair, r, { strands: 7, tip: s * -10 + wind * 0.25 });
      lock(c, [s * 92, -104], [s * 80, sideLen * 0.6], 27, s * 23, hair, r, { strands: 5, tip: s * 8 });
      lock(c, [s * 112, -76], [s * 128 + wind * 0.3, sideLen * 0.88], 26, s * 14, hair, r, { strands: 4 });
    }
    // 头顶
    c.beginPath();
    c.moveTo(-128, -34);
    c.bezierCurveTo(-140, -128, -78, -184, 0, -184);
    c.bezierCurveTo(78, -184, 140, -128, 128, -34);
    c.bezierCurveTo(108, -74, 78, -92, 0, -92);
    c.bezierCurveTo(-78, -92, -108, -74, -128, -34);
    c.closePath();
    c.fillStyle = linear(c, 0, -184, 0, -50, [mix(hair.base, hair.light, 0.28), hair.base, mix(hair.base, hair.dark, 0.55)]);
    c.fill();
    c.save();
    c.clip();
    for (let i = 0; i < 40; i++) {
      const x = r.in(-130, 130);
      stroke(c, [[x * 0.1, -186], [x * 0.75, -160], [x * 1.05, -60]], r.in(0.8, 3), rgba(r() < 0.5 ? hair.light : hair.dark, r.in(0.16, 0.5)));
    }
    c.restore();
    const part = o.part ?? -14;
    const fringeHair = { ...hair, root: rgba(hair.base, 0) };
    const fringe = [
      [-88, -6, 40, -20], [-64, 10, 40, -14], [-40, 4, 36, -9], [-17, 20, 36, -4], [8, 8, 36, 5], [32, 16, 38, 9], [58, 4, 40, 14], [84, -2, 42, 20],
    ];
    const order = [0, 7, 1, 6, 2, 5, 4, 3];
    for (const i of order) {
      const [x, y, w, b] = fringe[i];
      const root = [part + (x - part) * 0.4, -172 + Math.abs(x - part) * 0.3];
      lock(c, root, [x + r.in(-5, 5), y + r.in(-7, 7)], w * 1.08, b + (x - part) * 0.22, fringeHair, r, { strands: 6, tip: (o.sweep ?? 6) + r.in(-3, 3) });
    }
    for (const [x, y, w] of [[-52, -14, 13], [20, 0, 12], [70, -18, 13], [-6, -6, 10]])
      lock(c, [part + (x - part) * 0.5, -140], [x, y], w, (x - part) * 0.3, fringeHair, r, { strands: 2, tip: 5 });
    // 天使环：顺着发丝的短亮线排成一圈，边缘参差
    c.save();
    c.globalCompositeOperation = "source-atop";
    for (let i = 0; i < 150; i++) {
      const x = r.in(-122, 122);
      const y = -104 + (x * x) / 230 + r.in(-4, 4);
      const near = 0.55 + 0.45 * Math.sin(x * 0.115 + 1.2);
      const h = (7 + 20 * r() ** 2) * near;
      const lean = (x - part) * 0.0022;
      stroke(c, [[x - h * lean * 2, y - h], [x, y], [x + h * lean * 2.4, y + h * 0.9]], r.in(1.2, 4.6), rgba(mix(hair.light, "#ffffff", 0.4), r.in(0.16, 0.6) * near));
    }
    c.restore();
    // 飞起来的细发：贴着轮廓往下，尾巴略往外
    for (let i = 0; i < 12; i++) {
      const s = r() < 0.5 ? -1 : 1;
      const y = r.in(-60, 90);
      const x = s * 134;
      stroke(c, [[x, y], [x + s * r.in(4, 12), y + r.in(30, 50)], [x + s * r.in(4, 16) + wind * 0.2, y + r.in(70, 100)], [x + s * r.in(12, 34) + wind * 0.4, y + r.in(110, 160)]], r.in(0.9, 2), rgba(hair.base, 0.8));
    }
    o.extra?.(c, r);
  };

  /** 远处的小人，背对着看。(x, y) 是脚底，h 是身高。 */
  const figure = (c, x, y, h, { hair = "#1c1a33", top = "#e8e4ee", skirt = "#2b3566", skin = "#e8c3b5", leg, long = true, rim, rimSide = 1, blow = 0, sit = false }) => {
    const l = layer(h * 1.6, h * 1.3);
    const u = h / 100;
    l.translate(h * 0.8, h * 1.15);
    l.scale(u, u);
    const legs = sit ? 0 : 38;
    l.translate(0, sit ? 38 : 0);
    if (!sit)
      for (const s of [-1, 1]) {
        l.fillStyle = skin;
        poly(l, [[s * 1, -42], [s * 6.6, -42], [s * 5.2, -18], [s * 4.8, -4], [s * 1.4, -4], [s * 1.6, -18]]);
        l.fill();
        l.fillStyle = leg ?? "#1b1a2e";
        poly(l, [[s * 1.3, -19], [s * 5.4, -19], [s * 5, -3], [s * 6, 0], [s * 1, 0]]);
        l.fill();
      }
    l.fillStyle = skirt;
    l.beginPath();
    l.moveTo(-7, -56);
    l.lineTo(7, -56);
    l.quadraticCurveTo(12 + blow * 0.4, -44, 14.5 + blow, -34);
    l.quadraticCurveTo(0, -30, -13.5 + blow * 0.3, -34);
    l.quadraticCurveTo(-11, -46, -7, -56);
    l.fill();
    l.strokeStyle = "rgba(0,0,0,.25)";
    l.lineWidth = 0.7;
    for (const k of [-7, -2.5, 2.5, 7]) {
      l.beginPath();
      l.moveTo(k * 0.7, -54);
      l.lineTo(k * 1.35 + blow * 0.6, -33);
      l.stroke();
    }
    l.fillStyle = top;
    l.beginPath();
    l.moveTo(-9, -79);
    l.quadraticCurveTo(0, -83, 9, -79);
    l.quadraticCurveTo(13, -70, 13.5, -52);
    l.lineTo(9.8, -51);
    l.lineTo(8, -66);
    l.lineTo(7.6, -54);
    l.lineTo(-7.6, -54);
    l.lineTo(-8, -66);
    l.lineTo(-9.8, -51);
    l.lineTo(-13.5, -52);
    l.quadraticCurveTo(-13, -70, -9, -79);
    l.fill();
    l.fillStyle = skin;
    l.fillRect(-2, -84, 4, 6);
    l.fillStyle = hair;
    oval(l, 0, -91, 8.6, 9.4);
    l.fill();
    l.beginPath();
    l.moveTo(-8.4, -93);
    if (long) {
      l.bezierCurveTo(-11, -78, -10 + blow * 0.4, -66, -9 + blow * 0.9, -56);
      l.quadraticCurveTo(-2 + blow, -60, 1 + blow, -54);
      l.quadraticCurveTo(5 + blow, -59, 9 + blow * 0.9, -57);
      l.bezierCurveTo(11 + blow * 0.4, -68, 10.6, -80, 8.4, -93);
    } else {
      l.bezierCurveTo(-11, -84, -10, -80, -8, -78);
      l.quadraticCurveTo(0, -75, 8, -78);
      l.bezierCurveTo(10, -80, 11, -84, 8.4, -93);
    }
    l.fill();
    if (rim) {
      const m = layer(l.canvas.width, l.canvas.height);
      m.drawImage(l.canvas, 0, 0);
      m.globalCompositeOperation = "destination-out";
      m.drawImage(l.canvas, -rimSide * h * 0.022, h * 0.006);
      m.globalCompositeOperation = "source-in";
      m.fillStyle = rim;
      m.fillRect(0, 0, m.canvas.width, m.canvas.height);
      l.setTransform(1, 0, 0, 1, 0, 0);
      l.globalCompositeOperation = "source-atop";
      l.drawImage(m.canvas, 0, 0);
    }
    c.drawImage(l.canvas, x - h * 0.8, y - h * 1.15 - (sit ? legs * u * 0 : 0));
  };

  const SKIN = {
    fair: { base: "#fdeae0", shade: "#e9b9b2", line: "#8a4a4c", blush: "#f39a94" },
    night: { base: "#f3dfe2", shade: "#a792bd", line: "#4c3560", blush: "#dc8f9f" },
    warm: { base: "#ffe3cd", shade: "#e2a186", line: "#8a4436", blush: "#f08d72" },
  };

  /** 把人物放进画面：place 里定位，光照只落在人物上。 */
  const cast = (c, W, H, place, o, r, light) => {
    const l = layer(W, H);
    l.save();
    place(l);
    girl(l, o, r);
    l.restore();
    if (light) {
      // 边缘光：人物的剪影错开一点减掉自己，只剩一道边
      const mask = layer(W, H);
      mask.drawImage(l.canvas, 0, 0);
      mask.globalCompositeOperation = "destination-out";
      mask.filter = `blur(${light.soft ?? 5}px)`;
      mask.drawImage(l.canvas, light.dx, light.dy);
      mask.filter = "none";
      mask.globalCompositeOperation = "source-in";
      mask.fillStyle = light.rim;
      mask.fillRect(0, 0, W, H);
      // 画边上错开的那一条不是轮廓，去掉
      const pad = (light.soft ?? 5) * 2;
      mask.clearRect(light.dx < 0 ? W + light.dx - pad : 0, 0, Math.abs(light.dx) + pad, H);
      mask.clearRect(0, 0, W, light.dy + pad);
      l.globalCompositeOperation = "source-atop";
      if (light.wash) {
        l.save();
        l.globalCompositeOperation = "source-atop";
        l.fillStyle = light.wash(l);
        l.fillRect(0, 0, W, H);
        l.restore();
      }
      l.globalAlpha = light.power ?? 0.9;
      l.drawImage(mask.canvas, 0, 0);
      l.globalAlpha = 1;
      l.globalCompositeOperation = "source-over";
    }
    c.drawImage(l.canvas, 0, 0);
  };

  window.Paint = { TAU, rng, rgb, rgba, mix, layer, linear, radial, glow, oval, poly, stroke, bloom, grain, vignette, starsky, cloud, wisps, bokeh, skyline, reflect, leaves, eye, lock, girl, cast, figure, SKIN };
})();
