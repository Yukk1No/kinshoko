// 人物：眼睛（近景与半身共用一套画法）、半身像、衣褶。
const People = (() => {
  const { rng, layer, form, lin, rad, glow, fade, mix, taper, ink, spline } = B;

  /** 一只眼。原点在眼中央，w 是眼宽；side = 1 外眼角在右边。 */
  function eye(ctx, { x, y, w, side, iris, lash, skinShade, seed = 1, fine = false, gaze = [0, 0] }) {
    const r = rng(seed);
    const u = w / 100;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(u * side, u);
    const unit = ctx.unit;
    ctx.unit = unit * u;
    const white = (c) => {
      c.moveTo(-48, 14);
      c.bezierCurveTo(-42, -22, -18, -44, 12, -44);
      c.bezierCurveTo(36, -43, 50, -22, 53, 2);
      c.bezierCurveTo(50, 28, 34, 46, 8, 49);
      c.bezierCurveTo(-18, 50, -38, 36, -48, 14);
    };
    // 上眼皮的影子先落在皮肤上
    layer(ctx, (c) => ink(c, [[-56, 4], [-30, -50], [14, -60], [58, -22]], 16, skinShade), { op: "multiply", alpha: 0.45, blur: 4 });
    form(ctx, white, "#fbf8fb", (c) => {
      c.fillStyle = lin(c, 0, -46, 0, 50, [[0, "#8f86b8"], [0.3, "#c9c2dd"], [0.55, "#f4f1f8"], [1, "#ffffff"]]);
      c.fillRect(-70, -60, 140, 130);
      const [gx, gy] = [4 + gaze[0], 1 + gaze[1]];
      const disc = (k) => (q) => q.ellipse(gx, gy, 33 * k, 44 * k, 0, 0, 7);
      form(c, disc(1), iris.mid, (q) => {
        q.fillStyle = lin(q, 0, gy - 46, 0, gy + 46, [[0, iris.top], [0.38, iris.top], [0.62, iris.mid], [1, iris.low]]);
        q.fillRect(-60, -60, 130, 130);
        // 虹膜里的放射纹
        const spokes = fine ? 120 : 46;
        for (let i = 0; i < spokes; i++) {
          const a = r.in(0, Math.PI * 2);
          const inner = r.in(0.36, 0.6);
          const outer = r.in(0.72, 0.98);
          const low = Math.sin(a) > 0;
          ink(q, [[gx + Math.cos(a) * 33 * inner, gy + Math.sin(a) * 44 * inner], [gx + Math.cos(a) * 33 * outer, gy + Math.sin(a) * 44 * outer]],
            r.in(0.8, 2.4), fade(low ? iris.glint : iris.top, low ? r.in(0.15, 0.6) : 0.4));
        }
        q.lineWidth = 5;
        q.strokeStyle = fade(iris.rim, 0.85);
        q.beginPath();
        disc(0.96)(q);
        q.stroke();
        // 下半圈积起来的光
        layer(q, (z) => {
          z.fillStyle = iris.glint;
          z.beginPath();
          z.ellipse(gx - 2, gy + 27, 20, 11, 0, 0, 7);
          z.fill();
        }, { op: "screen", alpha: 0.85, blur: 5 });
        q.fillStyle = iris.pupil;
        q.beginPath();
        q.ellipse(gx, gy - 2, 13, 19, 0, 0, 7);
        q.fill();
        layer(q, (z) => {
          z.fillStyle = iris.pupil;
          z.fillRect(-60, -60, 130, 34 + gy);
        }, { op: "multiply", alpha: 0.75, blur: 7 });
        // 瞳孔外一圈细亮边
        q.lineWidth = 1.6;
        q.strokeStyle = fade(iris.glint, 0.55);
        q.beginPath();
        q.ellipse(gx, gy - 2, 15.5, 21.5, 0, 0.3, 2.6);
        q.stroke();
      });
      layer(c, (z) => ink(z, [[-56, 8], [-30, -40], [14, -50], [60, -10]], 30, "#5d5088"), { op: "multiply", alpha: 0.55, blur: 4 });
      // 高光：窗子那一块、对角一小点、几粒碎光
      layer(c, (z) => {
        z.fillStyle = "#ffffff";
        z.save();
        z.translate(gx - 13 * side, gy - 17);
        z.rotate(-0.35 * side);
        z.beginPath();
        z.ellipse(0, 0, 9, 13, 0, 0, 7);
        z.fill();
        z.restore();
        z.beginPath();
        z.ellipse(gx + 14 * side, gy + 17, 4.4, 5.6, 0.4, 0, 7);
        z.fill();
        z.fillStyle = fade(iris.glint, 0.95);
        z.beginPath();
        z.ellipse(gx + 9 * side, gy - 24, 4, 3, 0, 0, 7);
        z.ellipse(gx - 17 * side, gy + 6, 2.2, 3, 0, 0, 7);
        z.fill();
      }, { blur: fine ? 0.5 : 0 });
    });
    // 上睫毛：一道粗线，外眼角压重，几根挑出去
    const lid = [[-51, 17], [-44, -10], [-22, -38], [12, -49], [38, -40], [54, -16], [67, -9]];
    ink(ctx, lid, fine ? 11 : 15, lash, (t) => 0.22 + 0.78 * Math.min(1, t * 1.7) * (t > 0.86 ? (1 - t) / 0.14 : 1));
    for (const [sx, sy, ex, ey, wd] of [[46, -30, 70, -34, 9], [53, -18, 76, -14, 8], [32, -44, 48, -58, 6], [10, -49, 18, -63, 4.5], [-20, -40, -22, -52, 3.6], [-36, -24, -44, -34, 3]])
      ink(ctx, [[sx, sy], [(sx + ex) / 2 + 3, (sy + ey) / 2 + 3], [ex, ey]], wd, lash, (t) => 1 - t);
    if (fine)
      for (let i = 0; i < 26; i++) {
        const t = i / 25;
        const line = spline(lid.slice(0, 6), 8);
        const [lx, ly] = line[Math.floor(t * (line.length - 1))];
        const a = -Math.PI * (0.78 - t * 0.68) + r.in(-0.12, 0.12);
        const len = 9 + t * 14 + r.in(-3, 4);
        ink(ctx, [[lx, ly], [lx + Math.cos(a) * len * 0.55 + 1.5, ly + Math.sin(a) * len * 0.55], [lx + Math.cos(a + 0.3) * len, ly + Math.sin(a + 0.3) * len]], 3.4, lash, (k) => 1 - k);
      }
    // 睫毛线里透出一点红褐
    layer(ctx, (c) => ink(c, [[-40, -15], [-18, -38], [14, -47], [40, -36]], 4, iris.warm), { alpha: 0.65, blur: 1.6 });
    // 双眼皮与下睫毛
    ink(ctx, [[-36, -40], [-8, -60], [26, -60], [52, -40]], 3, mix(lash, iris.warm, 0.5));
    ink(ctx, [[-26, 44], [6, 52], [36, 42], [54, 14]], 4.4, mix(lash, iris.warm, 0.35), (t) => Math.min(1, t * 1.4) * (t > 0.9 ? (1 - t) * 10 : 1));
    for (const [sx, sy, ex, ey] of [[40, 37, 49, 45], [47, 28, 58, 33], [28, 45, 33, 53]]) ink(ctx, [[sx, sy], [(sx + ex) / 2 + 1.5, (sy + ey) / 2 - 0.6], [ex, ey]], fine ? 1.8 : 3, lash, (t) => 1 - t);
    ctx.unit = unit;
    ctx.restore();
  }

  /** 一绺头发：root → tip，中段最宽。 */
  const lockPath = (pts, w, root = 0.35) => (c) => taper(c, pts, (t) => w * (t < 0.42 ? root + (1 - root) * Math.sin((t / 0.42) * (Math.PI / 2)) : Math.cos(((t - 0.42) / 0.58) * (Math.PI / 2)) ** 0.8), 12);
  function lock(ctx, r, pts, w, h, { root = 0.35, shine = 0.4, side = -1, tone = 0, streaks = 5 } = {}) {
    const [a, z] = [pts[0], pts[pts.length - 1]];
    const base = tone ? mix(h.base, tone > 0 ? h.light : h.dark, Math.abs(tone)) : h.base;
    form(ctx, lockPath(pts, w, root), base, (c) => {
      c.fillStyle = lin(c, a[0], a[1], z[0], z[1], [[0, fade(h.dark, 0.75)], [0.22, fade(h.dark, 0.1)], [0.7, fade(h.tip ?? h.light, 0.05)], [1, fade(h.tip ?? h.light, 0.75)]]);
      c.fillRect(-3000, -3000, 6000, 6000);
      // 背光那半边压一道软影，迎光那边留一道亮
      const shift = (d) => pts.map(([x, y]) => [x + d, y]);
      layer(c, (q) => ink(q, shift(-side * w * 0.72), w * 0.95, h.dark, (t) => Math.sin(Math.PI * t) ** 0.6), { alpha: 0.55, blur: w * 0.1, op: "source-atop" });
      layer(c, (q) => ink(q, shift(side * w * 0.8), w * 0.34, h.light, (t) => Math.sin(Math.PI * t)), { alpha: 0.6, blur: w * 0.05, op: "source-atop" });
      for (let i = 0; i < streaks; i++) {
        const d = r.in(-0.8, 0.8) * w;
        const fan = pts.map(([x, y], k) => [x + d * (1 - (k / (pts.length - 1)) ** 2 * 0.9), y]);
        ink(c, fan, r.in(1.2, 3.2), fade(r() < 0.6 ? h.dark : h.light, r.in(0.25, 0.6)));
      }
      if (shine) {
        const line = spline(pts, 12);
        for (let i = 0; i < 7; i++) {
          const at = Math.floor((shine + r.in(-0.05, 0.05)) * line.length);
          const len = Math.floor(line.length * r.in(0.05, 0.15));
          const seg = line.slice(Math.max(0, at - len), at + len).filter((_, k) => k % 4 === 0);
          const d = ((i - 3) / 3.4) * w * 0.85;
          if (seg.length > 2) ink(c, seg.map(([x, y]) => [x + d, y]), r.in(3, w * 0.24), fade(h.shine, 0.85), (t) => Math.sin(Math.PI * t));
        }
      }
    });
    // 迎光边的细轮廓、背光边的线
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = fade(h.line, 0.6);
    ctx.beginPath();
    lockPath(pts, w, root)(ctx);
    ctx.stroke();
  }

  const facePath = (c) => {
    c.moveTo(-164, -90);
    c.bezierCurveTo(-170, 0, -160, 66, -128, 118);
    c.bezierCurveTo(-98, 162, -34, 196, 0, 206);
    c.bezierCurveTo(34, 196, 98, 162, 128, 118);
    c.bezierCurveTo(160, 66, 170, 0, 164, -90);
    c.bezierCurveTo(150, -240, -150, -240, -164, -90);
  };

  function girl(ctx, p) {
    const [W, H] = [1000, 1333];
    const r = rng(p.seed);
    const { hair: h, skin: s } = p;
    const L = p.light ?? -1;
    p.bg(ctx, W, H, rng(p.seed + 5));
    const cx = 500 + (p.dx ?? 0);
    const cy = 600 + (p.dy ?? 0);
    const k = p.zoom ?? 1.12;
    const tilt = p.tilt ?? -0.07;
    const head = (fn) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      ctx.scale(k, k);
      const unit = ctx.unit;
      ctx.unit *= k;
      fn(ctx);
      ctx.unit = unit;
      ctx.restore();
    };
    // 人后面一圈透过来的光
    glow(ctx, cx - 60 * L * -1, cy - 160, 620, p.back ?? s.light, 0.5);

    // 后发
    head((c) => {
      const back = { ...h, base: mix(h.base, h.dark, 0.55), light: h.base, shine: h.base };
      if (p.style !== "bob") {
        for (let i = 0; i < 26; i++) {
          const u = (i / 25) * 2 - 1;
          const sway = (p.wind ?? 0.25) * 260;
          const x0 = u * 150;
          lock(c, r, [[x0 * 0.6, -250], [u * 235, -60], [u * 265 + sway * 0.2, 180], [u * (300 + r.in(-30, 60)) + sway * 0.6, 430], [u * 330 + sway + r.in(-40, 40), 620 + r.in(-90, 160)]], r.in(34, 60), back, { shine: 0, tone: r.in(-0.35, 0.25), streaks: 4 });
        }
      } else {
        for (let i = 0; i < 18; i++) {
          const u = (i / 17) * 2 - 1;
          lock(c, r, [[u * 90, -260], [u * 232, -80], [u * 250, 70], [u * 214, 190 + r.in(-14, 26)]], r.in(36, 54), back, { shine: 0, tone: r.in(-0.3, 0.2), streaks: 4 });
        }
      }
    });

    // 脖子与肩
    const by = cy + 190 * k;
    const neck = (c) => {
      c.moveTo(cx - 62, by - 60);
      c.bezierCurveTo(cx - 56, by + 40, cx - 70, by + 92, cx - 190, by + 130);
      c.lineTo(cx - 190, by + 400);
      c.lineTo(cx + 190, by + 400);
      c.lineTo(cx + 190, by + 130);
      c.bezierCurveTo(cx + 70, by + 92, cx + 56, by + 40, cx + 62, by - 60);
    };
    form(ctx, neck, s.base, (c) => {
      layer(c, (q) => {
        q.fillStyle = s.shade;
        q.beginPath();
        q.moveTo(cx - 120, by - 90);
        q.lineTo(cx + 120, by - 90);
        q.lineTo(cx + 74, by + 34);
        q.quadraticCurveTo(cx + 10 * L, by + 84, cx - 74, by + 22);
        q.fill();
      }, { blur: 5, op: "source-atop" });
      // 锁骨
      for (const d of [-1, 1]) layer(c, (q) => ink(q, [[cx + d * 22, by + 118], [cx + d * 70, by + 104], [cx + d * 150, by + 112]], 9, s.shade), { blur: 3, alpha: 0.8, op: "source-atop" });
    });
    p.wear(ctx, { cx, by, r, L });

    head((c) => {
      // 耳朵
      for (const d of [-1, 1])
        form(c, (q) => q.ellipse(d * 166, 20, 24, 44, d * 0.16, 0, 7), s.base, (q) => {
          q.fillStyle = fade(s.shade, 0.8);
          q.beginPath();
          q.ellipse(d * 162, 24, 13, 30, d * 0.2, 0, 7);
          q.fill();
        });
      const bangs = p.bangs ?? [[-156, 14, 42], [-116, -26, 46], [-68, -46, 46], [-24, -28, 40], [22, -52, 46], [70, -36, 46], [118, -20, 44], [158, 18, 40]];
      const bangPts = bangs.map(([x, y]) => [[x * 0.1 + 10, -326], [x * 0.74, -250], [x * 1.08, -120], [x * 1.0 - 16 * L * -1, y]]);
      // 脸
      form(c, facePath, s.base, (q) => {
        q.fillStyle = lin(q, 170 * L, -60, -190 * L, 120, [[0, fade(s.light, 0.9)], [0.4, fade(s.light, 0)], [0.72, fade(s.shade, 0)], [1, fade(s.shade, 0.85)]]);
        q.fillRect(-260, -300, 520, 560);
        layer(q, (z) => {
          for (const [i, pts] of bangPts.entries()) {
            z.fillStyle = s.shade;
            z.beginPath();
            lockPath(pts.map(([x, y]) => [x - 9 * L, y + 24]), bangs[i][2] * 0.98, 0.8)(z);
            z.fill();
          }
        }, { op: "source-atop", alpha: 0.92, blur: 3 });
        for (const d of [-1, 1]) {
          layer(q, (z) => {
            z.fillStyle = s.blush;
            z.beginPath();
            z.ellipse(d * 104, 84, 48, 24, 0, 0, 7);
            z.fill();
          }, { op: "source-atop", alpha: 0.62, blur: 13 });
          for (let i = 0; i < 4; i++) ink(q, [[d * 104 - 20 + i * 12, 92], [d * 104 - 13 + i * 12, 76]], 3, fade(s.blushLine, 0.5));
        }
        layer(q, (z) => ink(z, [[-90, 170], [0, 214], [90, 170]], 34, s.shade), { op: "source-atop", alpha: 0.5, blur: 10 });
      });
      c.lineWidth = 2.4;
      c.strokeStyle = fade(s.line, 0.62);
      c.beginPath();
      facePath(c);
      c.stroke();
      // 鼻与嘴
      layer(c, (q) => ink(q, [[-5 * L, 52], [-9 * L, 70], [-1 * L, 78]], 7, s.shade), { alpha: 0.95, blur: 1.2 });
      c.fillStyle = fade("#ffffff", 0.75);
      c.beginPath();
      c.ellipse(4 * L, 62, 3, 6, 0, 0, 7);
      c.fill();
      if (p.mouth === "open") {
        form(c, (q) => {
          q.moveTo(-27, 112);
          q.quadraticCurveTo(0, 121, 27, 112);
          q.quadraticCurveTo(20, 150, 0, 151);
          q.quadraticCurveTo(-20, 150, -27, 112);
        }, "#8d2f43", (q) => {
          q.fillStyle = "#ef8d8f";
          q.beginPath();
          q.ellipse(0, 150, 18, 14, 0, 0, 7);
          q.fill();
          q.fillStyle = "#fff6f2";
          q.fillRect(-22, 110, 44, 9);
        });
        ink(c, [[-30, 111], [0, 120], [30, 111]], 4, s.line);
      } else {
        ink(c, [[-22, 121], [-8, 128], [8, 128], [22, 120]], 4.6, s.line, (t) => 0.35 + Math.sin(Math.PI * t) * 0.65);
        layer(c, (q) => ink(q, [[-13, 142], [0, 146], [13, 142]], 7, s.blushLine), { alpha: 0.5, blur: 2 });
      }
      const eyes = { w: 98, iris: p.eye, lash: h.lash ?? "#2a1a30", skinShade: s.shade, seed: p.seed };
      if (p.closed)
        for (const d of [-1, 1]) {
          ink(c, [[d * 34, 12], [d * 62, 34], [d * 98, 36], [d * 136, 6]], 13, eyes.lash);
          for (const [a, b, e, f] of [[108, 32, 122, 48], [124, 20, 142, 32], [88, 38, 94, 54]]) ink(c, [[d * a, b], [d * e, f]], 6, eyes.lash, (t) => 1 - t);
        }
      else {
        eye(c, { ...eyes, x: -86, y: 24, side: -1, gaze: [-(p.gaze?.[0] ?? 0), p.gaze?.[1] ?? 0] });
        eye(c, { ...eyes, x: 86, y: 24, side: 1, gaze: p.gaze ?? [0, 0] });
      }
      // 头顶这一整片
      const cap = (q) => {
        q.moveTo(-206, 40);
        q.bezierCurveTo(-256, -170, -164, -334, 6, -338);
        q.bezierCurveTo(172, -334, 256, -170, 206, 40);
        q.bezierCurveTo(196, -60, 176, -130, 120, -168);
        q.bezierCurveTo(50, -196, -50, -196, -120, -168);
        q.bezierCurveTo(-176, -130, -196, -60, -206, 40);
      };
      form(c, cap, h.base, (q) => {
        q.fillStyle = rad(q, 120 * L * 0.7, -290, 330, [[0, fade(h.light, 0.75)], [0.5, fade(h.base, 0)], [1, fade(h.dark, 0.8)]]);
        q.fillRect(-300, -380, 600, 500);
        for (let i = 0; i < 60; i++) {
          const u = r.in(-1, 1);
          ink(q, [[10, -330], [u * 120, -300], [u * 210, -180], [u * 226, 20]], r.in(1.5, 5), fade(r() < 0.55 ? h.dark : h.light, r.in(0.15, 0.45)));
        }
        // 头顶一圈光
        for (let i = 0; i < 34; i++) {
          const u = -1 + (i / 33) * 2;
          const yy = -236 + u * u * 92;
          ink(q, [[u * 178, yy - r.in(8, 26)], [u * 192, yy + r.in(8, 34)]], r.in(6, 15), fade(h.shine, r.in(0.45, 0.9)));
        }
      });
      // 侧发
      const sideLen = p.style === "bob" ? 210 : 470;
      for (const d of [-1, 1]) {
        const w0 = (p.wind ?? 0.25) * 120;
        lock(c, r, [[d * 92, -286], [d * 206, -150], [d * 206, 40], [d * 178 + w0 * 0.3, sideLen * 0.7], [d * 150 + w0, sideLen + r.in(-20, 40)]], 44, h, { shine: 0.3, side: L, tone: d === L ? 0.18 : -0.18 });
        lock(c, r, [[d * 120, -262], [d * 222, -110], [d * 232, 70], [d * 218 + w0 * 0.4, sideLen * 0.62], [d * 206 + w0, sideLen * 0.92]], 30, h, { shine: 0.32, side: L, tone: d === L ? 0.3 : -0.3 });
        lock(c, r, [[d * 110, -250], [d * 178, -110], [d * 172, 20], [d * 150, 150], [d * 160 + w0 * 0.3, 232]], 15, h, { shine: 0.4, side: L });
      }
      const order = [...bangPts.keys()].sort((a, b) => Math.abs(b - 3.4) - Math.abs(a - 3.4));
      for (const i of order) lock(c, r, bangPts[i], bangs[i][2], h, { root: 0.06, shine: 0, side: L, tone: r.in(-0.12, 0.16), streaks: 6 });
      for (const [x, y] of [[-92, 6], [44, -4], [140, 40]]) lock(c, r, [[x * 0.2, -318], [x * 0.86, -210], [x * 1.12, -70], [x, y]], 9, h, { shine: 0.4, streaks: 1 });
      // 头发上那一圈光：上下错落的一排笔触
      layer(c, (q) => {
        for (let i = 0; i < 46; i++) {
          const u = -1 + (i / 45) * 2;
          const yy = -196 + u * u * 74;
          const len = 13 + 26 * Math.abs(Math.sin(i * 1.7)) + r.in(0, 12);
          ink(q, [[u * 176, yy - len], [u * 188, yy], [u * 196, yy + len * 0.8]], r.in(6, 13), h.shine, (t) => Math.sin(Math.PI * t));
        }
      }, { alpha: 0.78, blur: 0.8 });
      layer(c, (q) => ink(q, [[-176, -100], [-90, -170], [0, -186], [90, -170], [176, -100]], 46, h.light), { op: "soft-light", alpha: 0.8, blur: 14 });
      // 眉毛透过刘海看得见
      for (const d of [-1, 1]) ink(c, [[d * 42, -66], [d * 86, -82], [d * 134, -62]], 7, fade(mix(h.dark, h.line, 0.4), 0.62));
      // 呆毛
      if (p.ahoge) lock(c, r, [[4, -326], [34, -392], [96, -404], [128, -372]], 11, h, { shine: 0.5, streaks: 1 });
      p.deco?.(c, r);
    });
    p.front?.(ctx, W, H, rng(p.seed + 9));
    // 迎光一侧的轮廓光：把整个人往光的方向错开一点再相减，太贵，用柔光带代替
    glow(ctx, cx + 300 * L, cy - 260, 520, p.rim ?? "#ffffff", p.rimPower ?? 0.32, "screen");
    B.finish(ctx, W, H, p.finish);
  }

  /** 眼睛近景：1500 × 960。 */
  function closeEye(ctx, p) {
    const [W, H] = [1500, 960];
    const r = rng(p.seed);
    const { skin: s, hair: h } = p;
    ctx.fillStyle = lin(ctx, 0, 0, W, H, [[0, mix(s.shade, s.base, 0.25)], [0.4, s.base], [0.75, s.light], [1, mix(s.base, s.shade, 0.25)]]);
    ctx.fillRect(0, 0, W, H);
    layer(ctx, (c) => {
      c.fillStyle = s.shade;
      c.beginPath();
      c.ellipse(180, 430, 210, 520, 0.2, 0, 7);
      c.fill();
    }, { blur: 70, alpha: 0.75 });
    layer(ctx, (c) => {
      c.fillStyle = s.blush;
      c.beginPath();
      c.ellipse(1010, 900, 420, 120, -0.06, 0, 7);
      c.fill();
    }, { blur: 46, alpha: 0.8 });
    for (let i = 0; i < 6; i++) ink(ctx, [[840 + i * 62, 900], [878 + i * 62, 836]], 9, fade(s.blushLine, 0.42));
    eye(ctx, { x: 780, y: 510, w: 740, side: 1, iris: p.eye, lash: h.lash ?? "#2a1a30", skinShade: s.shade, seed: p.seed, fine: true, gaze: p.gaze ?? [0, 0] });
    // 落在脸上的影子，再是眼前几绺头发
    const strands = [
      [[40, -60], [190, 220], [240, 560], [130, 1040]], [[150, -60], [330, 160], [410, 420], [360, 700]], [[-40, -40], [60, 300], [60, 640], [-20, 1020]],
      [[1330, -60], [1400, 200], [1390, 500], [1450, 860]], [[1420, -80], [1500, 240], [1490, 640], [1540, 1040]], [[560, -80], [660, 50], [690, 170], [640, 300]],
    ];
    layer(ctx, (c) => {
      for (const pts of strands) {
        c.fillStyle = s.shade;
        c.beginPath();
        lockPath(pts.map(([x, y]) => [x + 34, y + 30]), 56, 0.8)(c);
        c.fill();
      }
    }, { op: "multiply", alpha: 0.6, blur: 9 });
    strands.forEach((pts, i) => lock(ctx, r, pts, [96, 58, 90, 66, 86, 34][i], h, { root: 0.9, shine: 0.42, side: 1, tone: r.in(-0.15, 0.2), streaks: 14 }));
    for (let i = 0; i < 9; i++) {
      const x = r.in(60, 420);
      ink(ctx, [[x, -20], [x + r.in(40, 160), 260], [x + r.in(40, 200), 620 + r.in(-200, 200)]], r.in(3, 7), fade(h.light, 0.75));
    }
    p.extra?.(ctx, W, H, r);
    B.finish(ctx, W, H, p.finish);
  }

  /** 裙褶：从腰线收拢往下散开的布面高度场，逐像素算明暗；上面系一条腰带。 */
  function cloth(ctx, p) {
    const [W, H] = [ctx.canvas.width, ctx.canvas.height];
    const [sw, sh] = p.size;
    const r = rng(p.seed);
    const o = Array.from({ length: 8 }, () => r.in(0, 6.28));
    const waist = p.waist ?? 0.16;
    const soft = (v) => { const t = v - Math.floor(v); return t < 0.62 ? 0.5 - 0.5 * Math.cos((t / 0.62) * Math.PI) : 0.5 + 0.5 * Math.cos(((t - 0.62) / 0.38) * Math.PI); };
    const height = (x, y) => {
      const d = Math.max(0, y - waist);
      const lean = p.lean * d;
      const u = (x - p.cx - lean - 0.03 * Math.sin(d * 5 + o[0])) / (0.34 + d * 0.9);
      const v = u * p.pleats + 0.42 * Math.sin(u * 4 + o[1]) + 0.16 * Math.sin(d * 6 + u * 5 + o[2]) * d * 3;
      const k = Math.floor(v);
      const big = 0.55 + 0.45 * Math.sin(k * 2.4 + o[3]);
      const grow = Math.min(1, 0.25 + d * 1.5) * (0.34 + d * 0.9);
      let z = soft(v) * big * 0.115 * grow;
      z += soft(u * p.pleats * 2.3 + o[4] + d * 1.4) * 0.018 * grow;
      // 腰下几道斜着被扯紧的褶
      z += 0.012 * Math.sin((x * 0.9 - y * 1.6) * 21 + o[5]) * Math.exp(-(((d - 0.16) / 0.12) ** 2));
      return z + 0.02 * Math.sin(x * 5 + y * 3 + o[6]);
    };
    const out = ctx.getImageData(0, 0, W, H);
    const ramp = p.ramp.map(([at, c]) => [at, B.rgb(c)]);
    const color = (v) => {
      let i = 1;
      while (i < ramp.length - 1 && ramp[i][0] < v) i++;
      const [[a, ca], [b, cb]] = [ramp[i - 1], ramp[i]];
      const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
      return ca.map((q, n) => q + (cb[n] - q) * t);
    };
    const step = 1 / Math.max(W, H);
    const field = new Float32Array((W + 2) * (H + 2));
    for (let j = 0; j < H + 2; j++) for (let i = 0; i < W + 2; i++) field[j * (W + 2) + i] = height(i * step, j * step);
    const bounce = B.rgb(p.bounce);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const at = j * (W + 2) + i;
        const nx = -(field[at + 1] - field[at]) / step;
        const ny = -(field[at + W + 2] - field[at]) / step;
        const len = Math.hypot(nx, ny, 0.8);
        const d = (nx * -0.6 + ny * -0.35 + 0.8 * 0.72) / len;
        const hard = 1 / (1 + Math.exp(-(d - 0.34) * 15));
        const c = color(Math.max(0, d) * 0.72 + hard * 0.28);
        const back = Math.max(0, 0.25 - d) * 0.55;
        const at4 = (j * W + i) * 4;
        for (let n = 0; n < 3; n++) out.data[at4 + n] = c[n] + (bounce[n] - c[n]) * back;
        out.data[at4 + 3] = 255;
      }
    ctx.putImageData(out, 0, 0);
    // 腰线以上是上衣，腰带压着，投一道影子
    const y = waist * Math.max(sw, sh);
    const m = p.top;
    layer(ctx, (c) => { c.fillStyle = p.ramp[0][1]; c.fillRect(-20, y, sw + 40, 46); }, { op: "multiply", alpha: 0.75, blur: 16 });
    form(ctx, (c) => { c.moveTo(-20, -20); c.lineTo(sw + 20, -20); c.lineTo(sw + 20, y - 26); c.quadraticCurveTo(sw / 2, y + 12, -20, y - 26); }, m.base, (c) => {
      c.fillStyle = lin(c, 0, 0, sw, y, [[0, m.light], [0.45, m.base], [1, m.dark]]);
      c.fillRect(-20, -20, sw + 40, y + 60);
      for (let i = 0; i < 26; i++) { const x = r.in(0, sw); layer(c, (q) => ink(q, [[x, y + 10], [x + r.in(-20, 20), y * 0.5], [x + r.in(-50, 50), y * r.in(-0.2, 0.3)]], r.in(8, 26), i % 2 ? m.dark : m.light), { op: "source-atop", alpha: 0.6, blur: 5 }); }
    });
    form(ctx, (c) => { c.moveTo(-20, y - 58); c.quadraticCurveTo(sw / 2, y - 18, sw + 20, y - 58); c.lineTo(sw + 20, y); c.quadraticCurveTo(sw / 2, y + 40, -20, y); }, p.belt.base, (c) => {
      c.fillStyle = lin(c, 0, y - 50, 0, y + 30, [[0, p.belt.light], [0.35, p.belt.base], [1, p.belt.dark]]);
      c.fillRect(-20, y - 80, sw + 40, 160);
    });
    Wear.bow(ctx, p.bow * sw, y + 2, 118, p.belt);
    B.finish(ctx, sw, sh, p.finish);
  }
  return { girl, eye, closeEye, cloth, lock };
})();
