import css from "./inspector.css?raw";
import { afterEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { usePanelSlide } from "./usePanelSlide";

afterEach(() => vi.restoreAllMocks());

function setup(width = 320) {
  const panel = document.createElement("aside");
  const rect = vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 800));
  const { result, rerender } = renderHook(
    (final: number | null) => usePanelSlide(final === null ? null : panel, final ?? 0),
    {
      initialProps: width as number | null,
    },
  );
  const run = (final: number | null, duration = 260, startTime: number | null = null) => {
    const animation = Object.assign(panel.animate([], { duration, easing: "ease-out" }), {
      transitionProperty: "--inspector-open",
      startTime,
    });
    rerender(final);
    return animation;
  };
  return { panel, rect, result, run, rerender };
}

it("按详情面板的开合节奏重排，纸间缝算进宽度", async () => {
  const { panel, result, run } = setup(312);
  panel.style.marginLeft = "8px";
  const motion = run(0, 300, 500);
  expect(result.current).toEqual({ by: 320, motion });
  await act(async () => motion.finish());
  expect(result.current).toBeNull();
});

it("中途反向按新终点算，旧动画的取消不提前结束新动画", async () => {
  const { rect, result, run } = setup();
  const first = run(0);
  expect(result.current?.by).toBe(320);
  rect.mockReturnValue(new DOMRect(0, 0, 100, 800));
  first.cancel();
  const second = run(320, 120);
  await act(async () => first.finished.catch(() => {}));
  expect(result.current).toEqual({ by: -220, motion: second });
  await act(async () => second.finish());
  expect(result.current).toBeNull();
});

it("拖动打断开合时结束等待", async () => {
  const { result, run } = setup();
  const motion = run(0);
  expect(result.current).not.toBeNull();
  await act(async () => motion.cancel());
  expect(result.current).toBeNull();
});

it("浮起和退场中仍浮起的详情不占宽度", () => {
  const { panel, result, run } = setup();
  run(null).cancel();
  expect(result.current).toBeNull();
  panel.style.position = "absolute";
  run(0);
  expect(result.current).toBeNull();
});

it("没有开合过渡或只有其他属性的动画时，墙直接按实际宽度排", () => {
  const { panel, result, rerender } = setup();
  rerender(0);
  expect(result.current).toBeNull();
  Object.assign(panel.animate([], { duration: 200, easing: "linear" }), { transitionProperty: "color" });
  rerender(320);
  expect(result.current).toBeNull();
});

it("面板改为浮起后，即使旧过渡未结束也不再等待", () => {
  const { result, run, rerender } = setup();
  run(0);
  expect(result.current).not.toBeNull();
  rerender(null);
  expect(result.current).toBeNull();
});

it("固定宽纸面只过渡位移，墙已在终点，不再量纸面或叠加宽度", async () => {
  const { panel, rect, result, rerender } = setup();
  const motion = Object.assign(panel.animate([], { duration: 260 }), { transitionProperty: "translate" });
  rerender(0);
  expect(result.current).toEqual({ by: 0, motion });
  expect(rect).not.toHaveBeenCalled();
  expect(css).toMatch(/\.inspector\s*\{[^}]*transition:\s*translate /);
  expect(css).not.toContain("var(--inspector-open)");
  await act(async () => motion.finish());
  expect(result.current).toBeNull();
});
