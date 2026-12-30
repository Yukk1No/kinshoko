// 按颜色找图的过渡：选色区收起时留到演完再卸下，减弱动效时当场换；样式只用动效令牌，不动排版。
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { setMedia } from "../test/platform";
import { cssRule } from "../ui/cssRule";
import tokens from "../styles/tokens.css?raw";
import floats from "../wall/wall-floats.css?raw";
import css from "./colors.css?raw";
import { colorReplies, stubRulerLayout } from "./colors.fixtures";
import { NO_COLORS } from "./colorSearch";
import { ColorZone } from "./ColorZone";
import type { ColorSource } from "./useColorCounts";
import type { ColorView } from "./useColorSearch";

const SLOW = 260;
const source = { here: {}, safe: false, version: 4, ready: true, adopt() {}, onError() {} } as unknown as ColorSource;
const colors = { change() {}, clear() {}, onFull() {}, source, setOpen() {} };
const zone = (open: boolean) => (
  <ColorZone
    view={{ search: NO_COLORS, open, picking: false, setPicking() {} } as unknown as ColorView}
    colors={colors}
    folded={false}
    count={null}
  />
);
const fold = () => document.querySelector<HTMLElement>(".color-fold");

beforeEach(() => {
  fakeBackend(colorReplies);
  stubRulerLayout();
  // jsdom 不读样式表：给上真实窗口里的时长。
  document.documentElement.style.setProperty("--t-slow", `${SLOW}ms`);
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  document.documentElement.style.removeProperty("--t-slow");
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("选色区的展开与收起", () => {
  it("收起时先留在原处往上收，不能再操作；演完才卸下", async () => {
    const { rerender } = render(zone(true));
    expect(screen.getByRole("region", { name: "按颜色找" })).toBeTruthy();
    expect(fold()!.dataset.leaving).toBeUndefined();

    rerender(zone(false));
    expect(fold()!.dataset.leaving).toBe("true");
    expect(fold()!.hasAttribute("inert")).toBe(true);
    expect(screen.queryByRole("region", { name: "按颜色找" })).toBeNull();
    await pass(SLOW + 20);
    expect(fold()).toBeNull();
  });

  it("收到一半又打开：接着用原来那一块，到时间也不卸下", async () => {
    const { rerender } = render(zone(true));
    const same = fold();
    rerender(zone(false));
    await pass(SLOW / 2);
    rerender(zone(true));
    expect(fold()).toBe(same);
    expect(fold()!.dataset.leaving).toBeUndefined();
    await pass(SLOW * 2);
    expect(fold()).toBe(same);
    expect(fold()!.hasAttribute("inert")).toBe(false);
  });

  it("减弱动效时当场收起，不留退场", () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    const { rerender } = render(zone(true));
    rerender(zone(false));
    expect(fold()).toBeNull();
  });
});

describe("过渡的写法", () => {
  it("选色区与胶囊的高宽连着走，时长都是动效令牌（减弱动效时归零）", () => {
    expect(cssRule(css, ".color-fold").transition).toMatch(/grid-template-rows var\(--motion-slide\)/);
    expect(cssRule(css, ".color-fold[data-leaving]")).toMatchObject({ "grid-template-rows": "0fr", opacity: "0" });
    // 只在走高度时裁住：停稳以后，色谱旁的纸条还能伸到外面。
    expect(cssRule(css, ".color-fold > div")).toMatchObject({
      "min-height": "0",
      animation: "fold-clip var(--t-slow)",
    });
    expect(cssRule(css, ".color-fold > div")["overflow-y"]).toBeUndefined();
    expect(cssRule(css, ".color-fold[data-leaving] > div")["overflow-y"]).toBe("clip");
    expect(cssRule(floats, ".k-pill-fold").transition).toMatch(/grid-template-columns var\(--motion-slide\)/);
    expect(cssRule(floats, ".k-pill-fold[data-leaving]")["grid-template-columns"]).toBe("0fr");
  });

  // 水彩盘、色谱与试色：时长与先后都是令牌，减弱动效时一起归零，一帧到位；色谱的遮罩只在动的时候有。
  it("水彩盘上色、色谱化开、试色落下都只用动效令牌", () => {
    expect(cssRule(css, ".pan > .dab:last-child").transition.replace(/\s+/g, " ")).toBe(
      "opacity var(--t-progress) var(--ease), scale var(--t-progress) var(--ease)",
    );
    expect(cssRule(css, ".ruler .wash").animation).toBe("wash-run var(--t-wash) var(--ease) backwards");
    expect(cssRule(css, ".ruler .wash").mask).toBeUndefined();
    expect(cssRule(css, ".preset > .dab")["animation-delay"]).toBe("calc(var(--i) * var(--t-stagger))");
    const reduced = tokens.slice(tokens.indexOf("prefers-reduced-motion"));
    for (const token of ["--t-progress", "--t-wash", "--t-slow", "--t-stagger", "--t-indicator"])
      expect(reduced).toContain(`${token}: 0ms;`);
  });

  // 顶栏按量到的宽度决定写几块（fitChips.ts）：过渡中改宽度会量错。
  it("顶栏的颜色换样子时只动透明度与位移", () => {
    const frames = /@keyframes chip-in \{([\s\S]*?)\n\}/.exec(css)![1];
    expect([...frames.matchAll(/([\w-]+):/g)].map(([, property]) => property)).toEqual(["opacity", "translate"]);
  });
});
