// 尺上的位置：指着哪里就是哪种颜色、拖边界落在哪一档、色相绕过两头时接着画、墨横只跟着正在微调的那一种。
import { describe, expect, it } from "vitest";
import { type ColorSearch, NO_COLORS } from "./colorSearch";
import { lineY, openEnds } from "./mark";
import { PRESETS } from "./naming";
import { apart } from "./oklab";
import { TOLERANCES } from "./reach";
import {
  colorAt,
  drawing,
  lapsOf,
  nudged,
  place,
  type RulerLayout,
  tipLeft,
  toleranceAt,
  wetness,
} from "./rulerLayout";
import { GREYS } from "./wash";

const layout: RulerLayout = {
  hue: { width: 720, height: 134, ridge: [2, 26], vivid: [32, 44], muted: [84, 42] },
  grey: { width: 200, height: 134, ridge: [2, 26], steps: [32, 94] },
};
const hexOf = (name: string) => PRESETS.find((p) => p.name === name)!.hex;
const PINK = hexOf("dustyPink");
const YELLOW = hexOf("warmYellow");
const PURPLE = hexOf("greyPurple");
const search = (list: string[], more: Partial<ColorSearch> = {}): ColorSearch => ({
  ...NO_COLORS,
  list: list.map((hex) => ({ hex, any: false })),
  ...more,
});
/** 灰调一带里跨过色相两头的一种。 */
const EDGE = colorAt(layout, "hue", 3, 100);

describe("指着的颜色", () => {
  it("点到一种颜色，再量它的位置，还在原来那一点附近", () => {
    for (const x of [60, 230, 445, 650])
      for (const y of [50, 100]) {
        const p = place(layout, colorAt(layout, "hue", x, y), "medium");
        expect(p.role).toBe("hue");
        expect(Math.abs(p.x - x)).toBeLessThan(12);
        expect(Math.abs(p.y - y)).toBeLessThan(12);
      }
  });

  it("纸墨十段，左边是纸白，右边是墨黑", () => {
    expect(colorAt(layout, "grey", 1, 60)).toBe(GREYS[9]);
    expect(colorAt(layout, "grey", 199, 60)).toBe(GREYS[0]);
  });

  it("十三种常用色都落在尺子上", () => {
    for (const { hex } of PRESETS) {
      const p = place(layout, hex, "medium");
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(layout[p.role].width);
    }
  });
});

describe("找多宽", () => {
  it.each(["dustyPink", "sky", "inkBlack", "paperWhite"])("%s：一档比一档宽", (name) => {
    const area = TOLERANCES.map((t) => {
      const p = place(layout, hexOf(name), t);
      return p.width * p.height;
    });
    expect(area[0]).toBeLessThan(area[1]);
    expect(area[1]).toBeLessThan(area[2]);
  });

  it.each(["dustyPink", "sky", "inkBlack"])("%s：拖到哪一档的边上就是哪一档，拖过头停在同色系", (name) => {
    const hex = hexOf(name);
    for (const tolerance of TOLERANCES) {
      const p = place(layout, hex, tolerance);
      const edge = name === "inkBlack" ? p.left : p.left + p.width;
      expect(toleranceAt(layout, hex, edge, p.left + p.width / 2)).toBe(tolerance);
    }
    const p = place(layout, hex, "tight");
    const far = name === "inkBlack" ? -400 : 1400;
    expect(toleranceAt(layout, hex, far, p.left + p.width / 2)).toBe("broad");
  });
});

describe("画在尺上的记号", () => {
  it("墨横只在正在微调的那一种底下，换一种就跟过去", () => {
    for (const cur of [0, 1]) {
      const { hue } = drawing(layout, search([PINK, YELLOW], { cur }), null, false);
      expect(hue.list.filter((m) => m.kind === "on").map((m) => m.hex)).toEqual([[PINK, YELLOW][cur]]);
      expect(hue.list.filter((m) => m.kind === "set").map((m) => m.hex)).toEqual([[YELLOW, PINK][cur]]);
    }
  });

  it("色相绕过两头：两截都画，朝外的一头不收笔，两截合起来正好一段", () => {
    const { hue, frames } = drawing(layout, search([EDGE]), null, false);
    expect(hue.list).toHaveLength(2);
    expect(frames).toHaveLength(2);
    expect(hue.list.map(openEnds).sort()).toEqual([
      [false, true],
      [true, false],
    ]);
    const seen = hue.list.map((m) => Math.min(720, m.x + m.w) - Math.max(0, m.x));
    expect(seen[0] + seen[1]).toBeCloseTo(place(layout, EDGE, "medium").width, 5);
    expect(lineY(hue.list[0])).toBe(lineY(hue.list[1]));
    expect(lapsOf(layout, place(layout, YELLOW, "medium"))).toEqual([0]);
  });

  it("拖边界时才有另外两档的虚点", () => {
    const one = search([YELLOW]);
    expect(drawing(layout, one, null, false).hue.detents).toEqual([]);
    const { detents } = drawing(layout, one, null, true).hue;
    expect(detents.map((m) => m.w)).toEqual([
      place(layout, YELLOW, "tight").width,
      place(layout, YELLOW, "broad").width,
    ]);
  });

  it("指着还没选的颜色只画虚点，不写墨横", () => {
    const { hue } = drawing(layout, search([]), { hex: YELLOW, own: -1, side: 0 }, false);
    expect(hue.list.map((m) => m.kind)).toEqual(["ghost"]);
  });

  it("选了颜色，别处加水冲淡；指针回到色谱上，颜料回来一半", () => {
    expect(wetness(0, false, false)).toBe(1);
    expect(wetness(2, false, false)).toBe(0);
    expect(wetness(2, true, false)).toBeGreaterThan(wetness(2, true, true));
  });
});

describe("微调与预告", () => {
  it("方向键每次挪一点，方向和尺子一致", () => {
    const at = place(layout, YELLOW, "medium");
    expect(place(layout, nudged(YELLOW, 1, 0), "medium").x).toBeGreaterThan(at.x);
    expect(place(layout, nudged(YELLOW, -1, 0), "medium").x).toBeLessThan(at.x);
    expect(place(layout, nudged(YELLOW, 0, 1), "medium").y).toBeLessThan(at.y);
    expect(nudged(GREYS[4], 1, 0)).toBe(GREYS[3]);
    expect(apart(nudged(PURPLE, 1, 0), PURPLE)).toBeLessThan(0.2);
  });

  it("预告的纸条贴着那一段，右边放不下就换到左边，不伸出去", () => {
    const right = place(layout, colorAt(layout, "hue", 690, 50), "tight");
    expect(tipLeft(right, 720, 0, 160, 720)).toBeLessThan(right.left);
    const left = place(layout, colorAt(layout, "hue", 100, 50), "tight");
    expect(tipLeft(left, 720, 0, 160, 720)).toBeGreaterThan(left.left + left.width);
    expect(tipLeft(left, 200, 0, 190, 200)).toBeLessThanOrEqual(10);
  });
});
