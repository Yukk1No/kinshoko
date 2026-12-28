// 两套排法。都只算“每张图在哪、多大”，42 张图始终是同一批元素，所以张数变没变一眼看得出。
window.Layout = (() => {
  const GAP = 10;
  /** 照顺序一行行排满。rowOf(i) 给第 i 行想要的高度。 */
  const rows = (cells, x0, y0, W, rowOf, fillLast = false) => {
    const out = [];
    let y = y0;
    let row = [];
    let sum = 0;
    let n = 0;
    const flush = (last) => {
      if (!row.length) return;
      const want = rowOf(n);
      const fit = (W - GAP * (row.length - 1)) / sum;
      const h = last && !fillLast ? Math.min(want * 1.08, fit) : fit;
      let x = x0;
      for (const c of row) {
        out.push({ c, x, y, w: h * c.a.ratio, h, row: n });
        x += h * c.a.ratio + GAP;
      }
      y += h + GAP;
      n++;
      row = [];
      sum = 0;
    };
    for (const c of cells) {
      row.push(c);
      sum += c.a.ratio;
      if ((W - GAP * (row.length - 1)) / sum <= rowOf(n) * 1.06) flush(false);
    }
    flush(true);
    return { out, bottom: y - GAP };
  };
  const put = (tiles, { c, x, y, w, h }, more = {}) => {
    tiles[c.a.id] = { x, y, w, h, kind: "page", n: c.under.length + 1, ...more };
    c.under.forEach((u, i) => (tiles[u.id] = { x: x + (i + 1) * 3, y: y - (i + 1) * 3, w, h, kind: "under", z: -i - 1 }));
  };

  // —— 方案 3：墙还是墙 ——
  function wall(S, W, H, found) {
    const tiles = {};
    const narrow = W < 620;
    const pad = narrow ? 10 : 16;
    if (S.view === "image") {
      const { strong, weak } = found;
      const lay = (big) => rows(Lib.cells(strong, true), pad, pad, W - pad * 2, (n) => (n === 0 ? big : big * 0.8));
      // 分界线要留在第一屏：放得下就用大图，放不下才逐步缩小；像的图太多时不硬缩
      const sizes = narrow ? [168, 150, 132, 116] : [262, 240, 220, 200, 180, 164];
      const a = sizes.map(lay).find((r) => r.bottom + 170 <= H) ?? lay(sizes[0]);
      a.out.forEach((r) => put(tiles, r));
      const tear = a.bottom + 12;
      const top = tear + 74;
      const b = rows(Lib.cells(weak, true), pad, top, W - pad * 2, () => (narrow ? 104 : 142));
      b.out.forEach((r) => put(tiles, r, S.open ? { weak: true } : r.row === 0 ? { weak: true, peek: true } : { kind: "gone" }));
      return { tiles, tear, height: S.open ? b.bottom + 40 : Math.max(H, top + 72), width: W };
    }
    const n = Math.max(2, Math.round((W - pad * 2) / (narrow ? 178 : 214)));
    const w = (W - pad * 2 - GAP * (n - 1)) / n;
    const tall = Array(n).fill(pad);
    // 拖着文件时第一格让给要放进来的图
    if (S.view === "drag") tall[0] += w * 1.3 + GAP;
    for (const c of Lib.cells(found.list, false)) {
      const k = tall.indexOf(Math.min(...tall));
      const h = w / c.a.ratio;
      put(tiles, { c, x: pad + k * (w + GAP), y: tall[k], w, h });
      tall[k] += h + GAP;
    }
    return { tiles, height: Math.max(...tall) + (S.view === "color" ? 210 : 30), width: W, slot: { x: pad, y: pad, w: w - 12, h: w * 1.3 - 12 } };
  }

  // —— 方案 4：折页长卷 ——
  const zig = (tiles, list, from, size, cross, along, dir, extra) =>
    list.forEach((a, i) => {
      const at = from + i * size;
      tiles[a.id] = dir === "x" ? { x: at, y: cross, w: size, h: along } : { x: cross, y: at, w: along, h: size };
      Object.assign(tiles[a.id], { kind: "spine", odd: (extra?.start ?? 0) + i, dir }, extra?.each?.(a, i));
    });
  /** 一块地方里尽量大地排成几行。 */
  const spread = (cells, x0, y0, W, H) => {
    let best = null;
    for (let k = 1; k <= 6; k++) {
      if (k > cells.length) break;
      const total = cells.reduce((s, c) => s + c.a.ratio, 0);
      const lines = Array.from({ length: k }, () => []);
      let acc = 0;
      for (const c of cells) {
        lines[Math.min(k - 1, Math.floor(((acc + c.a.ratio / 2) / total) * k))].push(c);
        acc += c.a.ratio;
      }
      if (lines.some((l) => !l.length)) continue;
      const hs = lines.map((l) => (W - GAP * (l.length - 1)) / l.reduce((s, c) => s + c.a.ratio, 0));
      const sum = hs.reduce((p, q) => p + q, 0) + GAP * (k - 1);
      const f = Math.min(1, (H - GAP * (k - 1)) / (sum - GAP * (k - 1)));
      const area = hs.reduce((s, h, i) => s + (h * f) ** 2 * lines[i].reduce((q, c) => q + c.a.ratio, 0), 0);
      if (!best || area > best.area) best = { area, lines, hs: hs.map((h) => h * f), f };
    }
    if (!best) return [];
    const out = [];
    const used = best.hs.reduce((p, q) => p + q, 0) + GAP * (best.lines.length - 1);
    let y = y0 + (H - used) / 2;
    best.lines.forEach((line, i) => {
      const h = best.hs[i];
      const w = line.reduce((s, c) => s + c.a.ratio * h, 0) + GAP * (line.length - 1);
      let x = x0 + (W - w) / 2;
      for (const c of line) {
        out.push({ c, x, y, w: c.a.ratio * h, h });
        x += c.a.ratio * h + GAP;
      }
      y += h + GAP;
    });
    return out;
  };
  function scroll(S, W, H, found) {
    const tiles = {};
    const narrow = W < 620;
    const top = narrow ? 8 : 14;
    const foot = narrow ? 0 : 16;
    const all = Lib.spectrum;
    if (S.view === "drag") {
      const s = narrow ? 5 : 8;
      const half = Math.ceil(all.length / 2);
      if (narrow) { zig(tiles, all.slice(0, half), 0, s, 0, W, "y"); zig(tiles, all.slice(half), H - (all.length - half) * s, s, 0, W, "y"); }
      else { zig(tiles, all.slice(0, half), 0, s, top, H - top - foot, "x"); zig(tiles, all.slice(half), W - (all.length - half) * s, s, top, H - top - foot, "x"); }
      const m = half * s;
      return { tiles, width: W, height: H, open: narrow ? { x: 0, y: m, w: W, h: H - m * 2 } : { x: m, y: top, w: W - m * 2, h: H - top - foot } };
    }
    if (S.view === "image" || S.view === "wait") {
      const side = narrow ? 0 : 316;
      const lead = narrow ? 178 : 0;
      const waiting = S.view === "wait";
      const strong = waiting ? [] : found.strong;
      const weak = waiting ? all.filter((a) => a.id !== S.sample.id) : found.weak;
      if (S.sample && tiles) for (const a of all) if (a.id === S.sample.id) tiles[a.id] = { x: 0, y: 0, w: 0, h: 0, kind: "gone" };
      if (narrow) {
        const s = waiting ? (H - lead) / weak.length : 6;
        const room = H - lead - (S.open ? 0 : weak.length * s) - 14;
        if (!waiting) spread(Lib.cells(strong, true), 10, lead + 4, W - 20, S.open ? room * 0.62 : room).forEach((r) => put(tiles, r));
        if (S.open) rows(Lib.cells(weak, true), 10, lead + room * 0.62 + 16, W - 20, () => 92).out.forEach((r) => put(tiles, r, { weak: true }));
        else zig(tiles, weak, H - weak.length * s, s, 0, W, "y");
        const bottom = Math.max(H, ...Object.values(tiles).map((t) => t.y + t.h + 10));
        return { tiles, width: W, height: bottom, edge: S.open || waiting ? null : { y: H - weak.length * s } };
      }
      const h = H - top - foot;
      // 一列列往右排，越往右一列里放得越多，画面越小
      const cols = [];
      const queue = [...strong];
      for (let n = 2; queue.length; n++) cols.push(queue.splice(0, queue.length <= n + 1 && queue.length > n && n > 2 ? n + 1 : n));
      const wide = (col, room) => (room - GAP * (col.length - 1)) / col.reduce((s, a) => s + 1 / a.ratio, 0);
      const least = weak.length * 7;
      const need = cols.reduce((s, c) => s + wide(c, h) + GAP, 0);
      const f = Math.min(1, (W - side - (S.open ? 60 : least) - 20) / need);
      let x = side + 4;
      const lay = (col, k, more) => {
        const w = Math.min(wide(col, h) * k, 430);
        const hs = col.map((a) => w / a.ratio);
        const used = hs.reduce((p, q) => p + q, 0) + GAP * (col.length - 1);
        let y = top + (h - used) / 2;
        col.forEach((a, i) => {
          put(tiles, { c: { a, under: [] }, x, y, w, h: hs[i] }, more);
          y += hs[i] + GAP;
        });
        x += w + GAP;
      };
      cols.forEach((c) => lay(c, f));
      const edge = { x: x - 1 };
      if (S.open) {
        x += 34;
        const rest = [...weak];
        while (rest.length) lay(rest.splice(0, 5), 1, { weak: true });
        return { tiles, width: x + 20, height: H, edge };
      }
      x += 4;
      zig(tiles, weak, x, (W - x) / weak.length, waiting ? top + 28 : top, waiting ? h - 56 : h, "x", waiting ? { each: (a, i) => ({ wave: i }) } : undefined);
      return { tiles, width: W, height: H, edge: waiting ? null : edge };
    }
    // 按颜色铺开
    if (!found.active) {
      if (narrow) zig(tiles, all, 0, H / all.length, 0, W, "y");
      else zig(tiles, all, 0, W / all.length, top, H - top - foot, "x");
      return { tiles, width: W, height: H };
    }
    const list = found.list;
    const inside = new Set(list.map((a) => a.id));
    const mid = list.length ? list.reduce((s, a) => s + a.order, 0) / list.length : 21;
    const L = all.filter((a) => !inside.has(a.id) && a.order < mid);
    const R = all.filter((a) => !inside.has(a.id) && a.order >= mid);
    const rest = L.length + R.length;
    if (narrow) {
      const s = Math.min(11, 300 / Math.max(1, rest));
      zig(tiles, L, 0, s, 0, W, "y");
      zig(tiles, R, H - R.length * s, s, 0, W, "y", { start: L.length });
      const open = { x: 10, y: L.length * s + 14, w: W - 20, h: H - rest * s - 28 };
      spread(Lib.cells(list, false), open.x, open.y, open.w, open.h).forEach((r) => put(tiles, r));
      return { tiles, width: W, height: H, open };
    }
    const s = Math.max(9, Math.min(17, 430 / Math.max(1, rest)));
    zig(tiles, L, 0, s, top, H - top - foot, "x");
    zig(tiles, R, W - R.length * s, s, top, H - top - foot, "x", { start: L.length });
    const open = { x: L.length * s + 18, y: top, w: W - rest * s - 36, h: H - top - foot };
    spread(Lib.cells(list, false), open.x, open.y, open.w, open.h).forEach((r) => put(tiles, r));
    return { tiles, width: W, height: H, open };
  }
  return { wall, scroll };
})();
