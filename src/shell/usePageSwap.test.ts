import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { setMedia } from "../test/platform";
import { pageSwapMs, usePageSwap } from "./usePageSwap";

// 令牌写在 tokens.css 里，jsdom 不读样式表：这里按真实值写上。
beforeEach(() => {
  document.documentElement.style.setProperty("--t-fast", "120ms");
  document.documentElement.style.setProperty("--t-slow", "260ms");
});
afterEach(() => {
  for (const name of ["--t-fast", "--t-slow", "--t-calm"]) document.documentElement.style.removeProperty(name);
  vi.useRealTimers();
  setMedia("(prefers-reduced-motion: reduce)", false);
});

/** 每次渲染记下“订阅页开没开”与当时的阶段。 */
function track(initial: boolean) {
  const renders: { shown: boolean; phase: string | null }[] = [];
  const hook = renderHook(
    ({ shown }) => {
      const swap = usePageSwap(shown);
      renders.push({ shown, phase: swap.phase });
      return swap;
    },
    { initialProps: { shown: initial } },
  );
  return { ...hook, renders };
}

describe("图片页与订阅页之间的过渡（上下翻）", () => {
  it("生产样式的秒值与毫秒值同长，反向后重新等完 Dock", () => {
    vi.useFakeTimers();
    document.documentElement.style.setProperty("--t-fast", ".12s");
    document.documentElement.style.setProperty("--t-slow", ".26s");
    const { result, rerender } = track(false);
    rerender({ shown: true });
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.phase).toBe("in");
    rerender({ shown: false });
    act(() => vi.advanceTimersByTime(379));
    expect(result.current.subscriptionsLeaving).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.phase).toBeNull();
  });

  it("去订阅页：换页的那次渲染就在过渡里，图片页往上让、订阅页从下面翻上来，过渡完就结束", () => {
    vi.useFakeTimers();
    const { result, rerender, renders } = track(false);
    expect(result.current.phase).toBeNull();
    renders.length = 0;
    rerender({ shown: true });
    // 没有一次渲染是“订阅页开了、过渡还没开始”：那样图片页会先藏起一帧，图片墙量到宽 0。
    expect(renders.every((r) => r.phase === "in")).toBe(true);
    expect(result.current).toMatchObject({ phase: "in", under: "leave", subscriptionsLeaving: false });
    act(() => vi.advanceTimersByTime(pageSwapMs()));
    expect(result.current).toMatchObject({ phase: null, under: null });
  });

  it("回图片页：订阅页往下退、图片页从上面落回原位，侧栏不收", () => {
    vi.useFakeTimers();
    const { result, rerender, renders } = track(true);
    renders.length = 0;
    rerender({ shown: false });
    expect(renders.every((r) => r.phase === "out")).toBe(true);
    expect(result.current).toMatchObject({ phase: "out", under: "return", subscriptionsLeaving: true });
    expect(result.current).not.toHaveProperty("paneHeld");
    act(() => vi.advanceTimersByTime(pageSwapMs()));
    expect(result.current.phase).toBeNull();
  });

  it("退到一半又切回订阅页：直接换成翻上来，之前的计时不会把它提前收掉", () => {
    vi.useFakeTimers();
    const { result, rerender } = track(true);
    rerender({ shown: false });
    act(() => vi.advanceTimersByTime(100));
    rerender({ shown: true });
    expect(result.current.phase).toBe("in");
    act(() => vi.advanceTimersByTime(pageSwapMs() - 100));
    expect(result.current.phase).toBe("in");
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.phase).toBeNull();
  });

  it("过渡时长按动效令牌算：翻页 --t-slow，加上 Dock 晚的一拍 --t-fast", () => {
    expect(pageSwapMs()).toBe(380);
  });

  it.each(["", "0s", "0ms", "NaN", "Infinity"])("无有效慢速时长（%s）时只等 Dock", (slow) => {
    document.documentElement.style.setProperty("--t-slow", slow);
    document.documentElement.style.setProperty("--t-fast", "  .12s  ");
    expect(pageSwapMs()).toBe(120);
  });

  it("带着作品换页只管紧接着的一次：两页不翻，多留 --t-fast 等图片落定", () => {
    vi.useFakeTimers();
    const { result, rerender } = track(false);
    act(() => result.current.arriveOver());
    expect(result.current.over).toBe(false);
    rerender({ shown: true });
    expect(result.current.over).toBe(true);
    act(() => vi.advanceTimersByTime(499));
    expect(result.current).toMatchObject({ phase: "in", over: true });
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toMatchObject({ phase: null, over: false });
    rerender({ shown: false });
    expect(result.current).toMatchObject({ phase: "out", over: false });
  });

  it("减弱动效时只短短淡过去：两页都在，过 --t-calm 就结束", () => {
    vi.useFakeTimers();
    document.documentElement.style.setProperty("--t-calm", "150ms");
    setMedia("(prefers-reduced-motion: reduce)", true);
    const { result, rerender } = track(false);
    for (const [shown, phase] of [
      [true, "in"],
      [false, "out"],
    ] as const) {
      rerender({ shown });
      act(() => vi.advanceTimersByTime(149));
      expect(result.current.phase).toBe(phase);
      act(() => vi.advanceTimersByTime(1));
      expect(result.current.phase).toBeNull();
    }
  });
});
