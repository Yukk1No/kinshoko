// 半身像的衣服、背景与头饰。
const Wear = (() => {
  const { layer, form, lin, rad, glow, fade, mix, ink, cloud } = B;
  const shoulders = (cx, by, spread = 330, drop = 196) => (c) => {
    c.moveTo(cx - 96, by + 86);
    c.bezierCurveTo(cx - 190, by + 118, cx - spread, by + 130, cx - spread - 60, by + drop + 60);
    c.lineTo(cx - spread - 130, by + 900);
    c.lineTo(cx + spread + 130, by + 900);
    c.lineTo(cx + spread + 60, by + drop + 60);
    c.bezierCurveTo(cx + spread, by + 130, cx + 190, by + 118, cx + 96, by + 86);
    c.bezierCurveTo(cx + 60, by + 170, cx - 60, by + 170, cx - 96, by + 86);
  };
  const folds = (c, r, cx, by, col) => {
    for (let i = 0; i < 20; i++) {
      const d = i % 2 ? 1 : -1;
      const x = cx + d * r.in(120, 350);
      const y = by + r.in(130, 330);
      layer(c, (q) => ink(q, [[x, y], [x - d * r.in(20, 70), y + r.in(70, 140)], [x - d * r.in(-10, 90), y + r.in(180, 300)]], r.in(12, 34), i % 3 ? col.dark : col.light), { op: "source-atop", alpha: 0.6, blur: i % 4 ? 3 : 9 });
    }
  };
  const top = (ctx, { cx, by, r, L }, col) =>
    form(ctx, shoulders(cx, by), col.base, (c) => {
      c.fillStyle = lin(c, cx + 380 * L, by, cx - 420 * L, by + 260, [[0, col.light], [0.4, fade(col.base, 0)], [1, fade(col.dark, 0.95)]]);
      c.fillRect(0, by - 100, 1000, 1200);
      folds(c, r, cx, by, col);
    });
  const bow = (ctx, x, y, s, col) => {
    for (const d of [-1, 1]) {
      form(ctx, (c) => { c.moveTo(x, y); c.bezierCurveTo(x + d * s * 0.2, y + s * 0.6, x + d * s * 0.5, y + s * 1.2, x + d * s * 0.36, y + s * 1.9); c.lineTo(x + d * s * 0.76, y + s * 1.7); c.bezierCurveTo(x + d * s * 0.8, y + s, x + d * s * 0.5, y + s * 0.4, x, y); }, col.dark, (c) => { c.fillStyle = lin(c, x, y, x + d * s, y + s * 1.6, [[0, col.dark], [1, col.base]]); c.fillRect(x - s * 2, y - s, s * 4, s * 4); });
      form(ctx, (c) => { c.moveTo(x, y); c.bezierCurveTo(x + d * s * 0.4, y - s * 0.8, x + d * s * 1.3, y - s * 0.7, x + d * s * 1.24, y); c.bezierCurveTo(x + d * s * 1.3, y + s * 0.66, x + d * s * 0.4, y + s * 0.5, x, y); }, col.base, (c) => {
        c.fillStyle = lin(c, x, y - s * 0.6, x + d * s * 0.6, y + s * 0.6, [[0, col.light], [0.5, col.base], [1, col.dark]]);
        c.fillRect(x - s * 2, y - s, s * 4, s * 3);
        for (const o of [-0.26, 0.06, 0.3]) ink(c, [[x + d * s * 0.1, y], [x + d * s * 0.5, y + o * s * 0.8], [x + d * s, y + o * s * 1.4]], s * 0.09, fade(col.dark, 0.8));
        ink(c, [[x + d * s * 0.3, y - s * 0.3], [x + d * s * 0.7, y - s * 0.42], [x + d * s * 1.08, y - s * 0.26]], s * 0.08, "#ffffff");
      });
    }
    form(ctx, (c) => c.ellipse(x, y, s * 0.2, s * 0.26, 0, 0, 7), col.base, (c) => { c.fillStyle = rad(c, x - 6, y - 8, s * 0.36, [[0, col.light], [1, col.dark]]); c.fillRect(x - s, y - s, s * 2, s * 2); });
  };
  const sailor = (main, collar, ribbon) => (ctx, k) => {
    const { cx, by } = k;
    top(ctx, k, main);
    const flap = (d) => (c) => { c.moveTo(cx + d * 74, by + 62); c.bezierCurveTo(cx + d * 190, by + 96, cx + d * 250, by + 128, cx + d * 262, by + 186); c.bezierCurveTo(cx + d * 200, by + 250, cx + d * 90, by + 330, cx, by + 380); c.bezierCurveTo(cx + d * 40, by + 280, cx + d * 80, by + 180, cx + d * 74, by + 62); };
    for (const d of [-1, 1]) {
      layer(ctx, (c) => { c.translate(4, 14); c.fillStyle = main.dark; c.beginPath(); flap(d)(c); c.fill(); }, { op: "multiply", alpha: 0.8, blur: 7 });
      form(ctx, flap(d), collar.base, (c) => {
        c.fillStyle = lin(c, cx + 250 * d, by + 90, cx, by + 380, [[0, d === k.L ? collar.light : collar.base], [1, collar.dark]]);
        c.fillRect(0, by - 50, 1000, 600);
        for (const o of [16, 30]) { c.lineWidth = 6; c.strokeStyle = collar.line; c.beginPath(); c.moveTo(cx + d * (262 - o * 1.2), by + 150 - o * 0.3); c.bezierCurveTo(cx + d * (252 - o * 1.2), by + 200 - o, cx + d * (90 - o * 0.3), by + 322 - o, cx + d * 6, by + 376 - o * 1.7); c.stroke(); }
      });
    }
    bow(ctx, cx, by + 368, 104, ribbon);
  };
  const dress = (main, ribbon) => (ctx, k) => {
    top(ctx, k, main);
    const { cx, by } = k;
    for (let i = 0; i < 15; i++) {
      const t = (i / 14) * 2 - 1;
      const x = cx + t * 210;
      const y = by + 176 - Math.abs(t) ** 2 * 62;
      form(ctx, (c) => { c.moveTo(x - 23, y - 22); c.quadraticCurveTo(x - 34, y + 30, x, y + 38); c.quadraticCurveTo(x + 34, y + 30, x + 23, y - 22); }, "#fffafc", (c) => { c.fillStyle = lin(c, x - 26, y, x + 26, y + 30, [[0, "#ffffff"], [1, mix(main.light, "#b9a9d0", 0.4)]]); c.fillRect(x - 50, y - 40, 100, 90); ink(c, [[x, y - 20], [x - 4, y + 34]], 5, fade(main.dark, 0.5)); });
    }
    bow(ctx, cx, by + 226, 84, ribbon);
  };
  const kimono = (main, inner, motif) => (ctx, k) => {
    const { cx, by, r } = k;
    top(ctx, k, main);
    layer(ctx, (c) => {
      c.beginPath(); shoulders(cx, by)(c); c.clip();
      for (let i = 0; i < 24; i++) {
        const [x, y, s] = [r.in(60, 940), by + r.in(150, 560), r.in(18, 42)];
        for (let q = 0; q < 5; q++) { const a = (q / 5) * 6.283 + i; c.fillStyle = r.pick(motif); c.beginPath(); c.ellipse(x + Math.cos(a) * s * 0.6, y + Math.sin(a) * s * 0.6, s * 0.52, s * 0.42, a, 0, 7); c.fill(); }
        c.fillStyle = "#ffe9a8"; c.beginPath(); c.arc(x, y, s * 0.2, 0, 7); c.fill();
      }
    }, { alpha: 0.9 });
    const band = (d, w, col, o) => form(ctx, (c) => { c.moveTo(cx + d * (84 + o), by + 60); c.bezierCurveTo(cx + d * (120 + o), by + 180, cx - d * 20, by + 330, cx - d * (150 - o), by + 480); c.lineTo(cx - d * (150 - o) + d * w * 1.5, by + 520); c.bezierCurveTo(cx + d * (40 + w), by + 370, cx + d * (150 + w * 0.6 + o), by + 200, cx + d * (100 + w * 0.7 + o), by + 70); }, col.base, (c) => { c.fillStyle = lin(c, cx + d * 140, by + 60, cx - d * 120, by + 480, [[0, col.light], [0.5, col.base], [1, col.dark]]); c.fillRect(0, by, 1000, 700); });
    band(-1, 34, inner, 0); band(-1, 66, main, 30); band(1, 34, inner, 0); band(1, 66, main, 30);
  };
  const knit = (main) => (ctx, k) => {
    const { cx, by } = k;
    top(ctx, k, main);
    form(ctx, (c) => { c.moveTo(cx - 104, by + 20); c.bezierCurveTo(cx - 60, by + 62, cx + 60, by + 62, cx + 104, by + 20); c.bezierCurveTo(cx + 132, by + 80, cx + 142, by + 130, cx + 122, by + 160); c.bezierCurveTo(cx + 60, by + 214, cx - 60, by + 214, cx - 122, by + 160); c.bezierCurveTo(cx - 142, by + 130, cx - 132, by + 80, cx - 104, by + 20); }, main.base, (c) => {
      c.fillStyle = lin(c, cx + 140 * k.L, by, cx - 140 * k.L, by + 170, [[0, main.light], [0.5, main.base], [1, main.dark]]);
      c.fillRect(0, by - 40, 1000, 300);
      for (let i = -13; i <= 13; i++) ink(c, [[cx + i * 9, by + 20], [cx + i * 10.5, by + 110], [cx + i * 9.6, by + 214]], 5, fade(i % 2 ? main.dark : main.light, 0.75), () => 1);
    });
  };

  // 背景
  const soft = (a, b, spots, n = 40) => (ctx, W, H, r) => {
    ctx.fillStyle = lin(ctx, 0, 0, W * 0.4, H, [[0, a], [1, b]]);
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < n; i++) {
      const s = r.in(20, 110);
      layer(ctx, (c) => {
        const [x, y] = [r.in(0, W), r.in(0, H)];
        const col = r.pick(spots);
        c.fillStyle = rad(c, x, y, s, [[0, fade(col, 0.5)], [0.86, fade(col, 0.75)], [1, fade(col, 0)]]);
        c.fillRect(x - s, y - s, s * 2, s * 2);
      }, { blur: r.in(2, 9), alpha: r.in(0.25, 0.7) });
    }
  };
  const skyBg = (stops, clouds) => (ctx, W, H, r) => {
    ctx.fillStyle = lin(ctx, 0, 0, 0, H, stops);
    ctx.fillRect(0, 0, W, H);
    cloud(ctx, r, { x: W * 0.16, y: H * 0.74, w: W * 0.9, h: H * 0.46, n: 90, ...clouds });
    cloud(ctx, r, { x: W * 0.9, y: H * 0.62, w: W * 0.72, h: H * 0.36, n: 80, ...clouds });
  };
  const windowBg = (wall, pane, light) => (ctx, W, H) => {
    ctx.fillStyle = lin(ctx, 0, 0, W, H, [[0, wall], [1, mix(wall, "#1b1830", 0.45)]]);
    ctx.fillRect(0, 0, W, H);
    layer(ctx, (c) => {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) { c.fillStyle = lin(c, 0, 0, 0, 900, [[0, pane[0]], [1, pane[1]]]); c.fillRect(40 + i * 190, -40 + j * 236, 172, 218); }
    }, { blur: 5 });
    glow(ctx, 280, 300, 760, light, 0.7);
    layer(ctx, (c) => { c.fillStyle = lin(c, 640, 0, 1000, 0, [[0, fade("#ffffff", 0.16)], [1, fade("#ffffff", 0.5)]]); for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(640 + i * 78, -10); c.quadraticCurveTo(700 + i * 74, 600, 620 + i * 86, 1340); c.lineTo(662 + i * 86, 1340); c.quadraticCurveTo(744 + i * 74, 600, 690 + i * 78, -10); c.fill(); } }, { blur: 9 });
  };

  // 头饰，画在头的坐标里
  const hairpin = (col, side = 1) => (c, r) => {
    for (let k = 0; k < 3; k++) {
      const [x, y, s] = [side * (150 + k * 26), -150 + k * 42, 34 - k * 7];
      for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283 + k; form(c, (q) => q.ellipse(x + Math.cos(a) * s * 0.66, y + Math.sin(a) * s * 0.66, s * 0.6, s * 0.44, a, 0, 7), col.base, (q) => { q.fillStyle = rad(q, x, y, s * 1.3, [[0, col.dark], [0.6, col.base], [1, col.light]]); q.fillRect(x - s * 2, y - s * 2, s * 4, s * 4); }); }
      c.fillStyle = "#ffe08a"; c.beginPath(); c.arc(x, y, s * 0.24, 0, 7); c.fill();
    }
  };
  const ribbonOn = (col, side = 1) => (c) => bow(c, side * 168, -214, 74, col);
  const phones = (col) => (c) => {
    c.lineWidth = 24; c.strokeStyle = col.dark; c.beginPath(); c.arc(0, -60, 246, Math.PI * 1.04, Math.PI * 1.96); c.stroke();
    c.lineWidth = 13; c.strokeStyle = col.light; c.beginPath(); c.arc(0, -63, 247, Math.PI * 1.06, Math.PI * 1.94); c.stroke();
    for (const d of [-1, 1]) form(c, (q) => q.ellipse(d * 236, 6, 46, 72, 0, 0, 7), col.base, (q) => { q.fillStyle = lin(q, d * 200, -60, d * 280, 70, [[0, col.light], [0.6, col.base], [1, col.dark]]); q.fillRect(-340, -100, 680, 220); q.lineWidth = 8; q.strokeStyle = col.light; q.beginPath(); q.ellipse(d * 240, 6, 24, 44, 0, 0, 7); q.stroke(); });
  };
  const ears = (h, inner) => (c) => {
    for (const d of [-1, 1]) {
      form(c, (q) => { q.moveTo(d * 74, -292); q.quadraticCurveTo(d * 130, -400, d * 196, -430); q.quadraticCurveTo(d * 236, -330, d * 212, -196); }, h.base, (q) => { q.fillStyle = lin(q, 0, -430, 0, -200, [[0, h.light], [1, h.dark]]); q.fillRect(-300, -450, 600, 300); });
      form(c, (q) => { q.moveTo(d * 112, -294); q.quadraticCurveTo(d * 150, -366, d * 186, -392); q.quadraticCurveTo(d * 206, -310, d * 196, -236); }, inner, (q) => { for (let i = 0; i < 9; i++) ink(q, [[d * (112 + i * 9), -240], [d * (140 + i * 6), -320], [d * 184, -380]], 7, fade("#ffffff", 0.35)); });
    }
  };
  return { sailor, dress, kimono, knit, soft, skyBg, windowBg, hairpin, ribbonOn, phones, ears, bow };
})();
