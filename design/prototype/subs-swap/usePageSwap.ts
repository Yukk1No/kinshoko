// 原型替换 src/shell/usePageSwap.ts（vite.config.ts 的 resolveId 把导入改到这里）。
// “现在”照搬正式代码；甲乙丙都不收侧栏（图片墙不重排），订阅页盖在图片页上按各自的样子进出。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "../../../src/ui/reducedMotion";
import { pose } from "./pose";

export type PageSwapPhase = "in" | "out-start" | "out";

const ms = (name: string) => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;

export function pageSwapMs(phase: PageSwapPhase = "in") {
  switch (pose.variant) {
    case "a": return ms("--t-slow") + ms("--t-fast");
    case "b": return ms("--t-slow") + ms("--t-fast");
    case "c": return phase === "in" ? ms("--t-icon") + ms("--t-fast") : ms("--t-slow") + ms("--t-fast");
    default: return Math.max(ms("--t-fast") + ms("--t-pop"), ms("--t-slow"));
  }
}

/** 过渡开始前量好位置：左栏的右边（甲从这里展开）、图标轨“订阅”的中心（丙从这里长出），都相对 .app-column。 */
function measure() {
  const root = document.documentElement;
  const column = document.querySelector(".app-column")?.getBoundingClientRect();
  if (!column) return;
  const main = document.querySelector("main.app-main.main")?.getBoundingClientRect();
  if (main) root.style.setProperty("--swap-x", `${main.left - column.left}px`);
  const icons = document.querySelectorAll(".rail button");
  const icon = [...icons].find((b) => b.getAttribute("aria-label")?.includes("订阅") || b.textContent?.includes("订阅")) ?? icons[3];
  const r = icon?.getBoundingClientRect();
  if (r) {
    root.style.setProperty("--swap-ox", `${r.left + r.width / 2 - column.left}px`);
    root.style.setProperty("--swap-oy", `${r.top + r.height / 2 - column.top}px`);
  }
  root.style.setProperty("--swap-r", `${Math.hypot(column.width + 80, column.height) }px`);
}

export function usePageSwap(subscriptionsShown: boolean) {
  const reduced = useReducedMotion();
  const [phase, setPhase] = useState<PageSwapPhase | null>(null);
  const previous = useRef(subscriptionsShown);
  // 图片页还看得见时随时量好；换页那一刻图片页已经藏起，量不到。
  useLayoutEffect(() => {
    if (!subscriptionsShown && phase === null) measure();
  });
  useLayoutEffect(() => {
    if (previous.current === subscriptionsShown) return;
    previous.current = subscriptionsShown;
    if (reduced) return setPhase(null);
    if (pose.variant === "now") return setPhase(subscriptionsShown ? "in" : "out-start");
    setPhase(subscriptionsShown ? "in" : "out");
  }, [subscriptionsShown, reduced]);
  useEffect(() => {
    const root = document.documentElement;
    if (phase === null) { delete root.dataset.swapping; return; }
    root.dataset.swapping = phase === "in" ? "in" : "out";
    if (phase === "out-start") {
      let inner = 0;
      const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setPhase("out")); });
      return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
    }
    const timer = setTimeout(() => setPhase(null), pageSwapMs(phase));
    return () => clearTimeout(timer);
  }, [phase]);
  // 甲乙丙：换页的那一次渲染就当作已经在过渡里。否则这一次图片页先被藏起一帧，图片墙量到宽 0、整片重排。
  const shown = pose.variant !== "now" && !reduced && previous.current !== subscriptionsShown
    ? (subscriptionsShown ? "in" : "out")
    : phase;
  const held = pose.variant === "now" && (phase === "in" || phase === "out-start");
  return {
    phase: shown,
    paneHeld: held,
    subscriptionsLeaving: shown === "out-start" || shown === "out",
  };
}
