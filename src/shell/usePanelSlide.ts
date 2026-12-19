import { useLayoutEffect, useState } from "react";
import type { WallSlide } from "../wall/core";

export type PanelSlide = WallSlide;

/** 只跟随并排详情面板的开合。在首次绘制前读它的过渡，图片墙可以直接按终点排。 */
export function usePanelSlide(element: HTMLElement | null, finalWidth: number | null): PanelSlide | null {
  const [slide, setSlide] = useState<PanelSlide | null>(null);
  useLayoutEffect(() => {
    if (!element || finalWidth === null) return;
    const motion = element.getAnimations().find((a) => (a as CSSTransition).transitionProperty === "--inspector-open");
    if (!motion) return;
    const style = getComputedStyle(element);
    if (style.position === "absolute" || style.position === "fixed") return;
    const by = element.getBoundingClientRect().width + (parseFloat(style.marginLeft) || 0) - finalWidth;
    const next = { by, motion };
    setSlide(next);
    // 中途反向时，旧过渡的取消只能清掉它自己。
    const finish = () => setSlide((current) => (current === next ? null : current));
    motion.finished.then(finish, finish);
    return finish;
  }, [element, finalWidth]);
  return slide;
}
