// 人眼看到的明度（CIE L*）与同样明度的灰：看明度时整笔颜料和明度尺都按它画。
import { describe, expect, it } from "vitest";
import { grayOf, lightness } from "./lightness";

describe("明度", () => {
  it.each([
    ["#000000", 0],
    ["#777777", 50],
    ["#ffffff", 100],
    // 同样是满的一个通道，绿看着最亮，蓝最暗。
    ["#ff0000", 53],
    ["#00ff00", 88],
    ["#0000ff", 32],
    ["#FFCF1A", 85],
  ])("%s 是 %i", (hex, value) => expect(Math.round(lightness(hex))).toBe(value));

  it("很暗的一段按直线算，不会算成负数", () => {
    expect(lightness("#010101")).toBeGreaterThan(0);
    expect(lightness("#010101")).toBeLessThan(1);
  });

  it("换成的灰三个通道相同，明度和原来的颜色一样", () => {
    for (const hex of ["#38486a", "#c4473a", "#6f9a5b", "#10c8dc", "#ffcf1a", "#0000ff", "#000000", "#ffffff"]) {
      const gray = grayOf(hex);
      expect(gray).toMatch(/^#(\w\w)\1\1$/);
      expect(Math.abs(lightness(gray) - lightness(hex)), hex).toBeLessThan(0.5);
    }
    expect(grayOf("#777777")).toBe("#777777");
  });
});
