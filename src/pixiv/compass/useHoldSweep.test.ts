import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_DELAY, SWEEP, useHoldSweep } from "./useHoldSweep";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(count: number) {
  const onTap = vi.fn();
  const onClearAll = vi.fn();
  const hook = renderHook(({ n }) => useHoldSweep(n, { onTap, onClearAll }), { initialProps: { n: count } });
  const lit = () => Array.from({ length: hook.result.current.size }, (_, i) => hook.result.current.lit(i));
  return { hook, onTap, onClearAll, lit };
}

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("按住 × 清空全部", () => {
  it("很快松开只删这一条", () => {
    const { hook, onTap, onClearAll } = setup(4);
    act(() => hook.result.current.start(2));
    advance(HOLD_DELAY - 50);
    act(() => hook.result.current.release());
    expect(onTap).toHaveBeenCalledWith(2);
    expect(onClearAll).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toBe("idle");
  });

  it("按住后从按着的那条往两边逐条扩展，按满松手清空全部", () => {
    const { hook, onTap, onClearAll, lit } = setup(5);
    act(() => hook.result.current.start(1));
    expect(lit()).toEqual([false, false, false, false, false]);
    advance(HOLD_DELAY);
    expect(hook.result.current.phase).toBe("sweep");
    expect(lit()).toEqual([false, true, false, false, false]);
    // 从第 2 条往两边：最远是第 5 条，离它 3 条，分 3 步走完 SWEEP。
    advance(SWEEP / 3);
    expect(lit()).toEqual([true, true, true, false, false]);
    advance(SWEEP / 3);
    expect(lit()).toEqual([true, true, true, true, false]);
    advance(SWEEP / 3);
    expect(lit()).toEqual([true, true, true, true, true]);
    expect(hook.result.current.phase).toBe("full");
    // 按满了还按着：不自己清，等松手。
    advance(5000);
    expect(onClearAll).not.toHaveBeenCalled();
    act(() => hook.result.current.release());
    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(onTap).not.toHaveBeenCalled();
    expect(hook.result.current.phase).toBe("idle");
  });

  it("扩展到一半松手就取消，一条都不删", () => {
    const { hook, onTap, onClearAll, lit } = setup(5);
    act(() => hook.result.current.start(0));
    advance(HOLD_DELAY + SWEEP / 2);
    expect(lit().filter(Boolean).length).toBeGreaterThan(1);
    expect(hook.result.current.phase).toBe("sweep");
    act(() => hook.result.current.release());
    expect(onTap).not.toHaveBeenCalled();
    expect(onClearAll).not.toHaveBeenCalled();
    expect(lit().some(Boolean)).toBe(false);
  });

  it("中途取消（指针移开、Esc、窗口失焦）不删任何一条", () => {
    const { hook, onTap, onClearAll } = setup(3);
    act(() => hook.result.current.start(1));
    advance(HOLD_DELAY + SWEEP + 10);
    expect(hook.result.current.phase).toBe("full");
    act(() => hook.result.current.cancel());
    act(() => hook.result.current.release());
    expect(onTap).not.toHaveBeenCalled();
    expect(onClearAll).not.toHaveBeenCalled();
  });

  it("窗口失焦时取消", () => {
    const { hook, onClearAll } = setup(2);
    act(() => hook.result.current.start(0));
    advance(HOLD_DELAY + SWEEP + 10);
    act(() => void window.dispatchEvent(new Event("blur")));
    act(() => hook.result.current.release());
    expect(onClearAll).not.toHaveBeenCalled();
  });

  it("记录条数变了（比如别处清空）就取消", () => {
    const { hook, onClearAll } = setup(3);
    act(() => hook.result.current.start(0));
    advance(HOLD_DELAY);
    hook.rerender({ n: 2 });
    expect(hook.result.current.phase).toBe("idle");
    act(() => hook.result.current.release());
    expect(onClearAll).not.toHaveBeenCalled();
  });

  it("只有一条时按住到点就算按满", () => {
    const { hook, onClearAll } = setup(1);
    act(() => hook.result.current.start(0));
    advance(HOLD_DELAY);
    expect(hook.result.current.phase).toBe("full");
    act(() => hook.result.current.release());
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });

  it("没在按时松手什么也不做", () => {
    const { hook, onTap, onClearAll } = setup(3);
    act(() => hook.result.current.release());
    expect(onTap).not.toHaveBeenCalled();
    expect(onClearAll).not.toHaveBeenCalled();
  });
});
