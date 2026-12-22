import { describe, expect, it } from "vitest";
import { paletteOf } from "./imagePalette";

const pixels = (...runs: [count: number, r: number, g: number, b: number, a?: number][]) =>
  new Uint8ClampedArray(runs.flatMap(([count, r, g, b, a = 255]) => Array(count).fill([r, g, b, a]).flat()));

describe("从图里取主色", () => {
  it("按占的面积从大到小排，各段比例加起来是 1", () => {
    const colors = paletteOf(pixels([60, 240, 230, 210], [30, 40, 60, 120], [10, 200, 40, 60]));
    expect(colors.map((c) => c.hex)).toEqual(["#f0e6d2", "#283c78", "#c8283c"]);
    expect(colors.map((c) => c.share)).toEqual([0.6, 0.3, 0.1]);
  });

  it("相近的颜色合成一段", () => {
    expect(paletteOf(pixels([50, 100, 100, 100], [50, 118, 118, 118]))).toHaveLength(1);
  });

  it("透明的像素不算；全透明时没有颜色", () => {
    expect(paletteOf(pixels([90, 0, 0, 0, 0], [10, 200, 40, 60]))).toEqual([{ hex: "#c8283c", share: 1 }]);
    expect(paletteOf(pixels([10, 0, 0, 0, 0]))).toEqual([]);
  });

  it("最多取 limit 种，鲜艳的小块排在大片灰之前", () => {
    const colors = paletteOf(pixels([45, 128, 128, 128], [40, 30, 30, 30], [15, 230, 20, 40]), 2);
    expect(colors.map((c) => c.hex)).toContain("#e61428");
  });
});
