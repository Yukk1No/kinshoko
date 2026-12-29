// 画出来的像素：看到的就是点到的颜色，选中的颜料没有被记号染色，墨横两截都有墨。
import { describe, expect, it } from "vitest";
import { type ColorSearch, NO_COLORS } from "./colorSearch";
import { dash, lineY, type Mark, openEnds, soak } from "./mark";
import { PRESETS } from "./naming";
import { lch, toHex } from "./oklab";
import type { Pixels } from "./pixels";
import { colorAt, drawing, type RulerLayout } from "./rulerLayout";
import { BLEED, inks, spectrum, washHex } from "./wash";

const W = 360;
const layout: RulerLayout = {
  hue: { width: W, height: 134, ridge: [2, 26], vivid: [32, 44], muted: [84, 42] },
  grey: { width: 100, height: 134, ridge: [2, 26], steps: [32, 94] },
};
const counts = {
  hue: Array.from({ length: 90 }, (_, i) => (i * 7) % 23),
  grey: [1, 5, 2, 0, 9, 3, 2, 7, 12, 4],
  most: 23,
  key: "test",
};
const ground = (night: boolean, scale = 2) => ({ night, paper: night ? "#1d2130" : "#faf8f3", scale });
const hexOf = (name: string) => PRESETS.find((p) => p.name === name)!.hex;
const lab = (hex: string) => {
  const { L, C, h } = lch(hex);
  return [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)];
};
const far = (a: string, b: string) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
/** (x, y) 周围一小片的平均色，坐标从 `from` 那一点算起。 */
const seen = (image: Pixels, scale: number, x: number, y: number) => {
  const [cx, cy] = [Math.round(x * scale), Math.round(y * scale)];
  const sum = [0, 0, 0];
  let n = 0;
  for (let j = cy - 2; j < cy + 2; j++)
    for (let i = cx - 4; i < cx + 4; i++) {
      const at = (j * image.width + i) * 4;
      if (image.data[at + 3] < 250) continue;
      for (const k of [0, 1, 2]) sum[k] += image.data[at + k];
      n++;
    }
  expect(n).toBeGreaterThan(0);
  return toHex(sum.map((v) => v / n));
};
const marksOf = (list: string[], more: Partial<ColorSearch> = {}) =>
  drawing(layout, { ...NO_COLORS, list: list.map((hex) => ({ hex, any: false })), ...more }, null, false).hue.list;

describe.each([
  ["日间", false],
  ["夜间", true],
])("%s的色谱", (_, night) => {
  it("看到的就是点到的颜色", () => {
    const { full } = spectrum(W, 134, layout.hue, counts, ground(night));
    let worst = 0;
    for (const lane of ["vivid", "muted"] as const)
      for (let i = 1; i < 24; i++)
        for (const v of [0.25, 0.5, 0.75]) {
          const [top, height] = layout.hue[lane];
          const shown = seen(full, 2, (W * i) / 24 + BLEED, top + height * v + BLEED);
          worst = Math.max(worst, far(shown, washHex(lane, i / 24, v)));
        }
    expect(worst).toBeLessThan(0.045);
  });

  it("纸墨十段也是", () => {
    const { full } = inks(100, 134, layout.grey, counts, ground(night));
    for (let i = 0; i < 10; i++) {
      const x = (i + 0.5) * 10;
      expect(far(seen(full, 2, x + BLEED, 80 + BLEED), colorAt(layout, "grey", x, 80))).toBeLessThan(0.05);
    }
  });

  it.each([1, 1.5, 2.2])("缩放 %s 倍：选中的颜料是足的，没有被记号染色", (dpr) => {
    const scale = Math.max(2, dpr);
    const { full } = spectrum(W, 134, layout.hue, counts, ground(night, scale));
    for (const o of marksOf([hexOf("warmYellow"), hexOf("dustyPink")], { cur: 1 })) {
      const { image, x, y } = soak(o, full, night, scale);
      for (const u of [0.2, 0.35, 0.65, 0.8]) {
        const [px, py] = [o.x + o.w * u, o.y + o.h * 0.5];
        expect(far(seen(image, scale, px - x, py - y), colorAt(layout, "hue", px, py))).toBeLessThan(0.045);
      }
    }
  });
});

it("色相绕过两头时，两截底下都有墨，朝外的一头写到边上", () => {
  const edge = colorAt(layout, "hue", 6, 100);
  const pieces = marksOf([edge]);
  expect(pieces).toHaveLength(2);
  /** 从 `from` 到 `to` 这一段有多少像素沾了墨。 */
  const inked = (o: Mark, from: number, to: number) => {
    const [x0, x1] = [Math.max(0, o.x), Math.min(W, o.x + o.w)];
    const { image, x } = dash(x0, x1, lineY(o), o.seed, { night: false, open: openEnds(o), host: W, scale: 2 });
    let n = 0;
    for (let j = 0; j < image.height; j++)
      for (let i = Math.round((from - x) * 2); i < Math.round((to - x) * 2); i++)
        if (image.data[(j * image.width + i) * 4 + 3] > 60) n++;
    return n;
  };
  for (const o of pieces) {
    const [x0, x1] = [Math.max(0, o.x), Math.min(W, o.x + o.w)];
    expect(inked(o, x0, x1)).toBeGreaterThan(40);
    // 朝外的一头笔锋走干了，仍然写到边上几像素之内
    expect(openEnds(o)[0] ? inked(o, 0, 8) : inked(o, W - 8, W)).toBeGreaterThan(0);
  }
});
