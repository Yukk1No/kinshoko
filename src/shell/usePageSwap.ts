import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { tokenMs } from "../ui/motion";
import { useReducedMotion } from "../ui/reducedMotion";

export type PageSwapPhase = "in" | "out";

/**
 * 与 page-swap.css 的动画同长：两页上下翻用 --t-slow，订阅页 Dock 晚 --t-fast 升上来也在这段里；
 * 减弱动效时只淡过去，用 --t-calm。图片飞着换页（`over`）时多留 --t-fast，等弹簧落定再收掉订阅页。
 * 时长从令牌读，不另写数值。
 */
export function pageSwapMs(reduced = false, over = false) {
  const style = getComputedStyle(document.documentElement);
  if (reduced) return tokenMs("--t-calm", style);
  return tokenMs("--t-slow", style) + tokenMs("--t-fast", style) * (over ? 2 : 1);
}

/**
 * 图片页与订阅页之间的过渡（维护者 2026-12-11 选“乙 上下翻”）：图标轨上订阅在下面，所以去订阅页时
 * 订阅页从下面翻上来、盖在图片页上，图片页往上让、淡出；回来时订阅页往下退，图片页从上面落回原位。
 * 侧栏不收，图片墙不重排。两页的详情面板位置、大小都一样，停在原处，只有里面的内容淡过去。`phase` 只在过渡中不为 null：
 * - `in`：订阅页翻上来，图片页还挂着（`under: "leave"`）；
 * - `out`：订阅页往下退，图片页落回（`under: "return"`）。
 * 换页的那次渲染就已经在过渡里：不然图片页会先被藏起一帧，图片墙量到宽 0、整片重排。
 * 减弱动效时阶段照走，只淡过去、不移动。
 *
 * 带着一件作品去、或从它回来时（先调 `arriveOver`），换页由图片的飞行说明去向：两页都不翻，查看器直接开在图片页上面
 * （`over`）。只管紧接着的那一次换页。
 */
export function usePageSwap(subscriptionsShown: boolean) {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<PageSwapPhase | null>(null);
  const previous = useRef(subscriptionsShown);
  const nextOver = useRef(false);
  const [keptOver, setKeptOver] = useState(false);
  const switching = previous.current !== subscriptionsShown;
  useLayoutEffect(() => {
    if (previous.current === subscriptionsShown) return;
    previous.current = subscriptionsShown;
    setPhase(subscriptionsShown ? "in" : "out");
    setKeptOver(nextOver.current);
    nextOver.current = false;
  }, [subscriptionsShown]);
  useEffect(() => {
    if (phase === null) return;
    const timer = setTimeout(() => setPhase(null), pageSwapMs(reduced, keptOver));
    return () => clearTimeout(timer);
  }, [phase, reduced, keptOver]);
  const arriveOver = useCallback(() => {
    nextOver.current = true;
  }, []);
  const shown: PageSwapPhase | null = switching ? (subscriptionsShown ? "in" : "out") : phase;
  return {
    phase: shown,
    /** 底下的图片页这一刻怎么动：往上让开，或落回原位。 */
    under: shown === "in" ? ("leave" as const) : shown === "out" ? ("return" as const) : null,
    /** 订阅页已经关了、还在往下退。 */
    subscriptionsLeaving: shown === "out",
    over: shown !== null && (switching ? nextOver.current : keptOver),
    arriveOver,
  };
}
