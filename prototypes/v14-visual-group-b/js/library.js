// 图库与找图逻辑。按颜色是条件（会减少张数），以图搜图只排顺序（张数不变）。
window.Lib = (() => {
  const items = window.ART;
  const byId = Object.fromEntries(items.map((a) => [a.id, a]));
  for (const a of items) {
    a.labs = a.colors.map((c) => ({ ...c, lab: Color.labOf(c.hex) }));
    a.ratio = a.w / a.h;
    // 书脊上露出的那种颜色：够大、够鲜艳
    a.main = [...a.labs].sort((p, q) => q.share ** 0.6 * (Color.chroma(q.lab) + 0.012) - p.share ** 0.6 * (Color.chroma(p.lab) + 0.012))[0];
  }
  // 从粉、红、橙、黄、绿、青、蓝、紫，再到没有颜色的白灰黑
  const place = (a) => {
    const [L, x, y] = a.main.lab;
    if (Color.chroma(a.main.lab) < 0.03) return 10 - L;
    return ((Math.atan2(y, x) / (Math.PI * 2) + 1 + 0.06) % 1) - L * 0.02;
  };
  const spectrum = [...items].sort((a, b) => place(a) - place(b));
  spectrum.forEach((a, i) => (a.order = i));

  const LEAST = 0.03;
  const has = (a, lab, tol) => a.labs.some((c) => c.share >= LEAST && Color.far(c.lab, lab) <= tol);
  const nearest = (a, lab) => Math.min(...a.labs.map((c) => Color.far(c.lab, lab) - c.share * 0.02));
  /** groups：组里的颜色要同时有，组与组之间有一组就行。 */
  const byColor = (groups) =>
    groups.length
      ? items
          .filter((a) => groups.some((g) => g.every((d) => has(a, d.lab, d.tol))))
          .sort((a, b) => Math.min(...groups.map((g) => Math.max(...g.map((d) => nearest(a, d.lab))))) - Math.min(...groups.map((g) => Math.max(...g.map((d) => nearest(b, d.lab))))))
      : items;
  const sameColor = (hex, tol = 0.085) => byColor([[{ lab: Color.labOf(hex), tol }]]);

  // 相像程度只为演示：题材相近加上构图与配色相近，不是真的图像特征
  const KIN = { "girl/eye": 0.62, "sky/sea": 0.6, "sky/snow": 0.52, "sky/forest": 0.5, "forest/snow": 0.4, "city/forest": 0.42, "city/sky": 0.36, "flower/fish": 0.3, "girl/cloth": 0.34, "sea/snow": 0.4, "sea/fish": 0.34, "eye/flower": 0.12 };
  const kin = (a, b) => (a === b ? 1 : (KIN[`${a}/${b}`] ?? KIN[`${b}/${a}`] ?? 0.1));
  function likeness(sample, part) {
    const kind = part ? part.kind : sample.kind;
    return items
      .filter((a) => a.id !== sample.id)
      .map((a) => {
        let g = 0;
        for (let i = 0; i < a.grid.length; i += 3) g += Color.far([a.grid[i], a.grid[i + 1], a.grid[i + 2]], [sample.grid[i], sample.grid[i + 1], sample.grid[i + 2]]);
        g /= a.grid.length / 3;
        const tone = sample.labs.reduce((s, c) => s + c.share * Math.min(...a.labs.map((q) => Color.far(q.lab, c.lab))), 0);
        const score = (kind ? kin(kind, a.kind) * 0.62 : 0.3) + 0.24 * Math.max(0, 1 - g / 0.3) + 0.14 * Math.max(0, 1 - tone / 0.16) + (a.set && a.set === sample.set ? (part ? 0.06 : 0.3) : 0);
        return { a, score };
      })
      .sort((p, q) => q.score - p.score);
  }

  /** 一摞图集收成一格；摊开时每页各占一格。 */
  const cells = (list, spread) => {
    if (spread) return list.map((a) => ({ a, under: [] }));
    const out = [];
    const seen = {};
    for (const a of list) {
      if (!a.set) out.push({ a, under: [] });
      else if (seen[a.set]) seen[a.set].under.push(a);
      else out.push((seen[a.set] = { a, under: [] }));
    }
    for (const c of out) if (c.under.length) [c.a, ...c.under] = [c.a, ...c.under].sort((p, q) => p.page - q.page).map((x, i, all) => all[i]);
    return out;
  };

  // 真像素：取色、只留一种颜色时用
  const boards = {};
  const pixels = async (a) => {
    if (boards[a.id]) return boards[a.id];
    const img = new Image();
    img.src = a.src;
    await img.decode();
    const c = Object.assign(document.createElement("canvas"), { width: a.w, height: a.h });
    c.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0);
    return (boards[a.id] = c);
  };
  /** 图上一点的颜色，取 3×3 的平均，免得取到单颗噪点。 */
  const colorAt = (board, x, y) => {
    const d = board.getContext("2d", { willReadFrequently: true }).getImageData(Math.max(0, Math.round(x) - 1), Math.max(0, Math.round(y) - 1), 3, 3).data;
    const s = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let n = 0; n < 3; n++) s[n] += d[i + n] / 9;
    return Color.hexOf(s.map(Math.round));
  };
  const reach = (tol) => (tol < 0.075 ? "只要这个颜色" : tol < 0.115 ? "相近的也算" : tol < 0.165 ? "放宽一些" : "整个色系");
  return { items, byId, spectrum, has, byColor, sameColor, likeness, cells, pixels, colorAt, reach };
})();
