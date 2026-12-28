// 每一张样图的构图。w、h 是像素，seed 固定，重画出来一模一样。
(() => {
  const { rng, rgba, mix, layer, linear, radial, glow, oval, poly, stroke, bloom, grain, vignette, starsky, cloud, wisps, bokeh, skyline, reflect, leaves, cast, figure, SKIN } = window.Paint;
  const S = {};
  const finish = (c, W, H, r, { b = 22, ba = 0.45, v = "#1a1c38", va = 0.45, g = 6, floor } = {}) => {
    if (ba) bloom(c, W, H, b, ba, floor);
    if (va) vignette(c, W, H, v, va);
    grain(c, W, H, g, r);
  };
  const fill = (c, W, H, style) => {
    c.fillStyle = style;
    c.fillRect(0, 0, W, H);
  };

  // ------------------------------------------------------------ 夜景：暖黄与蓝

  S["night-station"] = { w: 1280, h: 900, seed: 3, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.7, ["#0a1130", "#173064", "#2c5590", "#5a7bb0"]));
    starsky(c, W, H * 0.4, r, 130);
    skyline(c, W, H * 0.56, r, { face: "#16274f", haze: "#26457c", lit: ["#ffcf7a", "#ffe3a8", "#9fd0ff"], minH: 50, maxH: 190, minW: 34, maxW: 90, chance: 0.22, win: 5 });
    // 列车
    const ty = H * 0.385;
    c.fillStyle = linear(c, 0, ty, 0, ty + 215, ["#d7dde9", "#9fb0cd", "#4c6393", "#22345f"]);
    c.fillRect(0, ty, W, 215);
    c.fillStyle = "#e58b3a";
    c.fillRect(0, ty + 148, W, 9);
    for (let x = -60; x < W; x += 226) {
      for (const [dx, w] of [[16, 84], [110, 84]]) {
        c.fillStyle = linear(c, 0, ty + 34, 0, ty + 128, ["#fff3cf", "#ffd98a", "#f8b354"]);
        c.beginPath(); c.roundRect(x + dx, ty + 34, w, 92, 9); c.fill();
        c.fillStyle = "rgba(120,62,30,.42)";
        for (let k = 0; k < 2; k++) if (r() < 0.62) { const px = x + dx + r.in(14, w - 16); oval(c, px, ty + 88, 10, 12); c.fill(); c.fillRect(px - 15, ty + 99, 30, 27); }
        c.strokeStyle = "rgba(40,52,92,.8)"; c.lineWidth = 4; c.beginPath(); c.roundRect(x + dx, ty + 34, w, 92, 9); c.stroke();
      }
      c.fillStyle = "rgba(24,36,72,.55)"; c.fillRect(x + 208, ty + 6, 3, 206);
    }
    // 站台
    const py = ty + 215;
    c.fillStyle = linear(c, 0, py, 0, H, ["#2a3c68", "#1b2850", "#0f1734"]);
    c.fillRect(0, py, W, H - py);
    reflect(c, W, H, py + 8, r, { wobble: 9, dim: 0.42, rows: 2 });
    c.fillStyle = "#f0b23f";
    for (let x = -20; x < W; x += 46) { poly(c, [[x, py + 38], [x + 36, py + 38], [x + 34, py + 52], [x - 3, py + 52]]); c.fill(); }
    // 顶棚与灯
    c.fillStyle = "#0b1024"; poly(c, [[0, 0], [W, 0], [W, 92], [0, 46]]); c.fill();
    for (const x of [170, 560, 960]) { c.fillStyle = "#fff6dc"; poly(c, [[x, 50 + x * 0.036], [x + 170, 56 + x * 0.036], [x + 170, 66 + x * 0.036], [x, 60 + x * 0.036]]); c.fill(); glow(c, x + 85, 62 + x * 0.036, 330, "#ffdc9c", 0.5); }
    for (const x of [92, 1130]) { c.fillStyle = linear(c, x, 0, x + 26, 0, ["#0c1228", "#3b4b7a", "#0c1228"]); c.fillRect(x, 40, 26, H * 0.72); }
    glow(c, W * 0.5, ty + 80, 620, "#ffb14f", 0.32);
    figure(c, W * 0.41, H * 0.955, 418, { hair: "#141a3a", top: "#e4e8f4", skirt: "#223365", rim: "#ffd694", rimSide: 1, blow: 5 });
    finish(c, W, H, r, { ba: 0.6 });
  } };

  S["night-lantern"] = { w: 940, h: 1300, seed: 21, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H, ["#0d1a44", "#1f3f7e", "#4a6da6", "#8a7a98", "#2c2440"]));
    starsky(c, W, H * 0.34, r, 90);
    glow(c, W * 0.5, H * 0.46, 480, "#ffb765", 0.75);
    // 鸟居
    const tori = (x, y, k, col) => { c.fillStyle = col; c.fillRect(x - 118 * k, y - 290 * k, 24 * k, 290 * k); c.fillRect(x + 94 * k, y - 290 * k, 24 * k, 290 * k); c.fillRect(x - 146 * k, y - 246 * k, 292 * k, 17 * k); c.beginPath(); c.moveTo(x - 182 * k, y - 318 * k); c.quadraticCurveTo(x, y - 290 * k, x + 182 * k, y - 318 * k); c.lineTo(x + 170 * k, y - 282 * k); c.quadraticCurveTo(x, y - 262 * k, x - 170 * k, y - 282 * k); c.fill(); };
    tori(W / 2, H * 0.55, 0.62, "#a3392f");
    // 树影
    for (const s of [0, 1]) for (let i = 0; i < 5; i++) leaves(c, s ? W - 30 + i * 6 : 30 - i * 6, H * (0.12 + i * 0.1), 190 - i * 14, 100, 260, r, ["#0c1734", "#122349", "#193060", "#0a1230"], 13);
    // 石阶
    for (let i = 0; i < 15; i++) { const t = i / 15; const y = H * 0.55 + H * 0.45 * t ** 1.35; const w = 110 + 700 * t ** 1.2; const nh = 7 + 40 * t; c.fillStyle = mix("#8b7486", "#2b2746", t * 0.8); c.fillRect(W / 2 - w / 2, y, w, nh * 0.42); c.fillStyle = mix("#4a4263", "#171833", t); c.fillRect(W / 2 - w / 2, y + nh * 0.42, w, nh); }
    // 两排灯笼
    const lamp = (x, y, k) => { glow(c, x, y, 128 * k, "#ff9a3c", 0.7); c.fillStyle = "#241a24"; c.fillRect(x - 15 * k, y - 38 * k, 30 * k, 8 * k); c.fillStyle = radial(c, x, y + 4 * k, 40 * k, ["#fff4c8", "#ffd069", "#f08a33"]); oval(c, x, y, 25 * k, 32 * k); c.fill(); c.strokeStyle = "rgba(150,62,20,.4)"; c.lineWidth = 1.5 * k; for (const d of [-16, -5, 6, 17]) { c.beginPath(); c.ellipse(x, y + d * k, 24 * k * Math.sqrt(Math.max(0.05, 1 - (d / 33) ** 2)), 4 * k, 0, 0, Math.PI); c.stroke(); } c.fillStyle = "#241a24"; c.fillRect(x - 13 * k, y + 30 * k, 26 * k, 6 * k); };
    for (let i = 0; i < 8; i++) { const t = i / 7; const k = 0.24 + 1.36 * t ** 1.5; const y = H * 0.5 - 40 * t + 40 * t * t; const d = 84 + 330 * t ** 1.3; for (const s of [-1, 1]) { c.fillStyle = "#15142b"; c.fillRect(W / 2 + s * d - 3 * k, y, 6 * k, 270 * k); lamp(W / 2 + s * d, y, k); } }
    figure(c, W * 0.5, H * 0.905, 360, { hair: "#1a1730", top: "#3f5fae", skirt: "#3c59a6", skin: "#e7bda5", long: false, rim: "#ffcb7e", rimSide: 1 });
    figure(c, W * 0.5, H * 0.905, 360, { hair: "rgba(0,0,0,0)", top: "rgba(0,0,0,0)", skirt: "#4569b8", skin: "rgba(0,0,0,0)", leg: "rgba(0,0,0,0)" });
    c.fillStyle = "#e88b3a"; c.fillRect(W * 0.5 - 29, H * 0.905 - 232, 58, 30); poly(c, [[W * 0.5 - 40, H * 0.905 - 238], [W * 0.5 - 4, H * 0.905 - 220], [W * 0.5 - 40, H * 0.905 - 198]]); c.fill(); poly(c, [[W * 0.5 + 40, H * 0.905 - 238], [W * 0.5 + 4, H * 0.905 - 220], [W * 0.5 + 40, H * 0.905 - 198]]); c.fill();
    for (let i = 0; i < 30; i++) bokeh(c, r.in(0, W), r.in(H * 0.1, H * 0.7), r.in(4, 16), r.pick(["#ffb14e", "#ffd98a"]), r.in(0.15, 0.5));
    finish(c, W, H, r, { ba: 0.62, va: 0.6 });
  } };

  S["night-rooftop"] = { w: 1000, h: 1320, seed: 8, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.75, ["#08102e", "#12285c", "#2a5595", "#6c86b6", "#e2a27c"]));
    starsky(c, W, H * 0.5, r, 260);
    // 月亮
    glow(c, W * 0.73, H * 0.17, 330, "#cfe2ff", 0.7); c.fillStyle = radial(c, W * 0.72, H * 0.165, 74, ["#ffffff", "#f7f4e6", "#e3e6f0"]); oval(c, W * 0.73, H * 0.17, 62, 62); c.fill();
    wisps(c, W * 0.2, H * 0.42, 700, 120, r, { shade: "#24427a", body: "#4a6da8", light: "#b7cdee", dir: 1, puffs: 70 });
    wisps(c, W * 0.86, H * 0.49, 620, 90, r, { shade: "#2c4a80", body: "#6480b2", light: "#e7d3c8", dir: -1, puffs: 60 });
    skyline(c, W, H * 0.77, r, { face: "#243d70", haze: "#5b6d99", lit: ["#ffd58a", "#ffb65c"], minH: 60, maxH: 260, minW: 30, maxW: 80, chance: 0.3, win: 4 });
    skyline(c, W, H * 0.82, r, { face: "#132349", haze: "#253c6c", lit: ["#ffcf74", "#ffe7ad", "#ff9f51", "#a9d6ff"], minH: 60, maxH: 210, minW: 50, maxW: 120, chance: 0.4, win: 6 });
    glow(c, W * 0.4, H * 0.8, 640, "#ff9d4a", 0.5);
    // 天台
    c.fillStyle = linear(c, 0, H * 0.82, 0, H, ["#141d3e", "#0a0f24"]); c.fillRect(0, H * 0.82, W, H);
    c.fillStyle = "#1f2b54"; c.fillRect(0, H * 0.82, W, 16);
    c.strokeStyle = "#0d1430"; c.lineWidth = 7; c.beginPath(); c.moveTo(0, H * 0.7); c.lineTo(W, H * 0.7); c.stroke(); c.lineWidth = 4; for (let x = 18; x < W; x += 40) { c.beginPath(); c.moveTo(x, H * 0.7); c.lineTo(x, H * 0.83); c.stroke(); }
    figure(c, W * 0.34, H * 0.93, 480, { hair: "#0f1633", top: "#c9d4ee", skirt: "#1c2a58", rim: "#ffc987", rimSide: 1, blow: 9 });
    for (let i = 0; i < 26; i++) bokeh(c, r.in(0, W), r.in(H * 0.72, H), r.in(8, 40), r.pick(["#ffb35a", "#ffd88d", "#7fb8ff"]), r.in(0.1, 0.4));
    finish(c, W, H, r, { ba: 0.55 });
  } };

  S["night-window"] = { w: 1280, h: 880, seed: 15, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, W, H, ["#5a3524", "#7d4a2a", "#3a2230"]));
    // 窗外
    const [x0, y0, w, h] = [W * 0.3, H * 0.07, W * 0.62, H * 0.6];
    c.save(); c.beginPath(); c.rect(x0, y0, w, h); c.clip();
    fill(c, W, H, linear(c, 0, y0, 0, y0 + h, ["#10234f", "#214a86", "#4f7fb4"]));
    skyline(c, W, y0 + h, r, { face: "#1a3466", haze: "#2f5590", lit: ["#ffd78f", "#9fd3ff"], minH: 80, maxH: 330, minW: 50, maxW: 120, chance: 0.25, win: 7 });
    for (let i = 0; i < 38; i++) bokeh(c, r.in(x0, x0 + w), r.in(y0 + h * 0.3, y0 + h), r.in(10, 34), r.pick(["#ffb65c", "#ffe0a0", "#7dc0ff", "#ff8d6b"]), r.in(0.2, 0.6));
    for (let i = 0; i < 220; i++) { const x = r.in(x0, x0 + w); const y = r.in(y0, y0 + h); const s = r.in(1.4, 5.5); c.fillStyle = "rgba(205,230,255,.38)"; oval(c, x, y, s, s * 1.25); c.fill(); c.fillStyle = "rgba(255,255,255,.8)"; oval(c, x - s * 0.3, y - s * 0.4, s * 0.3, s * 0.3); c.fill(); if (r() < 0.14) stroke(c, [[x, y - r.in(40, 130)], [x + 2, y - 30], [x, y]], s * 0.9, "rgba(205,230,255,.28)"); }
    c.restore();
    c.strokeStyle = "#2c1a1c"; c.lineWidth = 18; c.strokeRect(x0, y0, w, h); c.lineWidth = 11; c.beginPath(); c.moveTo(x0 + w * 0.5, y0); c.lineTo(x0 + w * 0.5, y0 + h); c.stroke();
    c.strokeStyle = "rgba(255,190,110,.5)"; c.lineWidth = 3; c.strokeRect(x0 - 8, y0 - 8, w + 16, h + 16);
    // 桌面、台灯、书、杯子
    c.fillStyle = linear(c, 0, H * 0.74, 0, H, ["#b06a35", "#6b3a24", "#3a2024"]); c.fillRect(0, H * 0.74, W, H * 0.3); c.fillStyle = "rgba(255,214,140,.55)"; c.fillRect(0, H * 0.74, W, 4);
    glow(c, W * 0.17, H * 0.42, 640, "#ffb14d", 0.85);
    c.strokeStyle = "#20161c"; c.lineWidth = 9; c.beginPath(); c.moveTo(W * 0.1, H * 0.8); c.quadraticCurveTo(W * 0.08, H * 0.5, W * 0.16, H * 0.36); c.stroke(); c.fillStyle = "#20161c"; oval(c, W * 0.1, H * 0.81, 58, 13); c.fill();
    c.fillStyle = linear(c, W * 0.1, 0, W * 0.25, 0, ["#3d2a26", "#e8a14a", "#8a4c26"]); poly(c, [[W * 0.15, H * 0.29], [W * 0.195, H * 0.29], [W * 0.25, H * 0.42], [W * 0.095, H * 0.42]]); c.fill(); c.fillStyle = "#fffbe0"; oval(c, W * 0.172, H * 0.42, 97, 11); c.fill();
    const book = (x, y, bw, bh, col) => { c.fillStyle = linear(c, 0, y, 0, y + bh, [mix(col, "#ffe0a0", 0.35), col, mix(col, "#120b18", 0.4)]); c.beginPath(); c.roundRect(x, y, bw, bh, 4); c.fill(); };
    book(W * 0.68, H * 0.72, 250, 30, "#38548c"); book(W * 0.7, H * 0.685, 216, 30, "#a33f38"); book(W * 0.69, H * 0.65, 232, 30, "#d8b77a");
    // 摊开的书
    for (const s of [-1, 1]) { c.fillStyle = linear(c, W * 0.44, 0, W * 0.44 + s * 180, 0, ["#d9b98a", "#fff3d6", "#f4dcae"]); c.beginPath(); c.moveTo(W * 0.44, H * 0.835); c.quadraticCurveTo(W * 0.44 + s * 90, H * 0.79, W * 0.44 + s * 190, H * 0.825); c.lineTo(W * 0.44 + s * 224, H * 0.93); c.quadraticCurveTo(W * 0.44 + s * 100, H * 0.895, W * 0.44, H * 0.945); c.fill(); c.strokeStyle = "rgba(110,72,48,.32)"; c.lineWidth = 2; for (let i = 0; i < 6; i++) { c.beginPath(); const y = H * (0.83 + i * 0.014); c.moveTo(W * 0.44 + s * (24 + i * 2), y + 14); c.quadraticCurveTo(W * 0.44 + s * 96, y - 7, W * 0.44 + s * (176 + i * 4), y + 5); c.stroke(); } }
    c.fillStyle = linear(c, W * 0.61, 0, W * 0.67, 0, ["#ffe2ac", "#dfe5f2", "#6d7fae"]); c.beginPath(); c.roundRect(W * 0.6, H * 0.76, 74, 84, 12); c.fill(); c.strokeStyle = "#c9cfe4"; c.lineWidth = 9; c.beginPath(); c.arc(W * 0.6 + 80, H * 0.8, 19, -1.3, 1.3); c.stroke(); c.fillStyle = "#4b2a22"; oval(c, W * 0.6 + 37, H * 0.765, 33, 7); c.fill();
    for (let i = 0; i < 3; i++) stroke(c, [[W * 0.6 + 24 + i * 13, H * 0.75], [W * 0.6 + 8 + i * 16, H * 0.68], [W * 0.6 + 44 + i * 9, H * 0.63], [W * 0.6 + 24 + i * 13, H * 0.55]], 9, "rgba(255,240,220,.16)");
    finish(c, W, H, r, { ba: 0.5, v: "#1c1022", va: 0.65 });
  } };

  S["night-firefly"] = { w: 920, h: 1240, seed: 31, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H, ["#071a36", "#0f3a5c", "#1c6273", "#164a55", "#08202e"]));
    starsky(c, W, H * 0.4, r, 190);
    for (let k = 0; k < 4; k++) { const y = H * (0.36 + k * 0.055); c.fillStyle = mix("#2c6d84", "#0b2a38", k / 3); c.beginPath(); c.moveTo(0, H); c.lineTo(0, y); for (let x = 0; x <= W; x += 20) c.lineTo(x, y + Math.sin(x * 0.006 + k * 2) * 40 + Math.sin(x * 0.021 + k) * 12 + r.in(-5, 5)); c.lineTo(W, H); c.fill(); }
    glow(c, W * 0.55, H * 0.42, 420, "#7fd6d8", 0.4);
    reflect(c, W, H, H * 0.6, r, { wobble: 8, dim: 0.8, tint: "rgba(6,34,48,.3)" });
    // 萤火
    for (let i = 0; i < 74; i++) { const x = r.in(0, W); const y = H * 0.3 + H * 0.62 * r(); const k = r.in(0.4, 1.5); glow(c, x, y, 40 * k, "#ffe07a", 0.75); c.fillStyle = "#fffbd6"; oval(c, x, y, 2.6 * k, 2.6 * k); c.fill(); }
    // 芦苇
    for (let i = 0; i < 170; i++) { const x = i < 85 ? r.in(-20, W * 0.42) : r.in(W * 0.62, W + 20); const hh = r.in(130, 470) * (i < 85 ? 1 - x / W : (x / W) ** 1.4); stroke(c, [[x, H + 10], [x + r.in(-14, 14), H - hh * 0.6], [x + r.in(-70, 70), H - hh]], r.in(4, 9), r.pick(["#04151f", "#0a2733", "#0e3540", "#1a4b4c"]), 2); }
    figure(c, W * 0.52, H * 0.9, 380, { hair: "#0b1d2b", top: "#dbe8e6", skirt: "#cfe2e2", skin: "#e2c8ae", rim: "#ffe89a", rimSide: -1, blow: -5 });
    glow(c, W * 0.6, H * 0.71, 130, "#ffe07a", 0.9); 
    finish(c, W, H, r, { ba: 0.6, v: "#04121e", va: 0.6 });
  } };

  S["night-fireworks"] = { w: 1000, h: 1260, seed: 44, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.66, ["#0a0f2e", "#15245a", "#2a4080", "#5a5a92"]));
    starsky(c, W, H * 0.5, r, 120, 0.7);
    const burst = (x, y, R, cols, n = 84) => { glow(c, x, y, R * 1.7, cols[0], 0.5); c.save(); c.globalCompositeOperation = "screen"; for (let i = 0; i < n; i++) { const a = r() * 6.283; const d = R * r.in(0.55, 1); const sag = d * 0.16; const col = r.pick(cols); const ex = x + Math.cos(a) * d; const ey = y + Math.sin(a) * d + sag; stroke(c, [[x + Math.cos(a) * d * 0.18, y + Math.sin(a) * d * 0.18], [x + Math.cos(a) * d * 0.62, y + Math.sin(a) * d * 0.6], [ex, ey]], r.in(2, 4.4), rgba(col, 0.85)); c.fillStyle = "#fffbe8"; oval(c, ex, ey, 2.4, 2.4); c.fill(); } c.restore(); };
    burst(W * 0.62, H * 0.24, 300, ["#ffb347", "#ffd98a", "#ff8f4f"], 130); burst(W * 0.22, H * 0.36, 180, ["#6fb4ff", "#a9dcff"], 80); burst(W * 0.86, H * 0.47, 130, ["#ff86a8", "#ffd0b0"], 60);
    skyline(c, W, H * 0.66, r, { face: "#141d42", haze: "#2a3566", lit: ["#ffcb70", "#ffe3a5"], minH: 26, maxH: 96, minW: 30, maxW: 100, chance: 0.3, win: 4 });
    reflect(c, W, H, H * 0.66, r, { wobble: 16, dim: 0.86, tint: "rgba(12,18,56,.24)" });
    c.fillStyle = "#070b1e"; c.beginPath(); c.moveTo(0, H); c.lineTo(0, H * 0.9); c.quadraticCurveTo(W * 0.4, H * 0.86, W, H * 0.92); c.lineTo(W, H); c.fill();
    figure(c, W * 0.36, H * 0.95, 300, { hair: "#0c1028", top: "#6d83c4", skirt: "#5e76bc", long: false, rim: "#ffcf8a", rimSide: 1 });
    figure(c, W * 0.5, H * 0.955, 336, { hair: "#0a0d20", top: "#2b3158", skirt: "#23284a", long: false, rim: "#ffcf8a", rimSide: 1 });
    finish(c, W, H, r, { ba: 0.6 });
  } };

  S["night-vending"] = { w: 1040, h: 1040, seed: 57, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.7, ["#10204c", "#24457e", "#5479ad", "#93a9ca"]));
    for (let i = 0; i < 6; i++) { const x = W * (i / 5) + r.in(-40, 40); const y = H * 0.64; for (let k = 0; k < 6; k++) { c.fillStyle = mix("#1b3566", "#4c6d9f", k * 0.1 + r() * 0.2); poly(c, [[x, y - 400 + k * 58], [x + 40 + k * 22, y - 300 + k * 62], [x - 40 - k * 22, y - 300 + k * 62]]); c.fill(); stroke(c, [[x - 30 - k * 20, y - 303 + k * 62], [x - 10, y - 372 + k * 60], [x + 8, y - 392 + k * 59]], 9, "rgba(226,238,255,.65)"); } }
    c.fillStyle = linear(c, 0, H * 0.62, 0, H, ["#a9bddc", "#6f8fc2", "#38578f"]); c.beginPath(); c.moveTo(0, H * 0.66); c.quadraticCurveTo(W * 0.4, H * 0.61, W, H * 0.67); c.lineTo(W, H); c.lineTo(0, H); c.fill();
    // 灯光铺在雪上
    c.save(); c.globalCompositeOperation = "screen"; c.translate(W * 0.65, H * 0.85); c.scale(1, 0.32); c.fillStyle = radial(c, 0, 0, 470, [rgba("#ffcf7e", 0.95), rgba("#ff9f45", 0.36), rgba("#ff9f45", 0)]); c.fillRect(-480, -480, 960, 960); c.restore();
    const [vx, vy, vw, vh] = [W * 0.56, H * 0.31, 246, 480];
    c.fillStyle = linear(c, vx, 0, vx + vw, 0, ["#d6453c", "#c2352f", "#7a1f28"]); c.beginPath(); c.roundRect(vx, vy, vw, vh, 10); c.fill();
    c.fillStyle = linear(c, 0, vy, 0, vy + 300, ["#fffdf0", "#ffeebb", "#ffd98a"]); c.beginPath(); c.roundRect(vx + 16, vy + 18, vw - 32, 280, 6); c.fill();
    for (let row = 0; row < 4; row++) for (let k = 0; k < 7; k++) { const x = vx + 28 + k * 28; const y = vy + 32 + row * 66; const col = r.pick(["#3b7dd8", "#e8513f", "#4fae6d", "#f0a63a", "#2c3e6b", "#ffffff", "#7a4bb0"]); c.fillStyle = linear(c, x, 0, x + 18, 0, [mix(col, "#ffffff", 0.4), col, mix(col, "#101020", 0.35)]); c.beginPath(); c.roundRect(x, y, 18, 40, 5); c.fill(); c.fillStyle = "rgba(90,60,40,.35)"; c.fillRect(vx + 20, y + 42, vw - 40, 3); }
    c.fillStyle = "#3a1220"; c.beginPath(); c.roundRect(vx + 34, vy + 372, vw - 68, 62, 6); c.fill(); c.fillStyle = "#ffe9b0"; c.fillRect(vx + 26, vy + 316, 96, 26);
    c.fillStyle = "#f3f7ff"; c.beginPath(); c.moveTo(vx - 12, vy + 8); c.quadraticCurveTo(vx + 40, vy - 40, vx + 140, vy - 26); c.quadraticCurveTo(vx + 230, vy - 34, vx + vw + 12, vy + 8); c.fill();
    glow(c, vx + vw / 2, vy + 160, 520, "#ffcf80", 0.6);
    figure(c, W * 0.38, H * 0.9, 400, { hair: "#1c1b38", top: "#30427a", skirt: "#28386b", skin: "#eebfa8", long: false, rim: "#ffd999", rimSide: 1 });
    c.fillStyle = "#e4573f"; c.beginPath(); c.roundRect(W * 0.38 - 36, H * 0.9 - 338, 72, 30, 13); c.fill(); stroke(c, [[W * 0.38 - 24, H * 0.9 - 320], [W * 0.38 - 38, H * 0.9 - 270], [W * 0.38 - 30, H * 0.9 - 210]], 24, "#c9432f");
    for (let i = 0; i < 260; i++) { const k = r(); c.globalAlpha = r.in(0.4, 1); c.fillStyle = "#ffffff"; oval(c, r() * W, r() * H, 1 + k * 4.4, 1 + k * 4.4); c.fill(); } c.globalAlpha = 1;
    finish(c, W, H, r, { ba: 0.5 });
  } };

  S["night-tent"] = { w: 1300, h: 820, seed: 66, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.66, ["#070b24", "#13235a", "#2f4c8c", "#7a7fae"]));
    starsky(c, W, H * 0.6, r, 420);
    // 银河
    c.save(); c.translate(W * 0.6, H * 0.18); c.rotate(-0.5); c.filter = "blur(9px)"; c.globalCompositeOperation = "screen"; for (let i = 0; i < 420; i++) { const x = (r() - 0.5) * W * 1.3; const y = (r() + r() + r() - 1.5) * 130; c.globalAlpha = r.in(0.05, 0.16); c.fillStyle = r.pick(["#86a9ff", "#c79bdc", "#ffd9b0", "#9fd2ff"]); const s = r.in(14, 60); oval(c, x, y, s, s * 0.6); c.fill(); } c.restore(); c.globalAlpha = 1;
    for (let k = 0; k < 3; k++) { c.fillStyle = ["#33508a", "#1d3264", "#0f1c40"][k]; c.beginPath(); c.moveTo(0, H); let y = H * (0.5 + k * 0.055); c.lineTo(0, y); for (let x = 0; x <= W; x += 26) c.lineTo(x, y - Math.abs(Math.sin(x * 0.0041 + k * 1.7)) * (150 - k * 36) + r.in(-7, 7)); c.lineTo(W, H); c.fill(); }
    reflect(c, W, H, H * 0.66, r, { wobble: 7, dim: 0.9, tint: "rgba(8,14,46,.2)" });
    c.fillStyle = "#0a1229"; c.beginPath(); c.moveTo(0, H); c.lineTo(0, H * 0.86); c.quadraticCurveTo(W * 0.35, H * 0.74, W * 0.62, H * 0.88); c.lineTo(W * 0.8, H); c.fill();
    const [tx, ty] = [W * 0.27, H * 0.86];
    glow(c, tx, ty - 60, 460, "#ff9f3f", 0.85);
    c.fillStyle = linear(c, tx - 170, 0, tx + 170, 0, ["#e98a35", "#ffc766", "#fff0b8", "#ffb84f", "#c9622a"]); poly(c, [[tx, ty - 180], [tx + 190, ty + 6], [tx - 190, ty + 6]]); c.fill(); c.fillStyle = "rgba(120,50,20,.55)"; poly(c, [[tx, ty - 180], [tx + 48, ty + 6], [tx - 48, ty + 6]]); c.fill(); c.fillStyle = "#fff3c4"; poly(c, [[tx, ty - 130], [tx + 28, ty + 6], [tx - 28, ty + 6]]); c.fill();
    c.strokeStyle = "#5c2c1c"; c.lineWidth = 3; c.beginPath(); c.moveTo(tx, ty - 184); c.lineTo(tx + 198, ty + 8); c.moveTo(tx, ty - 184); c.lineTo(tx - 198, ty + 8); c.stroke();
    figure(c, W * 0.445, H * 0.95, 210, { hair: "#121a38", top: "#c9d6f0", skirt: "#33488a", rim: "#ffbf6e", rimSide: -1 });
    finish(c, W, H, r, { ba: 0.6 });
  } };

  // ------------------------------------------------------------ 人像

  const HAIR = {
    navy: { base: "#33406f", dark: "#1a2045", light: "#8fb0e6", line: "#10132c" },
    black: { base: "#2b2a3d", dark: "#15141f", light: "#7f86ad", line: "#08080f" },
    silver: { base: "#c3cee4", dark: "#7c8cb4", light: "#ffffff", line: "#47527a" },
    sky: { base: "#6fa6dc", dark: "#345f9d", light: "#d8f0ff", line: "#1d3c6c" },
    brown: { base: "#7a4a38", dark: "#43241f", light: "#e2a476", line: "#26120f" },
    pink: { base: "#eda0b4", dark: "#b0587a", light: "#ffe6ec", line: "#74304c" },
    green: { base: "#4e7a68", dark: "#234238", light: "#a9dcbf", line: "#11261f" },
    white: { base: "#f1eff4", dark: "#bdbacb", light: "#ffffff", line: "#77738c" },
    ink: { base: "#17161f", dark: "#08080c", light: "#4a4862", line: "#020203" },
    blond: { base: "#e9c27a", dark: "#a5713f", light: "#fff2c8", line: "#6a3f22" },
  };
  const EYES = {
    blue: { iris: "#3f8fe0", deep: "#1b3a86", glint: "#a9ecff" },
    aqua: { iris: "#3cb4d2", deep: "#12557e", glint: "#c2fff6" },
    amber: { iris: "#e0922e", deep: "#7a3413", glint: "#ffe79a" },
    rose: { iris: "#e2668f", deep: "#7c2350", glint: "#ffd2dc" },
    green: { iris: "#4db07a", deep: "#17563f", glint: "#d6ffb8" },
    red: { iris: "#ee2f43", deep: "#8c0f2a", glint: "#ffb6a0" },
    mauve: { iris: "#9a86b8", deep: "#443659", glint: "#e6d8f4" },
  };
  const sailor = (body, collar, tie) => (c) => {
    c.fillStyle = linear(c, 0, 180, 0, 340, [body, mix(body, collar, 0.4)]);
    c.beginPath(); c.moveTo(-150, 216); c.quadraticCurveTo(-74, 178, -44, 186); c.lineTo(0, 262); c.lineTo(44, 186); c.quadraticCurveTo(74, 178, 150, 216); c.quadraticCurveTo(176, 280, 190, 380); c.lineTo(-190, 380); c.quadraticCurveTo(-176, 280, -150, 216); c.fill();
    c.fillStyle = collar;
    for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 50, 183); c.lineTo(0, 266); c.lineTo(s * 20, 300); c.quadraticCurveTo(s * 80, 262, s * 98, 206); c.fill(); stroke(c, [[s * 88, 212], [s * 60, 252], [s * 16, 290]], 3, "rgba(255,255,255,.75)"); }
    if (tie) { c.fillStyle = tie; for (const s of [-1, 1]) { c.beginPath(); c.moveTo(0, 276); c.quadraticCurveTo(s * 30, 262, s * 46, 280); c.quadraticCurveTo(s * 34, 312, 0, 290); c.fill(); poly(c, [[0, 284], [s * 20, 350], [s * 34, 340]]); c.fill(); } oval(c, 0, 283, 9, 11); c.fill(); }
  };
  const hoodie = (col, lining) => (c) => {
    c.fillStyle = linear(c, -100, 180, 100, 340, [mix(col, "#ffffff", 0.16), col, mix(col, "#0a0a18", 0.35)]);
    c.beginPath(); c.moveTo(-164, 230); c.quadraticCurveTo(-88, 160, -56, 160); c.quadraticCurveTo(0, 246, 56, 160); c.quadraticCurveTo(88, 160, 164, 230); c.quadraticCurveTo(186, 290, 196, 390); c.lineTo(-196, 390); c.quadraticCurveTo(-186, 290, -164, 230); c.fill();
    c.fillStyle = lining; c.beginPath(); c.moveTo(-60, 160); c.quadraticCurveTo(0, 262, 60, 160); c.quadraticCurveTo(46, 224, 0, 236); c.quadraticCurveTo(-46, 224, -60, 160); c.fill();
    for (const s of [-1, 1]) { stroke(c, [[s * 25, 222], [s * 29, 262], [s * 24, 306]], 5, mix(lining, "#ffffff", 0.45)); stroke(c, [[s * 76, 172], [s * 100, 234], [s * 88, 330]], 4, "rgba(0,0,0,.2)"); }
  };
  const kimono = (col, trim) => (c) => {
    c.fillStyle = linear(c, 0, 170, 0, 380, [col, mix(col, "#150d1c", 0.3)]);
    c.beginPath(); c.moveTo(-158, 222); c.quadraticCurveTo(-80, 172, -44, 178); c.lineTo(6, 292); c.lineTo(44, 178); c.quadraticCurveTo(80, 172, 158, 222); c.quadraticCurveTo(184, 290, 194, 390); c.lineTo(-194, 390); c.quadraticCurveTo(-184, 290, -158, 222); c.fill();
    c.strokeStyle = trim; c.lineWidth = 13; c.beginPath(); c.moveTo(50, 172); c.lineTo(-10, 310); c.stroke(); c.beginPath(); c.moveTo(-50, 172); c.lineTo(24, 330); c.stroke();
  };
  const night = { rim: "#ffc27a", dx: -16, dy: 7, power: 0.95, soft: 6, wash: (l) => linear(l, 0, 0, l.canvas.width, 0, ["rgba(40,70,160,.26)", "rgba(60,60,140,.05)", "rgba(255,150,70,.24)"]) };
  const portrait = ({ w, h, seed, bg, at, o, light = night, front, end }) => ({ w, h, seed, paint(c, W, H, r) {
    bg(c, W, H, r);
    cast(c, W, H, (l) => { l.translate(W * at[0], H * at[1]); l.rotate(at[3] ?? 0); l.scale(at[2] * (at[4] ?? 1), at[2]); }, o, r, light);
    front?.(c, W, H, r);
    finish(c, W, H, r, end ?? {});
  } });
  const cityBokeh = (cols, sky, warm) => (c, W, H, r) => {
    fill(c, W, H, linear(c, 0, 0, W * 0.3, H, sky));
    for (let i = 0; i < 46; i++) bokeh(c, r.in(0, W), r.in(H * 0.1, H * 0.85), r.in(W * 0.012, W * 0.052), r.pick(cols), r.in(0.12, 0.5));
    if (warm) glow(c, W * 0.93, H * 0.32, W * 0.55, warm, 0.7);
  };
  const NIGHTSKY = ["#0e1634", "#1d3566", "#35548a", "#4a4f7c"];
  const LAMPS = ["#ffb347", "#ffd27a", "#6fb4ff", "#ff9a5c", "#9ad2ff"];

  S["blue-ref"] = portrait({ w: 1500, h: 1880, seed: 11, bg: cityBokeh(LAMPS, NIGHTSKY, "#ff9d45"), at: [0.47, 0.43, 3.95, -0.1], o: { hair: HAIR.navy, skin: SKIN.night, eyes: EYES.blue, look: 1.5, wear: sailor("#e9e6f2", "#27386f", "#d8553f") }, end: { b: 30, ba: 0.55, v: "#141a3c", va: 0.6 } });
  S["blue-close"] = portrait({ w: 1500, h: 760, seed: 12, bg: cityBokeh(LAMPS, NIGHTSKY, "#ff9d45"), at: [0.5, 0.44, 7.2, 0.06], o: { hair: HAIR.navy, skin: SKIN.night, eyes: EYES.blue, look: -1.5 }, light: { ...night, dx: -26 }, end: { b: 30, ba: 0.5 } });
  S["blue-rain"] = portrait({ w: 960, h: 1240, seed: 13, bg: cityBokeh(["#6fb4ff", "#9ad2ff", "#ffcf7a", "#5d8fe0"], ["#101c40", "#234674", "#3f6d9c", "#3d5a86"], "#ffb45c"), at: [0.53, 0.42, 2.5, 0.08], o: { hair: HAIR.black, skin: SKIN.night, eyes: EYES.blue, style: "bob", look: -2.5, wear: hoodie("#33538f", "#d9dfef"), part: 16, sweep: -6 }, front(c, W, H, r) { for (let i = 0; i < 150; i++) { const x = r.in(-60, W); const y = r.in(-80, H); const l = r.in(40, 150); stroke(c, [[x, y], [x + l * 0.08, y + l * 0.5], [x + l * 0.16, y + l]], r.in(0.8, 2.6), `rgba(205,226,255,${r.in(0.12, 0.42)})`); } } });
  S["blue-silver"] = portrait({ w: 1060, h: 1360, seed: 16, bg(c, W, H, r) { fill(c, W, H, linear(c, 0, 0, 0, H, ["#0b1435", "#1f3a78", "#4f74b4", "#a9a6cf"])); starsky(c, W, H * 0.7, r, 220); glow(c, W * 0.2, H * 0.2, 420, "#d5e6ff", 0.7); c.fillStyle = "#fbf9ee"; oval(c, W * 0.2, H * 0.2, 96, 96); c.fill(); }, at: [0.54, 0.45, 2.75, 0.1], o: { hair: HAIR.silver, skin: SKIN.night, eyes: EYES.blue, lash: "#3a4470", look: -2, wear: sailor("#dfe5f4", "#2d4585"), part: 20, sweep: -5 }, light: { dx: 15, dy: 6, rim: "#ffffff", power: 0.8, soft: 6, wash: (l) => linear(l, 0, 0, l.canvas.width, l.canvas.height, ["rgba(215,230,255,.16)", "rgba(60,80,170,.3)"]) } });
  S["blue-twin"] = portrait({ w: 1200, h: 1200, seed: 17, bg: cityBokeh(["#ffcf7a", "#8fd0ff", "#6fa4ff", "#ff9fb4"], ["#14204a", "#2b4a86", "#5b79b4", "#8b83b4"], "#ffb45c"), at: [0.5, 0.44, 2.35, -0.07], o: { hair: HAIR.sky, skin: SKIN.night, eyes: EYES.blue, style: "twin", mouth: "open", lash: "#1d2f5c", wear: hoodie("#eef0f8", "#f3b64a") } });
  S["blue-set-2"] = portrait({ w: 1060, h: 1360, seed: 18, bg: cityBokeh(LAMPS, NIGHTSKY, "#ff9d45"), at: [0.5, 0.44, 2.75, 0.14], o: { hair: HAIR.navy, skin: SKIN.night, eyes: EYES.blue, open: 0, wear: sailor("#e9e6f2", "#27386f", "#d8553f") } });
  S["blue-set-3"] = portrait({ w: 1060, h: 1360, seed: 19, bg: cityBokeh(LAMPS, NIGHTSKY, "#ff9d45"), at: [0.42, 0.46, 3.5, -0.2], o: { hair: HAIR.navy, skin: SKIN.night, eyes: EYES.blue, look: 4, brow: -3, mouth: "open", wear: sailor("#e9e6f2", "#27386f", "#d8553f") } });
  S["blue-wind"] = portrait({ w: 1360, h: 1040, seed: 20, bg(c, W, H, r) { fill(c, W, H, linear(c, 0, 0, 0, H, ["#2f7fd0", "#66aee8", "#bfe2f6", "#eef7f6"])); cloud(c, W * 0.78, H * 0.92, 900, 460, r, { shade: "#8fb4dc", body: "#dcebf6", light: "#ffffff", puffs: 130 }); }, at: [0.4, 0.46, 2.3, 0.09], o: { hair: HAIR.navy, skin: SKIN.fair, eyes: EYES.aqua, style: "wind", mouth: "open", look: 2, wear: sailor("#ffffff", "#2f5aa8", "#e8604a") }, light: { dx: 14, dy: 10, rim: "#ffffff", power: 0.75, soft: 7, wash: (l) => linear(l, 0, 0, 0, l.canvas.height, ["rgba(255,255,255,.1)", "rgba(80,140,220,.14)"]) }, end: { ba: 0.18, va: 0.12, floor: 200 } });
  S["amber-dusk"] = portrait({ w: 980, h: 1280, seed: 22, bg(c, W, H, r) { fill(c, W, H, linear(c, 0, 0, 0, H, ["#6a4a78", "#d9756a", "#ffb163", "#ffe0a0"])); wisps(c, W * 0.2, H * 0.4, 800, 150, r, { shade: "#a75a72", body: "#ee9470", light: "#ffe0a8", dir: 1, puffs: 70 }); glow(c, W * 0.9, H * 0.55, 620, "#fff0b0", 0.9); }, at: [0.46, 0.43, 2.55, -0.08], o: { hair: HAIR.brown, skin: SKIN.warm, eyes: EYES.amber, style: "bob", wear: hoodie("#c2563f", "#ffe3b8"), look: 1.5 }, light: { dx: -17, dy: 8, rim: "#fff0b8", power: 1, soft: 6, wash: (l) => linear(l, 0, 0, l.canvas.width, 0, ["rgba(120,60,110,.28)", "rgba(255,170,80,.16)"]) }, end: { v: "#5a2b3a", va: 0.4 } });
  S["rose-sakura"] = portrait({ w: 1060, h: 1330, seed: 24, bg(c, W, H, r) { fill(c, W, H, linear(c, 0, 0, W, H, ["#bfe0f2", "#f4e6ee", "#ffd6de"])); for (let i = 0; i < 6; i++) { leaves(c, r.in(0, W), r.in(0, H * 0.5), 260, 150, 330, r, ["#ffc6d3", "#f7a8bd", "#ffe3ea", "#ef8fab"], 13); } glow(c, W * 0.2, H * 0.12, 560, "#ffffff", 0.8); }, at: [0.52, 0.45, 2.7, 0.07], o: { hair: HAIR.pink, skin: SKIN.fair, eyes: EYES.rose, lash: "#6c2f4c", wear: kimono("#f4eef4", "#c94f77") }, light: { dx: 14, dy: 9, rim: "#ffffff", power: 0.7, soft: 7 }, front(c, W, H, r) { leaves(c, W / 2, H / 2, W * 0.8, H * 0.7, 46, r, ["#ffb7c8", "#ffdbe4", "#f594ae"], 15); }, end: { ba: 0.16, va: 0.14, v: "#c26a88", floor: 205 } });
  S["green-shade"] = portrait({ w: 1120, h: 1120, seed: 26, bg(c, W, H, r) { fill(c, W, H, linear(c, 0, 0, W, H, ["#dff0b4", "#86bd7c", "#2f6a52", "#143c36"])); for (let i = 0; i < 8; i++) leaves(c, r.in(0, W), r.in(0, H), 260, 200, 150, r, ["#a9d47c", "#4e9560", "#22584a", "#d9efa0"], 26); for (let i = 0; i < 26; i++) bokeh(c, r.in(0, W), r.in(0, H * 0.7), r.in(16, 60), "#f4ffc4", r.in(0.12, 0.42)); }, at: [0.5, 0.45, 2.35, -0.06], o: { hair: HAIR.green, skin: SKIN.fair, eyes: EYES.green, style: "bob", wear: sailor("#f7f5ea", "#2f5f4c", "#e6b23f") }, light: { dx: 15, dy: 10, rim: "#fbffd6", power: 0.85, soft: 6, wash: (l) => linear(l, 0, 0, l.canvas.width, l.canvas.height, ["rgba(240,255,190,.12)", "rgba(30,90,70,.3)"]) }, end: { ba: 0.28, v: "#123a30", va: 0.4 } });
  S["white-rabbit"] = portrait({ w: 1040, h: 1300, seed: 28, bg(c, W, H) { fill(c, W, H, "#ffffff"); }, at: [0.5, 0.46, 2.55, 0.05], o: { hair: HAIR.white, skin: { base: "#fff4ef", shade: "#ecd3d6", line: "#a0727c", blush: "#ffaeb0" }, eyes: EYES.red, lash: "#6d6478", wear: hoodie("#fbfafc", "#ff3b4e") }, light: null, end: { ba: 0, va: 0, g: 2 } });
  S["ink-moon"] = portrait({ w: 1040, h: 1300, seed: 29, bg(c, W, H) { fill(c, W, H, "#050507"); glow(c, W * 0.86, H * 0.2, 460, "#5a5570", 0.5); }, at: [0.47, 0.45, 2.7, -0.06], o: { hair: HAIR.ink, skin: { base: "#a59aac", shade: "#3a3347", line: "#1c1624", blush: "#7d5f74" }, eyes: EYES.mauve, wear: kimono("#0e0d13", "#5e5570") }, light: { dx: -13, dy: 7, rim: "#d9d0ea", power: 0.85, soft: 5, wash: (l) => linear(l, 0, 0, l.canvas.width, 0, ["rgba(0,0,0,.82)", "rgba(6,5,12,.35)", "rgba(0,0,0,.1)"]) }, end: { ba: 0.3, v: "#000000", va: 0.8 } });
  S["gold-noon"] = portrait({ w: 1240, h: 980, seed: 34, bg(c, W, H, r) { fill(c, W, H, linear(c, 0, 0, 0, H, ["#5fb0dc", "#a7daee", "#f3f0d2"])); for (let i = 0; i < 240; i++) { const y = H * (0.6 + 0.4 * r()); const x = r() * W; stroke(c, [[x, y + 130], [x + r.in(-10, 10), y + 40], [x + r.in(-30, 40), y]], 5, r.pick(["#7da24c", "#a7bf5c", "#5e8640"]), 2); if (r() < 0.35) { for (let k = 0; k < 11; k++) { const a = (k / 11) * 6.283; c.fillStyle = r.pick(["#ffc83a", "#ffb01f"]); oval(c, x + Math.cos(a) * 17, y + Math.sin(a) * 15, 12, 6, a); c.fill(); } c.fillStyle = "#6b3f1e"; oval(c, x, y, 11, 10); c.fill(); } } }, at: [0.52, 0.46, 2.2, 0.06], o: { hair: HAIR.blond, skin: SKIN.fair, eyes: EYES.green, style: "long", mouth: "open", lash: "#5c351f", wear: sailor("#ffffff", "#4f86b8", "#ffb82e") }, light: { dx: 14, dy: 10, rim: "#fffbe0", power: 0.8, soft: 7 }, end: { ba: 0.18, va: 0.12, floor: 205 } });

  // ------------------------------------------------------------ 日景与氛围

  S["day-cumulus"] = { w: 1300, h: 980, seed: 5, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.72, ["#155fb4", "#3c92da", "#8ccbee", "#d9f0f4"]));
    cloud(c, W * 0.2, H * 0.72, 560, 200, r, { shade: "#8db9dd", body: "#cfe6f4", light: "#ffffff", dir: 1, puffs: 80 });
    cloud(c, W * 0.66, H * 0.73, 880, 610, r, { shade: "#7fa8d4", body: "#d3e5f4", light: "#ffffff", dir: 1, puffs: 230 });
    cloud(c, W * 0.93, H * 0.74, 520, 230, r, { shade: "#93bbdf", body: "#dcebf5", light: "#ffffff", dir: 1, puffs: 80 });
    c.fillStyle = linear(c, 0, H * 0.7, 0, H * 0.9, ["#5fb6d8", "#2a8cc4", "#176aa4"]); c.fillRect(0, H * 0.7, W, H * 0.3);
    for (let i = 0; i < 420; i++) { const k = r() ** 1.5; const y = H * 0.7 + k * H * 0.2; c.globalAlpha = r.in(0.2, 0.9); c.fillStyle = r.pick(["#ffffff", "#bfeaf6", "#0f5c98"]); c.fillRect(r() * W, y, 8 + 70 * k, 1 + 3 * k); } c.globalAlpha = 1;
    c.fillStyle = linear(c, 0, H * 0.87, 0, H, ["#e9e6dc", "#b9b7b6"]); c.fillRect(0, H * 0.87, W, H * 0.13); c.fillStyle = "#fffef6"; c.fillRect(0, H * 0.865, W, 9); c.fillStyle = "rgba(70,86,120,.4)"; for (let x = 120; x < W; x += 260) c.fillRect(x, H * 0.875, 3, H * 0.13);
    figure(c, W * 0.3, H * 0.875, 330, { hair: "#2a2440", top: "#ffffff", skirt: "#fbfaff", skin: "#f3c9b3", leg: "#f3c9b3", rim: "#ffffff", rimSide: 1, blow: 13 });
    c.fillStyle = linear(c, 0, H * 0.5, 0, H * 0.57, ["#fff3cf", "#e6c98a"]); oval(c, W * 0.3, H * 0.561, 52, 11); c.fill(); oval(c, W * 0.3, H * 0.548, 27, 19); c.fill(); c.fillStyle = "#e0573f"; c.fillRect(W * 0.3 - 27, H * 0.551, 54, 7);
    finish(c, W, H, r, { ba: 0.14, floor: 215, va: 0.16, v: "#1a4a80", g: 4 });
  } };

  S["day-classroom"] = { w: 1300, h: 880, seed: 35, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, W, 0, ["#4a2f3c", "#8a4f3f", "#d98a4e"]));
    const wins = [[330, 90, 230, 420], [590, 70, 280, 470], [900, 46, 360, 530]];
    for (const [x, y, w, h] of wins) { c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.fillStyle = linear(c, 0, y, 0, y + h, ["#f0925a", "#ffc26a", "#fff0b4", "#ffd98a"]); c.fillRect(x, y, w, h); wisps(c, x + w * 0.5, y + h * 0.62, w * 1.8, 120, r, { shade: "#e08a5c", body: "#ffc587", light: "#fff6d2", dir: 1, puffs: 50 }); c.fillStyle = "#8a4c4a"; for (let i = 0; i < 8; i++) c.fillRect(x + i * 60 - 10, y + h - r.in(20, 74), 52, 90); c.restore(); c.strokeStyle = "#3a2230"; c.lineWidth = 14; c.strokeRect(x, y, w, h); c.lineWidth = 7; c.beginPath(); c.moveTo(x + w / 2, y); c.lineTo(x + w / 2, y + h); c.stroke(); }
    glow(c, 1090, 330, 760, "#ffdd8c", 0.8);
    c.fillStyle = linear(c, 0, H * 0.64, 0, H, ["#a45f3e", "#5a3038", "#2b1a2a"]); c.fillRect(0, H * 0.64, W, H * 0.36);
    c.save(); c.globalCompositeOperation = "screen"; for (const [x, , w] of wins) { c.fillStyle = linear(c, x, H * 0.64, x - 280, H, ["rgba(255,205,120,.62)", "rgba(255,170,80,.12)"]); poly(c, [[x, H * 0.64], [x + w, H * 0.64], [x + w - 290, H], [x - 330, H]]); c.fill(); } c.restore();
    // 窗帘
    for (let i = 0; i < 9; i++) { c.fillStyle = `rgba(255,${226 - i * 6},${190 - i * 9},.4)`; c.beginPath(); c.moveTo(560 + i * 8, 40); c.bezierCurveTo(600 + i * 20, 220, 470 + i * 26, 380, 500 + i * 34, 560); c.lineTo(540 + i * 34, 556); c.bezierCurveTo(520 + i * 26, 380, 640 + i * 20, 220, 596 + i * 8, 40); c.fill(); }
    const desk = (x, y, k) => { c.fillStyle = "#24161f"; for (const d of [-88, 78]) c.fillRect(x + d * k, y, 9 * k, 200 * k); c.fillRect(x - 70 * k, y + 86 * k, 140 * k, 7 * k); c.fillStyle = linear(c, x - 100 * k, 0, x + 100 * k, 0, ["#6a3a2c", "#d4894a", "#ffd68c"]); poly(c, [[x - 100 * k, y], [x + 100 * k, y], [x + 84 * k, y - 34 * k], [x - 84 * k, y - 34 * k]]); c.fill(); c.fillStyle = "#4a2a26"; c.fillRect(x - 100 * k, y, 200 * k, 15 * k); };
    desk(250, 640, 0.9); desk(560, 632, 0.9); desk(870, 640, 0.95); desk(130, 760, 1.4); desk(1010, 770, 1.5);
    figure(c, 716, H * 0.93, 400, { hair: "#2c1a28", top: "#f7ded0", skirt: "#33294a", skin: "#e8ad8c", rim: "#fff2c0", rimSide: 1, blow: 4 });
    for (let i = 0; i < 90; i++) { c.globalAlpha = r.in(0.2, 0.9); c.fillStyle = "#fff4cc"; const s = r.in(0.8, 2.6); oval(c, r.in(W * 0.2, W), r.in(60, H * 0.9), s, s); c.fill(); } c.globalAlpha = 1;
    finish(c, W, H, r, { ba: 0.4, v: "#3a1a2c", va: 0.5 });
  } };

  S["day-sakura"] = { w: 940, h: 1280, seed: 41, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.7, ["#7fbfe8", "#c5e2f0", "#fbeef0"]));
    c.fillStyle = linear(c, 0, H * 0.5, 0, H, ["#e8d9da", "#b8a9b8", "#7d7390"]); poly(c, [[W * 0.46, H * 0.56], [W * 0.56, H * 0.56], [W * 1.02, H], [-W * 0.06, H]]); c.fill();
    for (const s of [-1, 1]) { c.fillStyle = s < 0 ? "#8fb478" : "#7da56c"; poly(c, s < 0 ? [[0, H * 0.57], [W * 0.46, H * 0.56], [-W * 0.06, H], [0, H]] : [[W, H * 0.57], [W * 0.56, H * 0.56], [W * 1.02, H], [W, H]]); c.fill(); }
    for (let i = 5; i >= 0; i--) { const t = 1 - i / 5; const k = 0.24 + t * 1.15; for (const s of [-1, 1]) { const x = W * 0.51 + s * (60 + 410 * t ** 1.1); const y = H * 0.575 + H * 0.2 * t ** 1.4; stroke(c, [[x, y], [x - s * 16 * k, y - 170 * k], [x + s * 20 * k, y - 330 * k], [x - s * 90 * k, y - 520 * k]], 52 * k, "#54404c", 2); for (let q = 0; q < 5; q++) leaves(c, x - s * r.in(-60, 170) * k, y - r.in(300, 560) * k, 190 * k, 96 * k, 190, r, t > 0.6 ? ["#ffd3dd", "#f8a9bf", "#fff0f3", "#e98aa8"] : ["#ffe3e8", "#fbc6d2", "#fff5f6"], 9 + 8 * k); } }
    figure(c, W * 0.52, H * 0.87, 330, { hair: "#4a3040", top: "#fbf6f2", skirt: "#5b6fa8", skin: "#f3c7b4", rim: "#ffffff", rimSide: -1, blow: -7 });
    leaves(c, W / 2, H * 0.86, W * 0.5, H * 0.1, 260, r, ["#ffd3dd", "#f8b3c6", "#fff0f3"], 6); leaves(c, W / 2, H * 0.5, W * 0.6, H * 0.5, 70, r, ["#ffc3d1", "#ffe6ec"], 11);
    glow(c, W * 0.5, H * 0.42, 420, "#ffffff", 0.75);
    finish(c, W, H, r, { ba: 0.14, floor: 215, va: 0.16, v: "#9a5a7a", g: 4 });
  } };

  S["day-forest"] = { w: 1000, h: 1320, seed: 47, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H, ["#eaf6b8", "#a9d487", "#4c9468", "#17483f"]));
    for (let k = 0; k < 4; k++) for (let i = 0; i < 9 - k; i++) { const x = r() * W; const w = 14 + k * 24; c.fillStyle = linear(c, x, 0, x + w, 0, [["#8fbf85", "#5b9670", "#2b5f4c", "#10302c"][k], ["#c5e09a", "#83b87a", "#4a8560", "#1f4e40"][k], ["#7fb27c", "#4b8463", "#1f4d40", "#0b2421"][k]]); poly(c, [[x, 0], [x + w, 0], [x + w * 1.25, H * (0.62 + k * 0.1)], [x - w * 0.25, H * (0.62 + k * 0.1)]]); c.fill(); if (k > 1) leaves(c, x, r.in(0, H * 0.35), 220, 150, 190, r, ["#3f8a58", "#8cc36c", "#1f5a48", "#c9e688"], 15); }
    c.fillStyle = linear(c, 0, H * 0.66, 0, H, ["#6fa858", "#2f6b48", "#123a30"]); c.beginPath(); c.moveTo(0, H * 0.74); c.quadraticCurveTo(W * 0.5, H * 0.66, W, H * 0.76); c.lineTo(W, H); c.lineTo(0, H); c.fill();
    c.fillStyle = linear(c, 0, H * 0.7, 0, H, ["#d6e2a4", "#7c9c66", "#3a5a44"]); c.beginPath(); c.moveTo(W * 0.47, H * 0.71); c.quadraticCurveTo(W * 0.62, H * 0.82, W * 0.3, H); c.lineTo(W * 0.74, H); c.quadraticCurveTo(W * 0.74, H * 0.82, W * 0.53, H * 0.71); c.fill();
    c.save(); c.globalCompositeOperation = "screen"; for (let i = 0; i < 9; i++) { const x = r.in(W * 0.05, W * 0.95); c.fillStyle = linear(c, x, 0, x - 220, H * 0.9, ["rgba(255,255,205,.5)", "rgba(240,255,190,0)"]); poly(c, [[x, -20], [x + r.in(30, 92), -20], [x - r.in(120, 240), H * 0.95], [x - r.in(260, 340), H * 0.95]]); c.fill(); } c.restore();
    figure(c, W * 0.49, H * 0.88, 270, { hair: "#5a3a2c", top: "#fbf4dc", skirt: "#d9664a", skin: "#f0c5a4", rim: "#fdffd8", rimSide: 1 });
    leaves(c, W * 0.1, H * 0.95, 260, 130, 260, r, ["#0f352d", "#1f5a42", "#3c8456"], 24); leaves(c, W * 0.95, H * 0.98, 230, 120, 220, r, ["#0f352d", "#1f5a42", "#3c8456"], 24);
    for (let i = 0; i < 50; i++) bokeh(c, r() * W, r() * H * 0.8, r.in(3, 15), "#fbffd0", r.in(0.2, 0.7));
    finish(c, W, H, r, { ba: 0.3, floor: 180, v: "#0c2f28", va: 0.45 });
  } };

  S["dusk-mauve"] = { w: 1300, h: 760, seed: 52, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.62, ["#6d6480", "#8d8098", "#b7a3af", "#dcc4c2"]));
    for (let i = 0; i < 8; i++) wisps(c, r.in(0, W), H * r.in(0.08, 0.5), r.in(420, 980), r.in(50, 130), r, { shade: "#7a6e8c", body: "#a593aa", light: "#ead3cf", dir: 1, puffs: 54 });
    glow(c, W * 0.64, H * 0.56, 420, "#ffe9d8", 0.6);
    c.fillStyle = "#77698a"; c.beginPath(); c.moveTo(0, H * 0.62); c.lineTo(0, H * 0.56); c.quadraticCurveTo(W * 0.16, H * 0.5, W * 0.36, H * 0.62); c.fill();
    reflect(c, W, H, H * 0.62, r, { wobble: 12, dim: 0.9, tint: "rgba(92,82,112,.26)" });
    c.fillStyle = "#4d445e"; c.beginPath(); c.moveTo(W, H); c.lineTo(W, H * 0.84); c.quadraticCurveTo(W * 0.72, H * 0.83, W * 0.5, H); c.fill();
    figure(c, W * 0.8, H * 0.9, 300, { hair: "#3c3350", top: "#d9cdd6", skirt: "#6d6086", skin: "#d9b6b4", rim: "#fbe6dc", rimSide: -1, blow: -10 });
    finish(c, W, H, r, { ba: 0.2, floor: 190, v: "#4c4260", va: 0.35 });
  } };

  S["snow-white"] = { w: 1300, h: 820, seed: 61, paint(c, W, H, r) {
    fill(c, W, H, linear(c, 0, 0, 0, H * 0.6, ["#e6ecf3", "#f6f8fb", "#ffffff"]));
    for (let k = 0; k < 3; k++) for (let i = 0; i < 16; i++) { const x = r() * W; const y = H * (0.5 + k * 0.035); const s = r.in(30, 64) * (1 + k * 0.4); c.fillStyle = ["#dfe6ee", "#c6d2df", "#a4b4c8"][k]; for (let q = 0; q < 4; q++) { poly(c, [[x, y - s * (2.2 - q * 0.42)], [x + s * (0.24 + q * 0.12), y - s * (1.5 - q * 0.45)], [x - s * (0.24 + q * 0.12), y - s * (1.5 - q * 0.45)]]); c.fill(); } }
    c.fillStyle = linear(c, 0, H * 0.54, 0, H, ["#ffffff", "#f4f7fb", "#e2e9f2"]); c.beginPath(); c.moveTo(0, H * 0.57); c.quadraticCurveTo(W * 0.4, H * 0.51, W, H * 0.59); c.lineTo(W, H); c.lineTo(0, H); c.fill();
    for (let i = 0; i < 26; i++) { const t = i / 26; const x = W * 0.62 - 240 * t + Math.sin(t * 5) * 34; const y = H * 0.83 + (H * 0.2) * t; c.fillStyle = "rgba(150,170,200,.45)"; oval(c, x + (i % 2 ? 10 : -10), y, 6 + 7 * t, 3 + 3 * t); c.fill(); }
    figure(c, W * 0.62, H * 0.84, 300, { hair: "#2d2a3c", top: "#d63a40", skirt: "#c93039", skin: "#f3d2c6", long: true, rim: "#ffffff", rimSide: -1, blow: 6 });
    for (let i = 0; i < 160; i++) { c.globalAlpha = r.in(0.5, 1); c.fillStyle = r() < 0.5 ? "#ffffff" : "#dfe7f0"; const s = r.in(1.2, 5); oval(c, r() * W, r() * H, s, s); c.fill(); } c.globalAlpha = 1;
    finish(c, W, H, r, { ba: 0, va: 0, g: 3 });
  } };

  window.Scenes = S;
})();
