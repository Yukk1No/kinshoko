import { useEffect, useEffectEvent, useState } from "react";
import { flushSync } from "react-dom";
import type { WallSlide } from "../wall/core";

export type PanelSlide = WallSlide;

/** 图片墙旁边的一个面板。`finalWidth` 是它这次开合的终点宽度；浮在墙上、不占墙的宽度时为 null。 */
export type SlidingPanel = { element: HTMLElement | null; finalWidth: number | null; moveAsUnit?: boolean };

/** 面板在墙边占的宽度：纸本身加上两侧的桌面空隙（#608），与 finalWidth 同一口径。 */
const occupied = (element: HTMLElement) => {
  const style = getComputedStyle(element);
  return (
    element.getBoundingClientRect().width + (parseFloat(style.marginLeft) || 0) + (parseFloat(style.marginRight) || 0)
  );
};

/** 面板脱离并排（浮在墙上）：不管终点怎么算，都不占墙的宽度。 */
const outOfFlow = (element: HTMLElement) => {
  const position = getComputedStyle(element).position;
  return position === "absolute" || position === "fixed";
};

const widthTransition = (element: HTMLElement) =>
  element.getAnimations().find((a) => (a as CSSTransition).transitionProperty === "width");

/**
 * 任一面板的宽度过渡进行中时给出 PanelSlide，全部结束后为 null。过渡一开始就知道终点，
 * 图片墙可以直接按终点宽度排好，让卡片和面板同起同落，不跟着面板平移后再折回来。
 * 窄窗口里侧栏与详情面板会一起让位，所以 `by` 是所有占墙宽的面板的变化量之和，节奏取自刚开始的那个面板；
 * 一个先结束时 slide 不变，免得拿开始时的变化量和已经变了的墙宽重算一遍。
 * 计数、只认自身 width 过渡、在事件里同步提交：过渡中途反向时旧的取消、新的开始，两个事件的先后不定；
 * 浏览器在同一帧里先派发过渡事件、后报告尺寸变化，要赶在尺寸观察之前（#162）。面板的个数不能变。
 */
export function usePanelSlide(panels: readonly SlidingPanel[]): PanelSlide | null {
  /** 监听只在面板元素换了时重装，量的时候读这次渲染的面板（各自的终点宽度）。 */
  const slideFor = useEffectEvent((element: HTMLElement): PanelSlide | null => {
    if (panels.find((panel) => panel.element === element)?.finalWidth === null || outOfFlow(element)) return null;
    const transition = widthTransition(element);
    const timing = transition?.effect?.getTiming();
    // 事件到达前宽度过渡可能已经取消。样式里列着所有属性的曲线，不能拿来当一条动画用。
    if (typeof timing?.duration !== "number" || !timing.easing) return null;
    let by = 0;
    let moveAsUnit = false;
    for (const panel of panels) {
      if (!panel.element || panel.finalWidth === null || outOfFlow(panel.element)) continue;
      const delta = occupied(panel.element) - panel.finalWidth;
      by += delta;
      // 两边一起让位时，先收到哪边的事件都按整面墙处理。忽略缩放造成的亚像素误差。
      if (panel.moveAsUnit && Math.round(delta) !== 0) moveAsUnit = true;
    }
    return {
      by,
      ...(moveAsUnit && { moveAsUnit }),
      duration: timing.duration,
      easing: timing.easing,
      startTime: typeof transition?.startTime === "number" ? transition.startTime : null,
    };
  });
  const [state, setState] = useState<{ running: number; slide: PanelSlide | null }>({ running: 0, slide: null });
  useEffect(
    () => {
      setState({ running: 0, slide: null });
      const elements = panels.flatMap((panel) => panel.element ?? []);
      const own = (e: Event) => e.target === e.currentTarget && (e as TransitionEvent).propertyName === "width";
      const start = (e: Event) => {
        if (!own(e)) return;
        const slide = slideFor(e.currentTarget as HTMLElement);
        flushSync(() => setState((s) => ({ running: s.running + 1, slide: slide ?? s.slide })));
      };
      const stop = (e: Event) => {
        if (!own(e)) return;
        // 中途反向时 Chromium 先发取消，新过渡的 transitionrun 下一帧才到：slide 先留着，墙不按中途的宽度多排一次。
        const replaced = e.type === "transitioncancel" && widthTransition(e.currentTarget as HTMLElement) !== undefined;
        flushSync(() =>
          setState((s) =>
            s.running <= 1 ? { running: 0, slide: replaced ? s.slide : null } : { ...s, running: s.running - 1 },
          ),
        );
      };
      for (const element of elements) {
        element.addEventListener("transitionrun", start);
        element.addEventListener("transitionend", stop);
        element.addEventListener("transitioncancel", stop);
      }
      return () => {
        for (const element of elements) {
          element.removeEventListener("transitionrun", start);
          element.removeEventListener("transitionend", stop);
          element.removeEventListener("transitioncancel", stop);
        }
        setState({ running: 0, slide: null });
      };
    },
    // biome-ignore lint/correctness/useExhaustiveDependencies: 只在面板元素换了时重装监听（面板个数不变）；量的时候由 slideFor 读这次渲染的面板
    panels.map((panel) => panel.element),
  );
  return state.slide;
}
