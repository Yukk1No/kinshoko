// 颜色：OKLab 换算、远近、从像素里取配色。页面与生成脚本共用一份。
window.Color = (() => {
  const toLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const toByte = (v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)));
  const LUT = Float32Array.from({ length: 256 }, (_, i) => toLin(i / 255));
  const lab = (R, G, B) => {
    const [r, g, b] = [LUT[R], LUT[G], LUT[B]];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7825717662 * m - 0.808675766 * s];
  };
  const rgb = ([L, a, b]) => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(toByte);
  };
  const parse = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const hexOf = (c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  const labOf = (hex) => lab(...parse(hex));
  /** 两种颜色差多远：色相差比明暗差更算数。 */
  const far = (p, q) => Math.hypot((p[0] - q[0]) * 0.62, (p[1] - q[1]) * 1.35, (p[2] - q[2]) * 1.35);
  const chroma = (p) => Math.hypot(p[1], p[2]);
  /** 90×90 的像素 → 最多 6 种颜色与占比、6×6 的构图小样。 */
  function read(data, n) {
    const px = [];
    for (let i = 0; i < data.length; i += 4) px.push(lab(data[i], data[i + 1], data[i + 2]));
    const seeds = [px[Math.floor(px.length / 2)]];
    while (seeds.length < 11) {
      let best = null;
      let bestD = -1;
      for (let i = 0; i < px.length; i += 7) {
        const d = Math.min(...seeds.map((s) => far(s, px[i])));
        if (d > bestD) [best, bestD] = [px[i], d];
      }
      seeds.push(best);
    }
    let sums;
    for (let k = 0; k < 9; k++) {
      sums = seeds.map(() => [0, 0, 0, 0]);
      for (const p of px) {
        let at = 0;
        let min = 9;
        seeds.forEach((s, i) => { const d = far(s, p); if (d < min) [min, at] = [d, i]; });
        const s = sums[at];
        s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
      }
      sums.forEach((s, i) => { if (s[3]) seeds[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
    }
    let list = seeds.map((c, i) => ({ c, share: sums[i][3] / px.length })).sort((a, b) => b.share - a.share);
    const merged = [];
    for (const it of list) {
      const near = merged.find((m) => far(m.c, it.c) < 0.055);
      if (near) near.share += it.share;
      else merged.push(it);
    }
    // 面积大的、鲜艳的都留得下来
    list = merged.filter((m) => m.share > 0.012).sort((a, b) => b.share * (0.35 + chroma(b.c) * 5) - a.share * (0.35 + chroma(a.c) * 5)).slice(0, 6);
    const whole = list.reduce((s, m) => s + m.share, 0);
    const colors = list.sort((a, b) => b.share - a.share).map((m) => ({ hex: hexOf(rgb(m.c)), share: Number((m.share / whole).toFixed(3)) }));
    const grid = [];
    const cell = n / 6;
    for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) {
      const s = [0, 0, 0, 0];
      for (let y = Math.floor(j * cell); y < (j + 1) * cell; y += 2) for (let x = Math.floor(i * cell); x < (i + 1) * cell; x += 2) { const p = px[y * n + x]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; }
      grid.push(...[0, 1, 2].map((q) => Math.round((s[q] / s[3]) * 1000) / 1000));
    }
    return { colors, grid };
  }
  return { lab, rgb, parse, hexOf, labOf, far, chroma, read };
})();
