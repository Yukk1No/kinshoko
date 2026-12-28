// 场景与静物：天空、海、夜街、林间、雪夜、花、金鱼。
const Places = (() => {
  const { rng, layer, form, lin, rad, glow, fade, mix, taper, ink, cloud } = B;

  const grass = (ctx, r, { y, W, H, colors, n = 900, tall = 90, wind = 0.35 }) => {
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const yy = y + t * (H - y) + r.in(-14, 14);
      const x = r.in(-40, W + 40);
      const h = tall * (0.45 + t * 1.3) * r.in(0.6, 1.25);
      const c = mix(r.pick(colors), colors[0], 1 - t * 0.9);
      ink(ctx, [[x, yy + h * 0.2], [x + h * wind * 0.3, yy - h * 0.5], [x + h * wind * r.in(0.8, 1.6), yy - h]], 3 + t * 8, c, (k) => 1 - k);
    }
  };
  /** 小人的背影：裙子、长发被风带起。大小按头到脚 300。 */
  const figure = (ctx, r, { x, y, s, hair, dress, skin, lit, L = 1, umbrella }) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    const unit = ctx.unit;
    ctx.unit *= s;
    for (const d of [-1, 1]) {
      ink(ctx, [[d * 11, -100], [d * 13, -50], [d * 12, -6]], 17, skin, (t) => 1 - t * 0.4);
      ink(ctx, [[d * 12, -34], [d * 13, -4]], 15, mix(hair.dark, "#20202c", 0.5), () => 1);
    }
    // 上身与裙摆
    form(ctx, (c) => {
      c.moveTo(-22, -212);
      c.bezierCurveTo(-30, -180, -20, -165, -22, -150);
      c.bezierCurveTo(-44, -118, -58, -98, -64, -78);
      c.bezierCurveTo(-30, -66, 20, -62, 92, -86);
      c.bezierCurveTo(60, -112, 34, -130, 22, -150);
      c.bezierCurveTo(20, -168, 28, -185, 22, -212);
      c.closePath();
    }, dress.base, (c) => {
      c.fillStyle = lin(c, -60 * L, 0, 80 * L, 0, [[0, fade(dress.dark, 0.9)], [0.55, fade(dress.dark, 0)], [1, fade(dress.light, 0.9)]]);
      c.fillRect(-120, -240, 260, 240);
      for (let i = 0; i < 9; i++) ink(c, [[-14 + i * 3.5, -150], [-40 + i * 13, -108], [-60 + i * 18, -66]], 6, fade(i % 2 ? dress.dark : dress.light, 0.7));
    });
    ink(ctx, [[-24, -204], [-44, -168], [-36, -130]], 13, dress.base);
    ink(ctx, [[24, -204], [40, -170], [52, -138]], 13, mix(dress.base, dress.light, 0.5));
    // 头与头发
    form(ctx, (c) => c.ellipse(0, -246, 31, 35, 0, 0, 7), hair.base, (c) => {
      c.fillStyle = rad(c, 14 * L, -262, 52, [[0, hair.light], [0.5, fade(hair.base, 0)], [1, fade(hair.dark, 0.8)]]);
      c.fillRect(-60, -300, 120, 110);
    });
    for (let i = 0; i < 17; i++) {
      const u = (i / 16) * 2 - 1;
      ink(ctx, [[u * 22, -262], [u * 34 + 4, -222], [u * 30 + 28, -168 + r.in(-12, 12)], [u * 26 + 74 + r.in(-8, 26), -128 + r.in(-26, 26)]], 15, mix(r.pick([hair.base, hair.dark, hair.base, hair.light]), hair.base, 0.3), (t) => 0.35 + Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.2)) * 0.65);
    }
    if (lit) for (let i = 0; i < 6; i++) ink(ctx, [[20 + i * 2, -270 + i * 3], [40 + i * 3, -220], [62 + i * 6, -164]], 2.4, lit);
    if (umbrella) {
      ink(ctx, [[30, -150], [14, -330]], 4, "#e8e4f0", () => 1);
      layer(ctx, (c) => {
        c.unit = ctx.unit;
        form(c, (q) => {
          q.moveTo(-118, -296);
          q.bezierCurveTo(-100, -392, 100, -400, 142, -308);
          q.quadraticCurveTo(116, -322, 92, -304);
          q.quadraticCurveTo(64, -326, 36, -302);
          q.quadraticCurveTo(6, -326, -26, -300);
          q.quadraticCurveTo(-56, -322, -80, -298);
          q.quadraticCurveTo(-100, -312, -118, -296);
        }, umbrella.base, (q) => {
          q.fillStyle = lin(q, -110, -380, 130, -300, [[0, umbrella.light], [0.55, fade(umbrella.base, 0)], [1, umbrella.dark]]);
          q.fillRect(-150, -420, 320, 150);
          for (const e of [-80, -26, 36, 92]) ink(q, [[12, -384], [e * 0.7 + 4, -350], [e, -300]], 3, fade(umbrella.line, 0.8), () => 1);
        });
      }, { alpha: umbrella.alpha });
    }
    ctx.unit = unit;
    ctx.restore();
  };

  function sky(ctx, p) {
    const [W, H] = p.size;
    const r = rng(p.seed);
    ctx.fillStyle = lin(ctx, 0, 0, W * 0.1, H * 0.86, p.sky);
    ctx.fillRect(0, 0, W, H);
    if (p.stars)
      for (let i = 0; i < p.stars; i++) {
        const [x, y] = [r.in(0, W), H * 0.8 * r() ** 1.4];
        const s = r() ** 5 * 3.6 + 0.7;
        ctx.fillStyle = fade(r.pick(["#ffffff", "#ffe9c4", "#cfe0ff"]), r.in(0.35, 1));
        ctx.beginPath();
        ctx.arc(x, y, s, 0, 7);
        ctx.fill();
        if (s > 2.6) glow(ctx, x, y, s * 9, "#dfe8ff", 0.6);
      }
    if (p.milky)
      for (let i = 0; i < 70; i++) {
        const t = i / 69;
        glow(ctx, W * (0.05 + t * 0.95) + r.in(-60, 60), H * (0.66 - t * 0.62) + r.in(-60, 60), r.in(60, 170), r.pick(p.milky), 0.2);
      }
    if (p.sun) {
      const [sx, sy, sr, sc] = p.sun;
      glow(ctx, sx * W, sy * H, sr * 5.5, sc, 0.85);
      ctx.fillStyle = "#fffdf2";
      ctx.beginPath();
      ctx.arc(sx * W, sy * H, sr * 0.42, 0, 7);
      ctx.fill();
      glow(ctx, sx * W, sy * H, sr, "#ffffff", 0.9);
    }
    // 高处的卷云
    layer(ctx, (c) => {
      for (let i = 0; i < 34; i++) {
        const [x, y] = [r.in(-100, W), r.in(0.03, 0.42) * H];
        const l = r.in(120, 420);
        ink(c, [[x, y], [x + l * 0.5, y - l * 0.09], [x + l, y - l * 0.24]], r.in(4, 20), fade(p.clouds.lit, r.in(0.08, 0.32)));
      }
    }, { blur: 3 });
    for (const [x, y, w, h, n] of p.towers) cloud(ctx, r, { x: x * W, y: y * H, w: w * W, h: h * H, n: n ?? 120, ...p.clouds });
    // 远山与地平线的雾
    p.hills?.forEach(([y, amp, color], i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) ctx.lineTo(x, y * H - amp * H * (0.5 + 0.35 * Math.sin(x * 0.0042 + i * 2.3 + p.seed) + 0.15 * Math.sin(x * 0.013 + i) + 0.03 * Math.sin(x * 0.06 + i * 3)));
      ctx.lineTo(W, H);
      ctx.fill();
    });
    if (p.ground) {
      const { y, colors, tall, n } = p.ground;
      form(ctx, (c) => {
        c.moveTo(0, y * H + 40);
        c.bezierCurveTo(W * 0.3, y * H - 70, W * 0.7, y * H - 60, W, y * H + 70);
        c.lineTo(W, H);
        c.lineTo(0, H);
      }, colors[0], (c) => {
        c.fillStyle = lin(c, 0, y * H - 60, 0, H, [[0, colors[2]], [0.3, colors[1]], [1, colors[0]]]);
        c.fillRect(0, 0, W, H);
      });
      p.fig && figure(ctx, r, { ...p.fig, x: p.fig.x * W, y: p.fig.y * H });
      grass(ctx, r, { y: y * H + 26, W, H, colors, tall: tall ?? 80, n: n ?? 1000 });
      if (p.blossoms)
        for (let i = 0; i < 240; i++) {
          const t = r() ** 0.8;
          const [x, yy] = [r.in(0, W), y * H + 20 + t * (H - y * H)];
          const s = 4 + t * 17;
          const c = r.pick(p.blossoms);
          for (let k = 0; k < 5; k++) {
            ctx.fillStyle = fade(mix(c, "#ffffff", r.in(0, 0.35)), 0.94);
            ctx.beginPath();
            const a = (k / 5) * Math.PI * 2 + i;
            ctx.ellipse(x + Math.cos(a) * s * 0.55, yy + Math.sin(a) * s * 0.36, s * 0.5, s * 0.34, a, 0, 7);
            ctx.fill();
          }
          ctx.fillStyle = "#f7d774";
          ctx.beginPath();
          ctx.ellipse(x, yy, s * 0.2, s * 0.15, 0, 0, 7);
          ctx.fill();
        }
    } else if (p.fig) figure(ctx, r, { ...p.fig, x: p.fig.x * W, y: p.fig.y * H });
    p.petals && petals(ctx, r, W, H, p.petals);
    B.finish(ctx, W, H, p.finish);
  }
  const petals = (ctx, r, W, H, { colors, n = 60, size = 13 }) => {
    for (let i = 0; i < n; i++) {
      const near = r() < 0.16;
      const s = size * (near ? r.in(2, 3.6) : r.in(0.5, 1.25));
      layer(ctx, (c) => {
        c.translate(r.in(0, W), r.in(0, H));
        c.rotate(r.in(0, 7));
        c.scale(1, r.in(0.35, 0.9));
        c.fillStyle = lin(c, 0, -s, 0, s, [[0, colors[0]], [1, colors[1]]]);
        c.beginPath();
        c.moveTo(0, -s);
        c.bezierCurveTo(s, -s * 0.6, s * 0.7, s * 0.7, 0, s);
        c.bezierCurveTo(-s * 0.7, s * 0.7, -s, -s * 0.6, 0, -s);
        c.fill();
      }, { blur: near ? 5 : 0.6, alpha: near ? 0.72 : 0.95 });
    }
  };

  function sea(ctx, p) {
    const [W, H] = p.size;
    const r = rng(p.seed);
    const hz = H * (p.horizon ?? 0.56);
    ctx.fillStyle = lin(ctx, 0, 0, 0, hz, p.sky);
    ctx.fillRect(0, 0, W, hz + 2);
    const [sx, sy] = [p.sun[0] * W, p.sun[1] * H];
    glow(ctx, sx, sy, W * 0.52, p.sun[2], 0.9);
    glow(ctx, sx, sy, W * 0.16, "#fff4d6", 1);
    ctx.fillStyle = "#fffbea";
    ctx.beginPath();
    ctx.arc(sx, sy, W * 0.026, 0, 7);
    ctx.fill();
    for (const [x, y, w, h, n] of p.towers) cloud(ctx, r, { x: x * W, y: y * H, w: w * W, h: h * H, n: n ?? 90, lx: Math.sign(sx - x * W) * 0.6, ly: 0.35, ...p.clouds });
    // 横着的薄云带，底边被太阳照亮
    for (let i = 0; i < 16; i++) {
      const [x, y, l] = [r.in(-0.1, 0.9) * W, hz * r.in(0.42, 0.95), r.in(0.12, 0.42) * W];
      layer(ctx, (c) => {
        ink(c, [[x, y], [x + l * 0.4, y - 7], [x + l, y + 3]], r.in(9, 26), mix(p.clouds.dark, p.clouds.mid, r()));
        ink(c, [[x + 14, y + 7], [x + l * 0.45, y + 2], [x + l * 0.92, y + 8]], 5, p.clouds.lit);
      }, { blur: 3, alpha: 0.75 });
    }
    ctx.fillStyle = lin(ctx, 0, hz, 0, H, p.water);
    ctx.fillRect(0, hz, W, H - hz);
    // 海面：远处细密，近处宽长；太阳底下一道碎光
    for (let i = 0; i < 1500; i++) {
      const t = (i / 1500) ** 1.7;
      const y = hz + 2 + t * (H - hz);
      const x = r.in(-60, W + 60);
      const l = 16 + t * 190 * r.in(0.5, 1.3);
      const near = Math.exp(-(((x - sx) / (W * (0.05 + t * 0.2))) ** 2));
      const c = r() < near * 0.95 ? r.pick([p.glint, "#fff6dc", p.glint]) : r.pick(p.waves);
      ink(ctx, [[x, y], [x + l * 0.5, y - 1 - t * 7], [x + l, y + 1]], 1.4 + t * 9, fade(c, r.in(0.25, 0.85)));
    }
    p.land?.forEach(([x0, x1, h, color], i) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x0 * W, hz + 3);
      for (let x = x0 * W; x <= x1 * W; x += 5) {
        const t = (x - x0 * W) / ((x1 - x0) * W);
        ctx.lineTo(x, hz + 2 - h * H * Math.sin(Math.PI * t) ** 0.7 * (0.75 + 0.2 * Math.sin(x * 0.021 + i) + 0.07 * Math.sin(x * 0.11)));
      }
      ctx.lineTo(x1 * W, hz + 3);
      ctx.fill();
    });
    if (p.boat) {
      const [bx, by, s] = p.boat;
      ctx.save();
      ctx.translate(bx * W, by * H);
      ctx.scale(s, s);
      form(ctx, (c) => { c.moveTo(-60, 0); c.quadraticCurveTo(0, 26, 66, -4); c.lineTo(48, 24); c.quadraticCurveTo(0, 34, -42, 24); }, p.boatColor, null);
      form(ctx, (c) => { c.moveTo(2, -150); c.quadraticCurveTo(54, -70, 58, -14); c.lineTo(4, -10); }, "#fff3dd", (c) => { c.fillStyle = lin(c, 0, 0, 60, 0, [[0, fade(p.sun[2], 0.9)], [1, "#fff8ea"]]); c.fillRect(0, -160, 80, 160); });
      form(ctx, (c) => { c.moveTo(-3, -132); c.quadraticCurveTo(-42, -60, -46, -12); c.lineTo(-3, -10); }, p.sail, null);
      ink(ctx, [[0, -160], [0, 2]], 4, p.boatColor, () => 1);
      layer(ctx, (c) => { for (let i = 0; i < 12; i++) ink(c, [[-50 + r.in(-8, 8), 34 + i * 10], [0, 31 + i * 10], [50 + r.in(-8, 8), 35 + i * 10]], 6, fade(i % 2 ? p.boatColor : "#fff3dd", 0.55 - i * 0.04)); }, { blur: 1 });
      ctx.restore();
    }
    for (let i = 0; i < (p.birds ?? 0); i++) {
      const [x, y, s] = [r.in(0.12, 0.62) * W, r.in(0.12, 0.36) * H, r.in(9, 24)];
      for (const d of [-1, 1]) ink(ctx, [[x, y], [x + d * s * 0.6, y - s * 0.42], [x + d * s * 1.35, y - s * 0.08]], s * 0.2, "#fffaf0");
    }
    B.finish(ctx, W, H, p.finish);
  }

  function city(ctx, p) {
    const [W, H] = p.size;
    const r = rng(p.seed);
    const gy = H * 0.68;
    const vx = W * 0.5;
    ctx.fillStyle = lin(ctx, 0, 0, 0, gy, p.sky);
    ctx.fillRect(0, 0, W, H);
    glow(ctx, vx, gy - 60, W * 0.7, p.haze, 0.95);
    // 从远到近的楼
    for (let d = 7; d >= 0; d--) {
      const t = 1 - d / 8;
      for (const side of [-1, 1]) {
        const edge = vx + side * W * (0.05 + 0.44 * t ** 1.7);
        const w = W * (0.08 + 0.3 * t);
        const x0 = side < 0 ? edge - w : edge;
        const top = H * (0.38 - 0.42 * t + r.in(-0.04, 0.05));
        const base = mix(p.haze, p.wall, Math.min(1, 0.2 + t));
        ctx.fillStyle = lin(ctx, 0, top, 0, gy, [[0, mix(base, p.wall, 0.3)], [1, mix(base, p.haze, 0.34)]]);
        ctx.fillRect(x0, top, w, gy - top + 8);
        const cell = 9 + t * 17;
        for (let y = top + cell; y < gy - cell * 3; y += cell * 1.55)
          for (let x = x0 + cell * 0.5; x < x0 + w - cell; x += cell * 1.25)
            if (r() < 0.42) {
              ctx.fillStyle = fade(r.pick(p.windows), r.in(0.25, 0.95) * (0.45 + t * 0.55));
              ctx.fillRect(x, y, cell * 0.72, cell * 0.86);
            }
        // 店面的光
        ctx.fillStyle = fade(r.pick(p.windows), 0.72);
        ctx.fillRect(x0, gy - cell * 2.4, w, cell * 2);
        // 竖招牌
        if (d < 7) {
          const c = r.pick(p.neon);
          const sw = 13 + t * 38;
          const sh = 70 + t * 210;
          const sX = side < 0 ? edge - sw * 0.2 : edge - sw * 0.8;
          const sY = Math.max(30, top + (gy - top) * r.in(0.24, 0.42));
          glow(ctx, sX + sw / 2, sY + sh / 2, sh * 0.95, c, 0.6);
          ctx.fillStyle = mix(c, "#120a24", 0.66);
          ctx.fillRect(sX, sY, sw, sh);
          ctx.lineWidth = 2 + t * 2.4;
          ctx.strokeStyle = mix(c, "#ffffff", 0.45);
          ctx.strokeRect(sX + 3, sY + 3, sw - 6, sh - 6);
          const m = Math.max(2, Math.floor(sh / sw) - 1);
          for (let g = 0; g < m; g++) {
            const [gx, gY, gs] = [sX + sw / 2, sY + sw * 0.75 + g * ((sh - sw) / m) * 1.05, sw * 0.24];
            for (let q = 0; q < 4; q++) {
              const hor = q % 2 === 0;
              const o = r.in(-0.8, 0.8) * gs;
              ink(ctx, hor ? [[gx - gs, gY + o], [gx + gs, gY + o]] : [[gx + o, gY - gs], [gx + o, gY + gs]], 2 + t * 3, mix(c, "#ffffff", 0.75), () => 1);
            }
          }
        }
      }
    }
    // 电线
    for (let i = 0; i < 6; i++) ink(ctx, [[-10, H * (0.05 + i * 0.045)], [vx + r.in(-80, 80), H * (0.17 + i * 0.045)], [W + 10, H * (0.03 + i * 0.05)]], 2.6, fade("#0c0a18", 0.75), () => 1);
    // 湿地面：倒影被拉长、被水纹打碎
    const src = B.canvas(ctx.canvas.width, ctx.canvas.height);
    src.getContext("2d").drawImage(ctx.canvas, 0, 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, gy, W, H - gy);
    ctx.clip();
    ctx.fillStyle = p.wall;
    ctx.fillRect(0, gy, W, H - gy);
    const u = ctx.unit;
    for (let y = gy; y < H; y += 3) {
      const t = (y - gy) / (H - gy);
      const from = gy - (y - gy) * 1.7;
      if (from < 0) break;
      const wob = Math.sin(y * 0.09) * 7 * t + r.in(-5, 5) * t;
      ctx.globalAlpha = 0.86 - t * 0.35;
      ctx.drawImage(src, 0, from * u, W * u, 7 * u, wob, y, W, 4);
    }
    ctx.restore();
    ctx.fillStyle = lin(ctx, 0, gy, 0, H, [[0, fade(p.haze, 0.35)], [0.25, fade(p.wall, 0.1)], [1, fade("#0a0716", 0.6)]]);
    ctx.fillRect(0, gy, W, H - gy);
    if (p.fig) {
      layer(ctx, (c) => { c.unit = ctx.unit; c.translate(0, 2 * p.fig.y * H + 4); c.scale(1, -0.92); figure(c, rng(4), { ...p.fig, x: p.fig.x * W, y: p.fig.y * H }); }, { alpha: 0.36, blur: 3 });
      glow(ctx, p.fig.x * W, p.fig.y * H - 190, 260, p.haze, 0.5);
      figure(ctx, rng(4), { ...p.fig, x: p.fig.x * W, y: p.fig.y * H });
    }
    for (let i = 0; i < 260; i++) {
      const [x, y, l] = [r.in(0, W), r.in(-20, H), r.in(18, 74)];
      ink(ctx, [[x, y], [x - l * 0.13, y + l]], r.in(0.8, 2.2), fade("#e6ecff", r.in(0.12, 0.5)), () => 1);
    }
    for (let i = 0; i < 40; i++) {
      const [x, y] = [r.in(0, W), r.in(gy + 30, H)];
      ctx.strokeStyle = fade("#ffffff", r.in(0.15, 0.4));
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.ellipse(x, y, r.in(8, 24), r.in(2, 6), 0, 0, 7);
      ctx.stroke();
    }
    B.finish(ctx, W, H, p.finish);
  }

  function forest(ctx, p) {
    const [W, H] = p.size;
    const r = rng(p.seed);
    const [gx, gyy] = p.gap;
    ctx.fillStyle = rad(ctx, gx * W, gyy * H, W * 0.8, [[0, p.light], [0.32, p.far], [1, p.deep]]);
    ctx.fillRect(0, 0, W, H);
    const leaves = (x, y, spread, n, c, size, op = 0.8) => {
      for (let i = 0; i < n; i++) {
        const a = r.in(0, 7);
        const d = spread * Math.sqrt(r());
        ctx.fillStyle = fade(r.pick(c), op * r.in(0.5, 1));
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.62, size * r.in(0.5, 1.3), size * r.in(0.3, 0.7), r.in(0, 3), 0, 7);
        ctx.fill();
      }
    };
    for (let d = 0; d < 5; d++) {
      const t = d / 4;
      const c = mix(p.far, p.near, t * 0.95);
      for (let i = 0; i < 11 - d * 2; i++) {
        let x = r.in(-0.05, 1.05) * W;
        if (Math.abs(x - gx * W) < W * (0.06 + 0.1 * t)) x += Math.sign(x - gx * W || 1) * W * 0.17;
        const w = 12 + t * t * 92 + r.in(0, 8);
        const lean = r.in(-30, 30);
        const toward = Math.sign(gx * W - x);
        form(ctx, (q) => {
          q.moveTo(x - w * 0.8, H * (0.72 + t * 0.32));
          q.bezierCurveTo(x - w * 0.42, H * 0.5, x + lean - w * 0.42, H * 0.2, x + lean * 1.4 - w * 0.36, -20);
          q.lineTo(x + lean * 1.4 + w * 0.36, -20);
          q.bezierCurveTo(x + lean + w * 0.42, H * 0.2, x + w * 0.42, H * 0.5, x + w * 0.9, H * (0.72 + t * 0.32));
        }, c, (q) => {
          q.fillStyle = lin(q, x - toward * w * 0.5, 0, x + toward * w * 0.6, 0, [[0, fade(p.near, 0.7)], [0.6, fade(c, 0)], [1, fade(p.light, 0.62 - t * 0.12)]]);
          q.fillRect(x - w * 2, -30, w * 4, H * 1.2);
          for (let b = 0; b < 16 * t; b++) ink(q, [[x + r.in(-0.4, 0.4) * w, r.in(0, H)], [x + r.in(-0.4, 0.4) * w, r.in(0, H)]], 3, fade(p.near, 0.5));
        }, { blur: d === 4 ? 1.6 : (4 - d) * 0.5 });
      }
      for (let i = 0; i < 13; i++) {
        const x = r.in(-0.05, 1.05) * W;
        const open = Math.min(1, Math.abs(x - gx * W) / (W * 0.4));
        leaves(x, H * (0.03 + 0.16 * open * (0.4 + t)), 90 + t * 130, 70, [mix(c, p.leaf, 0.5), mix(p.leaf, p.light, 0.3), c], 8 + t * 17, 0.62);
      }
      ctx.fillStyle = lin(ctx, 0, H * (0.62 + t * 0.08), 0, H, [[0, fade(mix(p.ground, p.light, 0.5 - t * 0.4), 0)], [0.3, fade(mix(p.ground, p.light, 0.4 - t * 0.35), 0.75)], [1, fade(mix(p.ground, p.near, t * 0.6), 0.85)]]);
      ctx.fillRect(0, H * 0.6, W, H * 0.4);
    }
    // 从缺口斜下来的光
    for (let i = 0; i < 9; i++) {
      const x = gx * W + r.in(-0.16, 0.2) * W;
      const w = r.in(16, 74);
      layer(ctx, (c) => {
        c.fillStyle = lin(c, 0, 0, 0, H * 0.9, [[0, fade(p.light, 0.75)], [1, fade(p.light, 0)]]);
        c.beginPath();
        c.moveTo(x, -20);
        c.lineTo(x + w, -20);
        c.lineTo(x + w * 2.4 - H * 0.42, H * 0.95);
        c.lineTo(x - w * 0.6 - H * 0.42, H * 0.95);
        c.fill();
      }, { op: "screen", alpha: 0.3, blur: 12 });
    }
    // 地上的光斑与小路
    for (let i = 0; i < 90; i++) {
      const t = r();
      ctx.fillStyle = fade(p.light, r.in(0.1, 0.46));
      ctx.beginPath();
      ctx.ellipse(gx * W - H * 0.3 + r.in(-0.32, 0.34) * W, H * (0.72 + t * 0.26), 10 + t * 42 * r(), 3 + t * 8 * r(), 0, 0, 7);
      ctx.fill();
    }
    p.fig && figure(ctx, r, { ...p.fig, x: p.fig.x * W, y: p.fig.y * H });
    grass(ctx, r, { y: H * 0.84, W, H, colors: [p.near, mix(p.near, p.leaf, 0.5), mix(p.leaf, p.light, 0.25)], n: 520, tall: 46, wind: 0.15 });
    for (let i = 0; i < 90; i++) glow(ctx, r.in(0, W), r.in(0.2, 0.95) * H, r.in(4, 15), p.mote ?? p.light, r.in(0.3, 1));
    B.finish(ctx, W, H, p.finish);
  }

  function snow(ctx, p) {
    const [W, H] = p.size;
    const r = rng(p.seed);
    ctx.fillStyle = lin(ctx, 0, 0, 0, H * 0.66, p.sky);
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 420; i++) {
      const s = r() ** 6 * 3 + 0.7;
      ctx.fillStyle = fade("#ffffff", r.in(0.25, 0.95));
      ctx.beginPath();
      ctx.arc(r.in(0, W), r.in(0, H * 0.55), s, 0, 7);
      ctx.fill();
    }
    // 极光
    p.aurora?.forEach(([color, y, amp], k) => {
      for (let x = -20; x < W + 20; x += 7) {
        const yy = y * H + Math.sin(x * 0.005 + k * 2) * amp * H + Math.sin(x * 0.017 + k) * amp * H * 0.3;
        const h = H * (0.17 + 0.1 * Math.sin(x * 0.011 + k * 3) + 0.05 * Math.sin(x * 0.09));
        ctx.globalCompositeOperation = "screen";
        ctx.fillStyle = lin(ctx, 0, yy - h, 0, yy + h * 0.18, [[0, fade(color, 0)], [0.8, fade(color, 0.42)], [1, fade(color, 0)]]);
        ctx.fillRect(x, yy - h, 8, h * 1.2);
        ctx.globalCompositeOperation = "source-over";
      }
    });
    if (p.moon) {
      glow(ctx, p.moon[0] * W, p.moon[1] * H, 330, p.moonGlow, 0.85);
      ctx.fillStyle = "#fffaf0";
      ctx.beginPath();
      ctx.arc(p.moon[0] * W, p.moon[1] * H, 44, 0, 7);
      ctx.fill();
    }
    const ridge = (y, amp, c0, c1, k) => {
      const at = (x) => y * H - amp * H * (0.5 + 0.4 * Math.sin(x * 0.0031 * k + k * 1.7 + p.seed) + 0.16 * Math.sin(x * 0.0093 * k + k));
      form(ctx, (c) => { c.moveTo(-10, H); for (let x = -10; x <= W + 10; x += 6) c.lineTo(x, at(x)); c.lineTo(W + 10, H); }, c0, (c) => {
        c.fillStyle = lin(c, 0, (y - amp) * H, 0, (y + 0.24) * H, [[0, c0], [1, c1]]);
        c.fillRect(-10, 0, W + 20, H);
      });
      return at;
    };
    const pine = (x, y, s, c, cap) => {
      for (let k = 0; k < 6; k++) {
        const w = s * (0.13 + k * 0.066);
        const yy = y - s + k * s * 0.155;
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(x, yy - s * 0.12);
        ctx.lineTo(x + w, yy + s * 0.17);
        ctx.quadraticCurveTo(x, yy + s * 0.11, x - w, yy + s * 0.17);
        ctx.fill();
        ink(ctx, [[x - w * 0.86, yy + s * 0.145], [x - w * 0.3, yy + s * 0.03], [x, yy - s * 0.1]], s * 0.05, cap);
      }
    };
    ridge(0.6, 0.2, p.hill[0], p.hill[1], 1);
    const mid = ridge(0.68, 0.12, p.hill[1], p.hill[2], 1.6);
    for (let i = 0; i < 44; i++) { const x = r.in(0, W); pine(x, mid(x) + 14, r.in(34, 84), mix(p.pine, p.hill[1], 0.42), fade(p.hill[2], 0.6)); }
    const near = ridge(0.8, 0.09, p.hill[2], p.hill[3], 2.1);
    const house = (x, y, s) => {
      glow(ctx, x, y - s * 0.3, s * 2.5, p.lamp, 0.62);
      ctx.fillStyle = p.house;
      ctx.fillRect(x - s * 0.6, y - s * 0.6, s * 1.2, s * 0.62);
      for (const o of [-0.34, 0.12]) {
        ctx.fillStyle = p.lamp;
        ctx.fillRect(x + o * s, y - s * 0.44, s * 0.24, s * 0.26);
        ctx.fillStyle = "#fff6d8";
        ctx.fillRect(x + o * s + s * 0.03, y - s * 0.4, s * 0.08, s * 0.16);
      }
      form(ctx, (c) => { c.moveTo(x - s * 0.84, y - s * 0.52); c.quadraticCurveTo(x - s * 0.4, y - s * 0.96, x - s * 0.04, y - s * 1.2); c.quadraticCurveTo(x + s * 0.42, y - s * 0.92, x + s * 0.84, y - s * 0.5); c.quadraticCurveTo(x, y - s * 0.62, x - s * 0.84, y - s * 0.52); }, "#f4f3ff", (c) => {
        c.fillStyle = lin(c, x - s, 0, x + s, 0, [[0, "#ffffff"], [1, p.hill[1]]]);
        c.fillRect(x - s, y - s * 1.3, s * 2, s);
      });
      layer(ctx, (c) => { for (let k = 0; k < 7; k++) { c.fillStyle = fade("#f0ecff", 0.34 - k * 0.04); c.beginPath(); c.arc(x + s * 0.44 + k * s * 0.13, y - s * 1.24 - k * s * 0.28, s * (0.09 + k * 0.06), 0, 7); c.fill(); } }, { blur: 5 });
      // 窗光落在雪上
      layer(ctx, (c) => { c.fillStyle = p.lamp; c.beginPath(); c.ellipse(x, y + s * 0.2, s * 0.95, s * 0.15, 0, 0, 7); c.fill(); }, { op: "screen", alpha: 0.5, blur: 9 });
    };
    for (const [x, s] of p.houses) house(x * W, near(x * W) + s * 0.32, s);
    for (let i = 0; i < 15; i++) { const x = r() < 0.5 ? r.in(0, 0.26) * W : r.in(0.78, 1) * W; const y = H * r.in(0.84, 1.02); pine(x, y, r.in(130, 270), p.pine, "#eceaff"); }
    for (let i = 0; i < 300; i++) {
      const near2 = r() < 0.06;
      layer.skip = 1;
      ctx.fillStyle = fade("#ffffff", near2 ? 0.35 : r.in(0.4, 0.95));
      ctx.beginPath();
      ctx.arc(r.in(0, W), r.in(0, H), near2 ? r.in(9, 17) : r.in(1.2, 4), 0, 7);
      ctx.fill();
    }
    B.finish(ctx, W, H, p.finish);
  }

  /** 山茶：花瓣从外到里一圈圈叠。 */
  function flower(ctx, p) {
    const [W, H] = p.size;
    const r = rng(p.seed);
    ctx.fillStyle = rad(ctx, W * 0.7, H * 0.16, W * 1.1, [[0, p.bg[0]], [0.5, p.bg[1]], [1, p.bg[2]]]);
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 26; i++) layer(ctx, (c) => { c.fillStyle = r.pick([p.bg[0], p.petal.mid, p.leaf.light]); c.beginPath(); c.arc(r.in(0, W), r.in(0, H), r.in(24, 100), 0, 7); c.fill(); }, { blur: 20, alpha: 0.2 });
    const leaf = (x, y, len, a, blur) => {
      layer(ctx, (c) => {
        c.unit = ctx.unit;
        c.translate(x, y);
        c.rotate(a);
        form(c, (q) => { q.moveTo(0, 0); q.bezierCurveTo(len * 0.26, -len * 0.32, len * 0.72, -len * 0.27, len, 0); q.bezierCurveTo(len * 0.7, len * 0.22, len * 0.28, len * 0.27, 0, 0); }, p.leaf.base, (q) => {
          q.fillStyle = lin(q, 0, -len * 0.28, 0, len * 0.24, [[0, p.leaf.light], [0.46, p.leaf.base], [0.5, p.leaf.dark], [1, mix(p.leaf.dark, p.leaf.base, 0.4)]]);
          q.fillRect(0, -len, len, len * 2);
          for (let k = 1; k < 9; k++) for (const d of [-1, 1]) ink(q, [[len * k * 0.1, 0], [len * (k * 0.1 + 0.12), d * len * 0.13], [len * (k * 0.1 + 0.17), d * len * 0.24]], 3, fade(p.leaf.light, 0.55));
          ink(q, [[0, 0], [len, 0]], 5, p.leaf.light);
          layer(q, (z) => ink(z, [[len * 0.2, -len * 0.13], [len * 0.5, -len * 0.19], [len * 0.8, -len * 0.1]], len * 0.06, "#ffffff"), { op: "source-atop", alpha: 0.5, blur: 5 });
        });
      }, { blur });
    };
    const bloom = (x, y, R, open, turn) => {
      for (let i = 0; i < 9; i++) leaf(x, y, R * r.in(1.25, 1.75), (i / 9) * 7 + turn + r.in(-0.2, 0.2), 0);
      const rings = 7;
      for (let k = 0; k < rings; k++) {
        const t = k / (rings - 1);
        const n = Math.round(9 - t * 4);
        const d = R * (1 - t) * 0.6 * open;
        const s = R * (0.62 - t * 0.38);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + k * 0.62 + turn + r.in(-0.09, 0.09);
          layer(ctx, (c) => {
            c.unit = ctx.unit;
            c.translate(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.94);
            c.rotate(a);
            const shape = (q) => { q.moveTo(-s * 0.55, 0); q.bezierCurveTo(-s * 0.35, -s * 0.76, s * 0.62, -s * 0.8, s * 0.72, -s * 0.1); q.bezierCurveTo(s * 0.66, -s * 0.02, s * 0.66, s * 0.06, s * 0.74, s * 0.14); q.bezierCurveTo(s * 0.6, s * 0.8, -s * 0.36, s * 0.74, -s * 0.55, 0); };
            // 压在下一片上的影子
            layer(c, (q) => { q.translate(7, 11); q.fillStyle = p.petal.deep; q.beginPath(); shape(q); q.fill(); }, { blur: 8, alpha: 0.6 });
            form(c, shape, p.petal.mid, (q) => {
              q.fillStyle = rad(q, -s * 0.5, 0, s * 1.35, [[0, p.petal.deep], [0.42, p.petal.dark], [0.72, p.petal.mid], [1, p.petal.light]]);
              q.fillRect(-s * 2, -s * 2, s * 4, s * 4);
              const facing = Math.cos(a + 2.2) * 0.5 + 0.5;
              q.fillStyle = fade(facing > 0.5 ? p.petal.light : p.petal.dark, Math.abs(facing - 0.5) * 0.95);
              q.fillRect(-s * 2, -s * 2, s * 4, s * 4);
              for (let v = -5; v <= 5; v++) ink(q, [[-s * 0.4, v * s * 0.02], [s * 0.16, v * s * 0.075], [s * 0.66, v * s * 0.11]], 2.6, fade(v % 2 ? p.petal.dark : p.petal.light, 0.4));
              layer(q, (z) => { z.lineWidth = s * 0.05; z.strokeStyle = "#ffffff"; z.beginPath(); shape(z); z.stroke(); }, { op: "source-atop", alpha: 0.6, blur: 3 });
            });
          });
        }
      }
      for (let i = 0; i < 70; i++) {
        const a = r.in(0, 7);
        const d = R * 0.17 * Math.sqrt(r());
        const [ex, ey] = [x + Math.cos(a) * d * 1.3, y + Math.sin(a) * d * 1.2 - R * 0.02];
        ink(ctx, [[x + Math.cos(a) * d * 0.4, y + Math.sin(a) * d * 0.4], [ex, ey]], 4, p.stamen[0], () => 1);
        ctx.fillStyle = r.pick(p.stamen);
        ctx.beginPath();
        ctx.ellipse(ex, ey, 6, 5, a, 0, 7);
        ctx.fill();
      }
    };
    for (const [x, y, R, o, t, blur] of p.blooms) {
      if (blur) layer(ctx, (c) => { c.unit = ctx.unit; const keep = ctx; ctx = c; bloom(x * W, y * H, R * W, o, t); ctx = keep; }, { blur });
      else bloom(x * W, y * H, R * W, o, t);
    }
    for (let i = 0; i < 26; i++) {
      const [bx, by, bR] = p.blooms[p.blooms.length - 1];
      const [x, y, s] = [bx * W + r.in(-0.9, 0.9) * bR * W, by * H + r.in(-0.9, 0.9) * bR * W, r.in(4, 13)];
      ctx.fillStyle = fade(p.petal.deep, 0.35);
      ctx.beginPath(); ctx.ellipse(x + 2, y + 3, s, s * 0.9, 0, 0, 7); ctx.fill();
      ctx.fillStyle = rad(ctx, x + s * 0.3, y + s * 0.4, s, [[0, fade("#ffffff", 0.75)], [0.8, fade(p.petal.light, 0.35)], [1, fade("#ffffff", 0.5)]]);
      ctx.beginPath(); ctx.ellipse(x, y, s, s * 0.9, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(x - s * 0.34, y - s * 0.36, s * 0.24, 0, 7); ctx.fill();
    }
    B.finish(ctx, W, H, p.finish);
  }

  function fish(ctx, p) {
    const [W, H] = p.size;
    const r = rng(p.seed);
    ctx.fillStyle = lin(ctx, 0, 0, W * 0.6, H, p.water);
    ctx.fillRect(0, 0, W, H);
    // 水底的光网
    layer(ctx, (c) => {
      const pts = Array.from({ length: 90 }, () => [r.in(-0.1, 1.1) * W, r.in(-0.1, 1.1) * H]);
      for (const [x, y] of pts) for (const [a, b] of pts.filter(([a, b]) => Math.hypot(a - x, b - y) < 170 && a > x)) ink(c, [[x, y], [(x + a) / 2 + r.in(-26, 26), (y + b) / 2 + r.in(-26, 26)], [a, b]], r.in(3, 9), fade(p.caustic, 0.5), () => 0.6);
    }, { op: "screen", alpha: 0.5, blur: 3 });
    for (const [x, y, s, a, c0] of p.fish) {
      const f = p.colors[c0];
      const body = (c) => { c.moveTo(-150, 0); c.bezierCurveTo(-110, -74, 40, -86, 128, -18); c.bezierCurveTo(144, -4, 144, 6, 128, 20); c.bezierCurveTo(40, 80, -110, 66, -150, 0); };
      const paint = (c, shadow) => {
        const fin = (pts, w, col, al) => layer(c, (q) => {
          for (let i = 0; i < 13; i++) {
            const t = i / 12 - 0.5;
            ink(q, pts.map(([px, py], k) => [px + t * w * 0.2 * k, py + t * w * (0.16 + k * 0.62)]), w * 0.3, shadow ?? mix(col[0], col[1], Math.abs(t) * 2), (k) => 0.3 + k * 0.75 - Math.max(0, k - 0.86) * 5);
          }
        }, { alpha: al, blur: 0.8 });
        fin([[-120, 0], [-230, -40], [-340, -30], [-450, -86]], 74, f.fin, 0.72);
        fin([[-120, 4], [-226, 46], [-320, 74], [-404, 160]], 80, f.fin, 0.72);
        fin([[30, 40], [-14, 104], [-70, 146]], 42, f.fin, 0.66);
        fin([[30, -46], [-16, -110], [-74, -146]], 42, f.fin, 0.66);
        form(c, body, shadow ?? f.base, shadow ? null : (q) => {
          q.fillStyle = lin(q, 0, -76, 0, 76, [[0, f.dark], [0.24, f.base], [0.5, f.light], [0.78, f.base], [1, f.dark]]);
          q.fillRect(-170, -100, 330, 200);
          f.patch?.forEach(([px, py, pr]) => layer(q, (z) => { z.fillStyle = f.patchColor; z.beginPath(); z.ellipse(px, py, pr, pr * 0.72, 0.4, 0, 7); z.fill(); }, { op: "source-atop", blur: 5 }));
          for (let sx = -130; sx < 78; sx += 15) for (let sy = -72; sy < 76; sy += 14) { q.strokeStyle = fade(f.light, 0.6); q.lineWidth = 1.7; q.beginPath(); q.arc(sx + ((sy / 14) % 2 ? 7 : 0), sy, 8, -1.2, 1.2); q.stroke(); }
          layer(q, (z) => ink(z, [[-110, -14], [0, -26], [96, -8]], 20, "#ffffff"), { op: "source-atop", alpha: 0.7, blur: 5 });
        });
        if (!shadow) for (const d of [-1, 1]) {
          c.fillStyle = "#1b1420"; c.beginPath(); c.ellipse(100, d * 32, 11, 9, 0, 0, 7); c.fill();
          c.fillStyle = "#ffffff"; c.beginPath(); c.arc(103, d * 32 - 3, 3.4, 0, 7); c.fill();
        }
      };
      const place = (c, dx, dy) => { c.unit = ctx.unit; c.translate(x * W + dx, y * H + dy); c.rotate(a); c.scale(s, s); };
      layer(ctx, (c) => { place(c, 36, 62); paint(c, p.shade); }, { alpha: 0.4, blur: 14 });
      layer(ctx, (c) => { place(c, 0, 0); paint(c); });
    }
    for (const [x, y, s] of p.pads) {
      layer(ctx, (c) => { c.fillStyle = p.shade; c.beginPath(); c.ellipse(x * W + 30, y * H + 48, s, s * 0.94, 0, 0, 7); c.fill(); }, { alpha: 0.45, blur: 16 });
      const a0 = r.in(0, 6);
      form(ctx, (c) => { c.moveTo(x * W, y * H); c.arc(x * W, y * H, s, a0 + 0.3, a0 + 6.1); c.closePath(); }, p.pad[1], (c) => {
        c.fillStyle = rad(c, x * W - s * 0.3, y * H - s * 0.4, s * 1.5, [[0, p.pad[2]], [0.6, p.pad[1]], [1, p.pad[0]]]);
        c.fillRect(0, 0, W, H);
        for (let i = 0; i < 17; i++) { const a = a0 + 0.3 + (i / 16) * 5.8; ink(c, [[x * W, y * H], [x * W + Math.cos(a) * s * 0.96, y * H + Math.sin(a) * s * 0.96]], 3.4, fade(p.pad[2], 0.8)); }
        c.lineWidth = 5; c.strokeStyle = fade(p.pad[2], 0.9); c.beginPath(); c.arc(x * W, y * H, s - 2, a0 + 0.3, a0 + 6.1); c.stroke();
      });
    }
    for (const [x, y] of p.ripples ?? []) for (let k = 0; k < 4; k++) { ctx.lineWidth = 4 - k * 0.8; ctx.strokeStyle = fade("#ffffff", 0.55 - k * 0.12); ctx.beginPath(); ctx.ellipse(x * W, y * H, 36 + k * 46, 32 + k * 42, 0, r.in(0, 2), r.in(4, 6.2)); ctx.stroke(); }
    p.petals && petals(ctx, r, W, H, p.petals);
    B.finish(ctx, W, H, p.finish);
  }
  return { sky, sea, city, forest, snow, flower, fish, petals };
})();
