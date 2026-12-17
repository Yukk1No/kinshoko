import { useLayoutEffect, useRef, type RefObject } from "react";
import { tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";

// 参考组切换列表上桌面上那组标 `aria-current="true"`（它是“当前的一项”，不是页面），其余选中行标 `"page"`。
const SELECTED = ':is(.k-row, .lib-head-name):is([aria-current="page"], [aria-current="true"])';

type Point = { x: number; y: number };
type Flight = { animation: Animation; from: Point; to: Point };

function anchor(row: HTMLElement, base: DOMRect) {
  const rect = row.getBoundingClientRect();
  const scroll = row.closest(".side-scroll");
  return { row, scroll, scrollTop: scroll?.scrollTop ?? 0, x: rect.left - base.left, y: rect.top - base.top + 8 };
}

// 进度已经套用了弹簧曲线，包含回弹超出终点的那一段。
function position({ animation, from, to }: Flight): Point {
  const progress = animation.effect!.getComputedTiming().progress ?? 0;
  return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress };
}
const frame = ({ x, y }: Point) => ({ transform: `translate(${x}px, ${y}px)` });

// 静止时短条跟着行滚动。滑动时借用根上的 ::after，跨目录也不会被子树裁切。
export function useIndicatorSlide(nav: RefObject<HTMLElement | null>) {
  const last = useRef<ReturnType<typeof anchor> | null>(null);
  const flight = useRef<Flight | null>(null);
  useLayoutEffect(() => {
    const root = nav.current;
    if (!root) return;
    const settle = () => {
      const active = flight.current;
      if (!active) return;
      flight.current = null;
      delete root.dataset.sliding;
      active.animation.cancel();
    };
    const reanchor = (event: TransitionEvent) => {
      if (
        event.propertyName !== "height" ||
        !(event.target instanceof Element) ||
        !event.target.matches(".lib-fold,.sidebar-tree,.desk-groups-tray")
      )
        return;
      const row = root.querySelector<HTMLElement>(SELECTED);
      const next = row ? anchor(row, root.getBoundingClientRect()) : null;
      const target = flight.current?.to;
      if (target && (target.x !== next?.x || target.y !== next?.y)) settle();
      last.current = next;
    };
    root.addEventListener("transitionend", reanchor);
    root.addEventListener("scroll", settle, true);
    return () => {
      root.removeEventListener("transitionend", reanchor);
      root.removeEventListener("scroll", settle, true);
      settle();
      last.current = null;
    };
  }, [nav]);
  useLayoutEffect(() => {
    const root = nav.current;
    if (!root) return;
    const row = root.querySelector<HTMLElement>(SELECTED);
    const was = last.current;
    if (row === was?.row) return;
    const active = flight.current;
    const play = row && was && !reducedNow();
    const start = active && play ? position(active) : null;
    if (active) {
      flight.current = null;
      active.animation.cancel();
      delete root.dataset.sliding;
    }
    if (!row) {
      last.current = null;
      return;
    }
    const base = root.getBoundingClientRect();
    const to = anchor(row, base);
    last.current = to;
    if (!was || !play) return;
    const from =
      start ??
      (root.contains(was.row)
        ? anchor(was.row, base)
        : { x: was.x, y: was.y + was.scrollTop - (was.scroll?.scrollTop ?? 0) });
    const style = getComputedStyle(root);
    const duration = tokenMs("--t-indicator", style);
    if (!(duration > 0)) return;
    root.dataset.sliding = "";
    const animation = root.animate([frame(from), frame(to)], {
      duration,
      easing: style.getPropertyValue("--spring").trim(),
      pseudoElement: "::after",
      fill: "both",
    });
    flight.current = { animation, from, to };
    const done = () => {
      if (flight.current?.animation !== animation) return;
      flight.current = null;
      delete root.dataset.sliding;
      animation.cancel();
    };
    animation.onfinish = done;
    animation.oncancel = done;
  });
}
