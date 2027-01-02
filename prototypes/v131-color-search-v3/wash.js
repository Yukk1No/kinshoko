// 颜料。色谱、墨阶、常用色、托盘和取色卡里的每一块颜色都从这里画出来：同一种纸纹，同一种积在边上的颜料。
// 看见什么颜色，点下去就是什么颜色：`washColor` 既画色谱，也回答指针底下是什么；纹理只在它上下轻轻起伏。
(() => {
  const { lch, maxC, hexOf } = window.Lib;
  const { clamp } = window.App;
  const rad = Math.PI / 180;
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const bump = (v, w) => Math.exp(-(v * v) / (w * w));

  // ---- 噪声：每次打开都是同一份纹路
  const PERM = new Uint8Array(512);
  { let s = 20261228; const p = Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i; i--) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const j = (s >>> 8) % (i + 1); [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
  const GX = Float32Array.from({ length: 256 }, (_, i) => Math.cos((i / 128) * Math.PI));
  const GY = Float32Array.from({ length: 256 }, (_, i) => Math.sin((i / 128) * Math.PI));
  const noise = (x, y) => {
    const [xi, yi] = [Math.floor(x), Math.floor(y)];
    const [fx, fy, X, Y] = [x - xi, y - yi, xi & 255, yi & 255];
    const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
    const g = (dx, dy) => { const k = PERM[PERM[(X + dx) & 255] + ((Y + dy) & 255)]; return GX[k] * (fx - dx) + GY[k] * (fy - dy); };
    return mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v) * 1.5;
  };
  const fbm = (x, y) => noise(x, y) * 0.62 + noise(x * 2.03 + 17.3, y * 2.03 + 9.1) * 0.38;
  /** 纸纹：颜料沉在窝里。两张色谱、所有色样用同一份。 */
  const tooth = (x, y) => { const [a, b] = [x * 0.82 + y * 0.57, y * 0.82 - x * 0.57]; return fbm(a * 0.42, b * 0.42) * 0.7 + noise(a * 1.15 + 40, b * 1.15) * 0.3; };

  const GAMMA = Uint8ClampedArray.from({ length: 4097 }, (_, i) => { const v = i / 4096; return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255); });
  const byte = (v) => GAMMA[Math.round(clamp(v, 0, 1) * 4096)];
  const put = (out, at, L, a, b, alpha) => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    out[at] = byte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
    out[at + 1] = byte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
    out[at + 2] = byte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
    out[at + 3] = Math.round(clamp(alpha, 0, 1) * 255);
  };
  const labOf = (hex) => { const { L, C, h } = lch(hex); return [L, C * Math.cos(h * rad), C * Math.sin(h * rad)]; };
  const hexIn = (rgb) => `#${rgb.match(/[\d.]+/g).slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, "0")).join("")}`;
  /** 这块画布底下是什么纸。写在 color 上的 --ground 由样式给。 */
  const paperOf = (el) => { const i = document.createElement("i"); i.style.color = "var(--ground, var(--sheet-main))"; el.append(i); const c = hexIn(getComputedStyle(i).color); i.remove(); return c; };
  const scale = () => Math.max(2, window.devicePixelRatio || 1);

  // ---------------------------------------------------------------- 色谱上每一处是什么颜色
  const H0 = 335; // 从紫红处断开，常用的几种都离两头远
  /** 两笔各从多浅到多深。更深的颜色落在最下面，三档的范围照样够得着；不画到发黑，纸上才透气。 */
  const SPAN = { vivid: [0.92, 0.38], muted: [0.9, 0.42] };
  const xOf = (h) => ((h - H0 + 360) % 360) / 360;
  const hAt = (x) => (H0 + x * 360) % 360;
  const yOf = (L, lane) => clamp((SPAN[lane][0] - L) / (SPAN[lane][0] - SPAN[lane][1]), 0, 1);
  const LAt = (y, lane) => mix(...SPAN[lane], clamp(y, 0, 1));
  const MUTE = 0.046;
  /** 鲜艳那一笔也只用颜料调得出的鲜艳：再高就是屏幕才有的荧光色。找图只看色相和深浅，收下来不影响找到什么。 */
  const VIVID = 0.116;
  const LEAST = 0.074; // 再淡就会被当成灰调
  /** 越浅的地方水越多，鲜艳也跟着收。青绿一带同样的鲜艳看着最像荧光，再收一点。 */
  const vividC = (L, h) => Math.min(Math.max(LEAST + 0.002, mix(VIVID, 0.082, smooth(0.66, 0.9, L)) * (1 - 0.13 * bump(h - 178, 46))), maxC(L, h) * 0.92);
  /** 每种色相各有一段调得出鲜艳颜色的深浅；到头了就停在那里，免得点在鲜艳里却得到灰调。 */
  const ENDS = Array.from({ length: 361 }, (_, h) => {
    const ok = (L) => vividC(L, h) >= LEAST;
    let [lo, hi] = [0.62, 0.62];
    while (lo > SPAN.vivid[1] && ok(lo - 0.005)) lo -= 0.005;
    while (hi < SPAN.vivid[0] && ok(hi + 0.005)) hi += 0.005;
    return [lo, hi];
  });
  const endsAt = (h) => { const [i, f] = [Math.floor(h), h % 1]; return [0, 1].map((k) => mix(ENDS[i][k], ENDS[i + 1][k], f)); };
  /** 色谱上的一点：[明度, 鲜艳, 色相]。lane 是 vivid 或 muted，x、y 都从 0 到 1。 */
  const washColor = (lane, x, y) => {
    const h = hAt(clamp(x, 0, 0.9999));
    if (lane === "muted") return [LAt(y, lane), MUTE, h];
    const [lo, hi] = endsAt(h);
    const L = clamp(LAt(y, lane), lo, hi);
    return [L, vividC(L, h), h];
  };
  const washHex = (...at) => hexOf(...washColor(...at));
  /** 按明度和色相反查，方向键挪动时用。 */
  const washAt = (lane, L, h) => washHex(lane, xOf(h), yOf(L, lane));

  const GREYS = Array.from({ length: 10 }, (_, s) => hexOf((s * 10 + 5 + 16) / 116, 0.004, 90));
  GREYS[9] = "#faf8f3";
  GREYS[0] = "#17161d";

  // ---------------------------------------------------------------- 一幅画两张：颜料足的一张，加水冲淡的一张
  const BLEED = 4; // 笔触的毛边伸到量出来的格子外面一点
  /** 冲淡：明度往纸靠，色相留着，和详情色卡退淡其余颜色是同一个办法。 */
  const thinner = (night) => ({ L: night ? 0.58 : 0.6, C: night ? 0.44 : 0.36 });
  const sheet = (w, h, draw) => {
    const k = scale();
    const [W, H] = [Math.round((w + BLEED * 2) * k), Math.round((h + BLEED * 2) * k)];
    const both = [0, 1].map(() => new ImageData(W, H));
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) draw((i + 0.5) / k - BLEED, (j + 0.5) / k - BLEED, (j * W + i) * 4, both[0].data, both[1].data);
    return both.map((img) => { const c = document.createElement("canvas"); c.width = W; c.height = H; c.getContext("2d").putImageData(img, 0, 0); return c; });
  };
  /** 一笔的边：离边多远（里面是正的）。四条边各走各的，不是尺子裁的。 */
  const edgeOf = (x, y, w, h, seed, r = 7, rough = 1) => {
    const top = noise(x * 0.021 + seed, 3.1) * 1.9 + noise(x * 0.09 + seed, 8.7) * 0.9;
    const bottom = noise(x * 0.019 + seed + 60, 5.3) * 2.1 + noise(x * 0.1 + seed, 14.7) * 0.9;
    const left = noise(y * 0.06 + seed, 21.3) * 2.2;
    const right = noise(y * 0.07 + seed, 27.9) * 2.4;
    const [x0, x1, y0, y1] = [-1 + left * rough, w + 1 - right * rough, -0.4 + top * rough, h + 0.4 - bottom * rough];
    const dx = Math.max(x0 + r - x, x - (x1 - r), 0);
    const dy = Math.max(y0 + r - y, y - (y1 - r), 0);
    const inner = Math.min(x - x0, x1 - x, y - y0, y1 - y);
    return (dx && dy ? r - Math.hypot(dx, dy) : inner) + noise(x * 0.33 + seed, y * 0.33) * 0.7 * rough;
  };
  const cache = new Map();
  const keep = (key, make) => { let v = cache.get(key); if (!v) { if (cache.size > 160) cache.clear(); cache.set(key, (v = make())); } return v; };

  /** 山形：库里这种颜色的图越多，山越高。先抹平，再当成一道淡彩远山来画：脊线积着颜料，往下化进雾里。 */
  const ridgeOf = (list, most, round) => {
    const n = list.length;
    const at = (i) => (round ? list[(i + n) % n] : (list[clamp(i, 0, n - 1)] ?? 0));
    const soft = list.map((_, i) => (at(i - 1) + at(i) * 2 + at(i + 1)) / 4);
    const pick = (i) => (round ? soft[(i + n) % n] : soft[clamp(i, 0, n - 1)]);
    return (x) => {
      const p = clamp(x, 0, 1) * n - 0.5;
      const i = Math.floor(p);
      const f = p - i;
      const [a, b, c, d] = [pick(i - 1), pick(i), pick(i + 1), pick(i + 2)];
      return Math.max(0, b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))) / most;
    };
  };

  /** 整块色谱：上面是山，中间鲜艳一笔，下面灰调一笔。lanes 是量出来的 { ridge, vivid, muted }，各是 [上边, 高]。 */
  const spectrum = (w, h, lanes, counts, night, paper) => keep(`hue/${w}/${h}/${Object.values(lanes)}/${counts.key}/${night}/${scale()}`, () => {
    const P = labOf(paper);
    const t = thinner(night);
    const high = ridgeOf(counts.hue, counts.most, true);
    const [ry, rh] = lanes.ridge;
    // 每一列的色相、山高只算一次
    const cols = new Map();
    const column = (x) => {
      const key = Math.round(x * 4);
      let c = cols.get(key);
      if (!c) {
        const u = clamp(x / w, 0, 0.9999);
        const hue = hAt(u) * rad;
        const v = high(u);
        cols.set(key, (c = { u, cos: Math.cos(hue), sin: Math.sin(hue), low: smooth(0.012, 0.07, v), top: v < 0.012 ? null : ry + rh - (2.5 + v * (rh - 4)) + noise(x * 0.16, 77) * 0.7 }));
      }
      return c;
    };
    const table = new Map();
    const at = (lane, u, y) => {
      const key = (lane === "vivid" ? 0 : 4e6) + Math.round(u * 720) * 256 + Math.round(clamp(y, 0, 1) * 200);
      let v = table.get(key);
      if (!v) table.set(key, (v = washColor(lane, Math.round(u * 720) / 720, Math.round(clamp(y, 0, 1) * 200) / 200)));
      return v;
    };
    return sheet(w, h, (x, y, i, full, thin) => {
      const c = column(x);
      if (y < ry + rh + 0.5) {
        if (c.top === null || x < 0 || x > w) return;
        const d = y - c.top;
        if (d < -1) return;
        const cover = clamp(d * 1.6 + 0.6, 0, 1);
        const down = clamp(d / Math.max(6, ry + rh - c.top), 0, 1);
        // 脊线最浓，山脚化开
        const ink = cover * (bump(d - 0.7, 1.1) * 0.34 + mix(0.64, 0.02, down ** 0.9) + tooth(x, y) * 0.12);
        const ends = Math.min(1, x / 6, (w - x) / 6) * c.low;
        const L = night ? 0.72 : 0.72 - bump(d - 0.7, 1.2) * 0.06;
        const C = night ? 0.088 : 0.1;
        put(full, i, L, C * c.cos, C * c.sin, ink * ends);
        put(thin, i, mix(L, P[0], 0.25), C * 0.6 * c.cos, C * 0.6 * c.sin, ink * ends * (night ? 0.42 : 0.46));
        return;
      }
      for (const [k, name] of ["vivid", "muted"].entries()) {
        const [ly, lh] = lanes[name];
        if (y < ly - BLEED || y > ly + lh + BLEED) continue;
        const d = edgeOf(x, y - ly, w, lh, 11 + k * 37);
        const cover = clamp(d * scale() * 0.8 + 0.5, 0, 1);
        if (cover <= 0) continue;
        const [L, C] = at(name, c.u, (y - ly) / lh);
        // 笔走过的浓淡：横着的长笔毛、水团、纸窝里的颗粒，再加积在边上的一圈
        const hair = noise(x * 0.012 + k * 9, y * 0.62 + 5) * 0.55 + noise(x * 0.03, y * 1.4 + 31) * 0.3;
        const cloud = fbm(x * 0.018 + 60 + k * 20, y * 0.05 + 4);
        const grain = tooth(x, y);
        const pool = bump(d - 0.9, 0.9) * 0.9 + bump(d - 1.8, 2.4) * 0.3;
        const D = (hair * 0.5 + cloud * 0.95 + grain * 0.62) * 0.036 + pool * 0.055;
        const l = L - (night && L < 0.42 ? -D * 0.8 : D);
        const rich = 1 + clamp(D, -0.04, 0.06) * 1.6;
        put(full, i, l, C * rich * c.cos, C * rich * c.sin, cover);
        const tl = mix(l, P[0], t.L) - pool * (night ? -0.02 : 0.03);
        put(thin, i, tl, C * t.C * c.cos + P[1] * 0.4, C * t.C * c.sin + P[2] * 0.4, cover);
      }
    });
  });

  /** 墨分十色：从纸白到墨黑，一笔里十段，后一段压着前一段。 */
  const inks = (w, h, lanes, counts, night, paper) => keep(`grey/${w}/${h}/${Object.values(lanes)}/${counts.key}/${night}/${scale()}`, () => {
    const P = labOf(paper);
    const t = thinner(night);
    const tones = GREYS.map(labOf).reverse();
    const [ry, rh] = lanes.ridge;
    const [ly, lh] = lanes.steps;
    const most = counts.most;
    const list = [...counts.grey].reverse();
    const cell = w / 10;
    const high = ridgeOf(list, most, false);
    return sheet(w, h, (x, y, i, full, thin) => {
      if (y < ry + rh + 0.5) {
        const v = high(x / w);
        if (v < 0.012 || x < 0 || x > w) return;
        const top = ry + rh - (2.5 + v * (rh - 4)) + noise(x * 0.16, 90) * 0.7;
        const d = y - top;
        if (d < -1) return;
        const down = clamp(d / Math.max(6, ry + rh - top), 0, 1);
        const ink = clamp(d * 1.6 + 0.6, 0, 1) * (bump(d - 0.7, 1.1) * 0.34 + mix(0.5, 0.02, down ** 0.9) + tooth(x, y) * 0.12) * Math.min(1, x / 4, (w - x) / 4) * smooth(0.012, 0.07, v);
        const L = night ? 0.74 : 0.52;
        put(full, i, L, 0.006, -0.016, ink);
        put(thin, i, L, 0.006, -0.016, ink * 0.42);
        return;
      }
      const d = edgeOf(x, y - ly, w, lh, 91, 6);
      const cover = clamp(d * scale() * 0.8 + 0.5, 0, 1);
      if (cover <= 0) return;
      // 每段的接缝略微弯，压着的那一线深一层
      const bend = noise(y * 0.05, 5.5) * 0.9 + noise(y * 0.3, 44) * 0.35;
      const p = clamp((x + bend) / cell, 0, 9.999);
      const s = Math.floor(p);
      const f = (p - s) * cell;
      const [L, a, b] = tones[s];
      const near = 1 - smooth(0.02, 0.24, Math.abs(L - P[0]));
      const lap = s ? bump(f - 0.5, 0.8) : 0;
      const pool = bump(d - 0.9, 0.9) + bump(d - 1.8, 2.2) * 0.35;
      const up = night && L < 0.5 ? -1 : 1; // 夜里的墨压在深纸上，堆厚的地方反光
      const D = ((noise(x * 0.5 + s * 7, y * 0.02) * 0.5 + tooth(x, y) * 0.6) * 0.03 * (1 + near * 0.6) + lap * (0.035 + near * 0.03) + pool * (0.05 + near * 0.1)) * up;
      const l = L - D + (L < 0.25 ? 0.03 : 0);
      put(full, i, l, a + near * pool * 0.004, b - near * pool * 0.012, cover);
      put(thin, i, mix(l, P[0], t.L - 0.02) - near * pool * 0.03 * up, mix(a, P[1], 0.6), mix(b, P[2], 0.6), cover);
    });
  });

  /** 手画的一圈：四条边各自轻轻起伏，不到一像素，点和找的范围照旧按直边算。 */
  const loop = (c, { x, y, w, h }, k, seed) => {
    const r = Math.min(5, w / 2, h / 2);
    const wob = (t, side) => noise(t * 0.07 + seed, side * 9.7) * 1.1;
    const pts = [];
    const [x1, y1] = [x + w, y + h];
    for (let t = x + r; t < x1 - r; t += 5) pts.push([t, y + wob(t, 1)]);
    pts.push([x1 - r, y + wob(x1 - r, 1)], [x1 - r * 0.28, y + r * 0.28], [x1 + wob(y + r, 2), y + r]);
    for (let t = y + r + 5; t < y1 - r; t += 5) pts.push([x1 + wob(t, 2), t]);
    pts.push([x1 + wob(y1 - r, 2), y1 - r], [x1 - r * 0.28, y1 - r * 0.28], [x1 - r, y1 + wob(x1 - r, 3)]);
    for (let t = x1 - r - 5; t > x + r; t -= 5) pts.push([t, y1 + wob(t, 3)]);
    pts.push([x + r, y1 + wob(x + r, 3)], [x + r * 0.28, y1 - r * 0.28], [x + wob(y1 - r, 4), y1 - r]);
    for (let t = y1 - r - 5; t > y + r; t -= 5) pts.push([x + wob(t, 4), t]);
    pts.push([x + wob(y + r, 4), y + r], [x + r * 0.28, y + r * 0.28]);
    const p = pts.map(([a, b]) => [(a + BLEED) * k, (b + BLEED) * k]);
    const mid = (i) => { const [a, b] = [p[i % p.length], p[(i + 1) % p.length]]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
    c.beginPath();
    c.moveTo(...mid(p.length - 1));
    p.forEach((q, i) => c.quadraticCurveTo(...q, ...mid(i)));
    c.closePath();
  };
  /**
   * 把一张色谱合出来：整张先铺冲淡的，框住的地方是足料的颜色，颜料沿着框边积一圈。
   * wet 从 0 到 1，是框外还剩几分颜料；没有选颜色时整张都是足料的。
   * windows 各是 { x, y, w, h, kind }：ridge 是山的一段，on 是正在微调的，ghost 是还没点下去的，detent 是另外两档。
   */
  const compose = (canvas, [full, thin], windows, wet, night) => {
    if (canvas.width !== full.width || canvas.height !== full.height) { canvas.width = full.width; canvas.height = full.height; }
    const c = canvas.getContext("2d");
    const k = scale();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(wet >= 1 ? full : thin, 0, 0);
    if (wet > 0 && wet < 1) { c.globalAlpha = wet; c.drawImage(full, 0, 0); c.globalAlpha = 1; }
    // 山的一段两头化开，不是一刀切下来的
    for (const { x, y, w, h } of windows.filter((o) => o.kind === "ridge")) {
      const F = 7;
      for (let i = 0; i < w * k; i++) {
        const at = i / k;
        c.globalAlpha = smooth(0, F, Math.min(x > 0 ? at : F, x + w < canvas.width / k - BLEED * 2 ? w - at : F));
        const sx = Math.round((x + BLEED) * k) + i;
        if (sx < 0 || sx >= full.width || c.globalAlpha <= 0) continue;
        c.drawImage(full, sx, (y + BLEED) * k, 1, h * k, sx, (y + BLEED) * k, 1, h * k);
      }
      c.globalAlpha = 1;
    }
    const ink = night ? "244, 236, 220" : "43, 39, 71";
    // 跨过两头的框停在颜料的边上，不伸到纸外面
    c.save();
    c.beginPath();
    c.rect((BLEED + 0.5) * k, 0, canvas.width - (BLEED * 2 + 1) * k, canvas.height);
    c.clip();
    for (const o of windows) {
      if (o.kind === "ridge" || o.kind === "detent") continue;
      c.save();
      loop(c, o, k, o.seed ?? 1);
      c.clip();
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.drawImage(full, 0, 0);
      c.restore();
    }
    for (const o of windows) {
      if (o.kind === "ridge") continue;
      loop(c, o, k, o.seed ?? 1);
      if (o.kind === "ghost" || o.kind === "detent") {
        c.setLineDash([3.2 * k, 2.8 * k]);
        c.lineWidth = 1 * k;
        c.strokeStyle = `rgba(${ink}, ${o.kind === "ghost" ? 0.78 : 0.5})`;
        c.stroke();
        c.setLineDash([]);
        continue;
      }
      // 颜料积在边上：用它自己的颜色再叠一层，日间更深，夜间更亮。只有正在微调的那一种外面是实墨
      c.save();
      c.globalCompositeOperation = night ? "screen" : "multiply";
      c.strokeStyle = c.createPattern(full, "no-repeat");
      c.lineWidth = 3 * k;
      c.globalAlpha = night ? 0.22 : 0.4;
      c.stroke();
      c.lineWidth = 1.2 * k;
      c.globalAlpha = night ? 0.5 : 0.9;
      c.stroke();
      c.restore();
      if (o.kind !== "on") continue;
      c.lineWidth = 1.5 * k;
      c.strokeStyle = `rgba(${ink}, 0.88)`;
      c.stroke();
    }
    c.restore();
  };

  /** 一小块色样：短短一笔。贴近纸色的靠积在边上的颜料认出来，不描边。 */
  const dab = (canvas, hex, w, h, { seed = 1, rough = 1, r = h * 0.3 } = {}) => {
    const paper = paperOf(canvas.parentElement);
    const night = document.documentElement.dataset.theme === "dark";
    const [img] = keep(`dab/${hex}/${w}/${h}/${seed}/${rough}/${paper}/${scale()}`, () => {
      const [L, a, b] = labOf(hex);
      const P = labOf(paper);
      const near = 1 - smooth(0.06, 0.26, Math.hypot(L - P[0], (a - P[1]) * 1.6, (b - P[2]) * 1.6));
      const C = Math.hypot(a, b);
      const up = L < 0.4 && night ? -1 : 1;
      const small = clamp(h / 22, 0.55, 1);
      return sheet(w, h, (x, y, i, full) => {
        const lean = (y / h - 0.5) * -h * 0.1; // 笔锋略斜
        const d = edgeOf(x + lean, y, w, h, seed * 13.7, r, rough * small * 0.62) - 0.6;
        const cover = clamp(d * scale() * 0.8 + 0.5, 0, 1);
        if (cover <= 0) return;
        const hair = noise(x * 0.02 + seed, y * 0.7) * 0.5;
        const cloud = fbm(x * 0.05 + seed * 3, y * 0.09);
        const pool = bump(d - 0.8, 0.8) + bump(d - 1.8, 2) * 0.35;
        const D = (hair + cloud + tooth(x, y) * 0.7) * 0.03 + pool * (0.042 + near * 0.11);
        const l = L - D * up + (L < 0.25 ? 0.025 : 0);
        const rich = 1 + clamp(D, -0.04, 0.08) * (C > 0.02 ? 1.8 : 0);
        const cool = near * pool * (L > 0.8 ? 1 : 0);
        put(full, i, l, a * rich + cool * 0.006, b * rich - cool * 0.014, cover);
      });
    });
    canvas.width = img.width;
    canvas.height = img.height;
    Object.assign(canvas.style, { left: `${-BLEED}px`, top: `${-BLEED}px`, width: `${w + BLEED * 2}px`, height: `${h + BLEED * 2}px` });
    canvas.getContext("2d").drawImage(img, 0, 0);
  };
  /** 页面里写一个 <i class="dab" data-hex data-size="宽,高">，画完页面再一起上色。宽写 0 时占满。 */
  const dabTag = (hex, w, h, cls = "", more = "") => `<i class="dab ${cls}" data-hex="${hex}" data-size="${w},${h}" ${more} style="${w ? `width:${w}px;` : ""}height:${h}px" aria-hidden="true"></i>`;
  const dabs = (root = document) => {
    for (const el of root.querySelectorAll(".dab[data-hex]")) {
      const [w, h] = el.dataset.size.split(",").map(Number);
      const W = Math.round(w || el.clientWidth);
      if (!W) continue;
      let canvas = el.firstChild;
      if (!canvas) el.append((canvas = document.createElement("canvas")));
      const seed = [...el.dataset.hex].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) % 97, 7) + 1;
      dab(canvas, el.dataset.hex, W, h, { seed, rough: +(el.dataset.rough ?? 1), r: el.dataset.r ? +el.dataset.r : undefined });
    }
  };

  window.Wash = { BLEED, GREYS, xOf, yOf, hAt, washHex, washAt, spectrum, inks, compose, dabTag, dabs, paperOf, scale };
})();
