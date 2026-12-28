import { useImperativeHandle, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { arcSpring, tokenMs } from "./motion";
import { reducedNow, useReducedMotion } from "./reducedMotion";

/** Let flex and max-height settle once. Only the visual scale follows the old border box (#453). */
export function DialogHeight({
  children,
  className = "",
  ref,
  "data-k-scroll-viewport": viewport,
}: {
  children: ReactNode;
  className?: string;
  ref?: Ref<HTMLDivElement>;
  /** 滚动区给视口的标记（src/ui/ScrollArea.tsx），落在根上，藏起系统滚动条的规则靠它。 */
  "data-k-scroll-viewport"?: string;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => outerRef.current!, []);
  useLayoutEffect(() => {
    const outer = outerRef.current!;
    const layer = outer.closest<HTMLElement>(".k-dialog") ?? outer;
    let height = 0;
    let delta = 0;
    let flip: Animation | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry.borderBoxSize[0].blockSize;
      if (next === height) return;
      // Timing progress already includes easing. No computed transform or layout read on interruption.
      const progress = flip?.effect?.getComputedTiming().progress ?? 1;
      const from = height + delta * (1 - progress);
      flip?.cancel();
      flip = undefined;
      height = next;
      delta = from - next;
      if (!from || !next || Math.abs(delta) < 1 || reducedNow() || layer.hasAttribute("data-ending-style")) return;
      const style = getComputedStyle(layer.ownerDocument.documentElement);
      flip = layer.animate(
        [
          { scale: `1 ${from / next}`, transformOrigin: "center" },
          { scale: "1 1", transformOrigin: "center" },
        ],
        { duration: tokenMs("--t-slow", style), easing: style.getPropertyValue("--ease").trim() },
      );
    });
    observer.observe(layer, { box: "border-box" });
    return () => {
      observer.disconnect();
      flip?.cancel();
    };
  }, []);

  return (
    <div ref={outerRef} className={`k-dialog-height ${className}`.trimEnd()} data-k-scroll-viewport={viewport}>
      <div className="k-dialog-height-inner">{children}</div>
    </div>
  );
}

/** 正在退场的旧内容不再接受焦点，也不再被读屏读到。 */
function LeavingInert({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  return (
    <div className="k-dialog-swap-page" inert={!present} aria-hidden={present ? undefined : true}>
      {children}
    </div>
  );
}

type SwapMotion = { axis: "x" | "y"; sign: number };
const SHIFT = 8;
const shifted = ({ axis }: SwapMotion, by: number) => (axis === "x" ? { x: by } : { y: by });
const swapVariants = {
  enter: (swap: SwapMotion) => ({ opacity: 0, ...shifted(swap, swap.sign * SHIFT) }),
  shown: { opacity: 1, x: 0, y: 0 },
  // 旧内容按 --t-fast 退得比新内容进得快，两页文字不长时间叠在一起。
  leave: (swap: SwapMotion) => ({ opacity: 0, ...shifted(swap, -swap.sign * SHIFT), transition: { duration: 0.12 } }),
};

/**
 * 换步骤时内容交替：`step` 变大算前进，新内容从前进方向进来，旧内容往反方向退出；变小反过来。
 * `axis` 是位移方向：向导横向（默认），设置页签这样上下排列的传 "y"。放在 DialogHeight 里，高度由它过渡。
 * 外面滚动过时，新内容从顶部开始，退场的旧内容留在原来看到的位置。
 */
export function DialogSwap({ step, axis = "x", children }: { step: number; axis?: "x" | "y"; children: ReactNode }) {
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const previous = useRef({ step, sign: 1 });
  const sign = Math.sign(step - previous.current.step) || previous.current.sign;
  useLayoutEffect(() => {
    previous.current = { step, sign };
    const scroller = rootRef.current?.closest<HTMLElement>(".k-dialog-height");
    const scrolled = scroller?.scrollTop;
    if (!scroller || !scrolled) return;
    scroller.scrollTop = 0;
    rootRef.current!.querySelectorAll<HTMLElement>(":scope > .k-dialog-swap-step > [inert]").forEach((leaving) => {
      leaving.style.translate = `0 ${-scrolled}px`;
    });
  }, [step, sign]);
  if (reduced)
    return (
      <div ref={rootRef} className="k-dialog-swap">
        <div key={step} className="k-dialog-swap-page">
          {children}
        </div>
      </div>
    );
  const custom: SwapMotion = { axis, sign };
  return (
    <div ref={rootRef} className="k-dialog-swap">
      <AnimatePresence mode="popLayout" initial={false} custom={custom}>
        <motion.div
          key={step}
          className="k-dialog-swap-step"
          custom={custom}
          variants={swapVariants}
          initial="enter"
          animate="shown"
          exit="leave"
          transition={arcSpring.snappy}
        >
          <LeavingInert>{children}</LeavingInert>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
