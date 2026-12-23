import { expect, it } from "vitest";
import { arrange, STROKE, strokeOf } from "./strokeShape";

const colors = [
  { hex: "#38486a", share: 0.52 },
  { hex: "#8a6b5a", share: 0.25 },
  { hex: "#c4473a", share: 0.13 },
  { hex: "#f4efe6", share: 0.07 },
  { hex: "#6f9a5b", share: 0.03 },
];

it("几段首尾相接铺满整笔，再少的颜色也有一段能点到的宽度", () => {
  const dabs = strokeOf(colors);
  expect(dabs[0].from).toBe(0);
  expect(dabs.at(-1)!.to).toBe(STROKE.width);
  for (const [i, dab] of dabs.entries()) {
    if (i > 0) expect(dab.from).toBe(dabs[i - 1].to);
    expect(dab.to - dab.from).toBeGreaterThanOrEqual(24);
    expect(dab.paint).toMatch(/^M/);
  }
  expect(dabs[0].to - dabs[0].from).toBeGreaterThan(dabs[1].to - dabs[1].from);
});

it("同一组颜色每次画出来都一样；只有一种颜色也画得成，没有颜色就没有笔触", () => {
  expect(strokeOf(colors)).toEqual(strokeOf(colors));
  expect(strokeOf(colors.slice(0, 1))).toMatchObject([{ hex: "#38486a", from: 0, to: STROKE.width }]);
  expect(strokeOf([])).toEqual([]);
});

it("贴近纸色的浅色不落在枯笔收尾处", () => {
  const last = [colors[0], colors[1], colors[2], colors[4], colors[3]];
  expect(arrange(last).map(({ hex }) => hex)).toEqual(["#38486a", "#8a6b5a", "#f4efe6", "#c4473a", "#6f9a5b"]);
});
