import { describe, expect, it } from "vitest";
import { cornerFit, densityTier } from "./densityTier";

// Dock 宽度：巡航宽档 7 × 40 + 7 × 2 + 11 + 16 = 321；看一位画师时多一格返回与一条分隔线，8 × 40 + 9 × 2 + 2 × 11 + 16
// = 376；紧凑档 7 × 32 + 7 + 8 = 239（主区 < 400，没有返回格）。
const CRUISE = 321;
const BACK = 376;
const COMPACT = 239;

describe("图片大小浮岛避让居中的 Dock", () => {
  it("巡航：813 起展开滑条，449–812 收成圆钮，再窄收进账号面板", () => {
    expect(densityTier({ mainWidth: 1200, dockWidth: CRUISE })).toBe("slider");
    expect(densityTier({ mainWidth: 813, dockWidth: CRUISE })).toBe("slider");
    expect(densityTier({ mainWidth: 812, dockWidth: CRUISE })).toBe("knob");
    expect(densityTier({ mainWidth: 700, dockWidth: CRUISE })).toBe("knob");
    expect(densityTier({ mainWidth: 449, dockWidth: CRUISE })).toBe("knob");
    expect(densityTier({ mainWidth: 448, dockWidth: CRUISE })).toBe("menu");
    expect(densityTier({ mainWidth: 400, dockWidth: CRUISE })).toBe("menu");
  });

  it("看一位画师（多返回格）：868 起展开滑条，504–867 收成圆钮，再窄收进账号面板", () => {
    expect(densityTier({ mainWidth: 868, dockWidth: BACK })).toBe("slider");
    expect(densityTier({ mainWidth: 867, dockWidth: BACK })).toBe("knob");
    expect(densityTier({ mainWidth: 504, dockWidth: BACK })).toBe("knob");
    expect(densityTier({ mainWidth: 503, dockWidth: BACK })).toBe("menu");
  });

  it("紧凑：367 起是圆钮，256 收进账号面板", () => {
    expect(densityTier({ mainWidth: 399, dockWidth: COMPACT })).toBe("knob");
    expect(densityTier({ mainWidth: 367, dockWidth: COMPACT })).toBe("knob");
    expect(densityTier({ mainWidth: 366, dockWidth: COMPACT })).toBe("menu");
    expect(densityTier({ mainWidth: 256, dockWidth: COMPACT })).toBe("menu");
  });

  it("Dock 变宽（搜索条、多选）时按实际宽度让位", () => {
    expect(densityTier({ mainWidth: 900, dockWidth: 520 })).toBe("knob");
    expect(densityTier({ mainWidth: 600, dockWidth: 520 })).toBe("menu");
  });

  it("紧凑 Dock 在 256 主区里放得下：239 ≤ 256 − 左右各 8", () => {
    expect(COMPACT).toBeLessThanOrEqual(256 - 16);
  });
});

describe("打标圆钮与图片大小排成一组（#175）", () => {
  const fit = (mainWidth: number, dockWidth = CRUISE, rightBound?: number) =>
    cornerFit({ mainWidth, dockWidth, rightBound, badge: true });

  it("没有圆钮时与原来的三档一样", () => {
    for (const width of [256, 448, 449, 600, 812, 813, 1200])
      expect(cornerFit({ mainWidth: width, dockWidth: CRUISE, badge: false })).toEqual({
        tier: densityTier({ mainWidth: width, dockWidth: CRUISE }),
        badge: null,
      });
  });

  it("巡航：909 起圆钮 + 滑条，545 起圆钮 + 圆钮，449 起只留圆钮，再窄升到 Dock 上方（±1 px）", () => {
    expect(fit(909)).toEqual({ tier: "slider", badge: "row" });
    expect(fit(908)).toEqual({ tier: "knob", badge: "row" });
    expect(fit(545)).toEqual({ tier: "knob", badge: "row" });
    expect(fit(544)).toEqual({ tier: "menu", badge: "row" });
    expect(fit(449)).toEqual({ tier: "menu", badge: "row" });
    expect(fit(448)).toEqual({ tier: "menu", badge: "raised" });
  });

  it("详情面板浮在主区上时按它的左缘算（Dock 居中，右界少 300 门槛高 600）", () => {
    expect(fit(1509, CRUISE, 1509 - 300)).toEqual({ tier: "slider", badge: "row" });
    expect(fit(1508, CRUISE, 1508 - 300)).toEqual({ tier: "knob", badge: "row" });
    expect(densityTier({ mainWidth: 1100, dockWidth: CRUISE, rightBound: 800 })).toBe("knob");
    expect(densityTier({ mainWidth: 1100, dockWidth: CRUISE })).toBe("slider");
  });

  it("搜索条、多选按实测宽度重新判档", () => {
    expect(fit(900, 520)).toEqual({ tier: "knob", badge: "row" });
    expect(fit(700, 520)).toEqual({ tier: "menu", badge: "row" });
    expect(fit(640, 520)).toEqual({ tier: "menu", badge: "raised" });
  });
});
