import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { animate, AnimatePresence, motion, type MotionValue, useIsPresent, useMotionValue } from "motion/react";
import { animateSafe, arcSpring, tokenMs } from "./motion";
import { reducedNow, useReducedMotion } from "./reducedMotion";

/** 后一格比前一格晚这么多秒露出来：先撑开，再一样样浮现。 */
const LAG = 0.045;
const FIRST = 0.09;

const hidden = { opacity: 0, filter: "blur(6px)", scale: 0.86 };
const variants = {
  hidden,
  shown: (order: number) => ({
    opacity: 1,
    filter: "blur(0px)",
    scale: 1,
    transition: { ...arcSpring.smooth, delay: FIRST + order * LAG },
    // 停稳后不留滤镜，字照常清楚。
    transitionEnd: { filter: "none" },
  }),
  // 退得比进得快：形状还没收完，字已经让开，不会被边缘切到。
  gone: { ...hidden, scale: 0.94, transition: { duration: 0.14 } },
};

/**
 * 灵动岛的外壳：一块玻璃底从头到尾是同一块，里面有什么就长多宽。
 * `shape` 变了（多一样、少一样、换一句话），玻璃横着伸缩的同时上下轻轻压扁再弹回，像一滴水被拉长；字不跟着变形。
 */
export function useIslandSquash(shape: string) {
  const skin = useRef<HTMLSpanElement>(null);
  const last = useRef(shape);
  useEffect(() => {
    if (last.current === shape) return;
    last.current = shape;
    const ms = reducedNow() ? 0 : tokenMs("--t-island");
    if (ms && skin.current)
      animateSafe(
        skin.current,
        { scale: ["1 1", "1 0.9", "1 1.045", "1 0.99", "1 1"], offset: [0, 0.22, 0.52, 0.78, 1] },
        { duration: ms, easing: "ease-in-out" },
      );
  }, [shape]);
  return skin;
}

/**
 * 岛里的一格。`id` 换了就换内容：旧的在原处虚化让开，新的浮现，宽度用弹簧跟到新内容那么宽；`id` 为 null 时收到 0。
 * 几格排成一行，岛的总宽就是它们加起来；中途又变时弹簧带着现在的速度接着走。减弱动效时直接是最后的样子。
 */
export function IslandSlot({
  id,
  order = 0,
  clip = true,
  children,
}: {
  id: string | null;
  /** 第几个露出来。 */
  order?: number;
  /** 裁住伸到格子外面的内容；圆钮的焦点环要露出来，不裁。 */
  clip?: boolean;
  children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const spring = useMotionValue(0);
  const width = useMotionValue(0);
  useLayoutEffect(() => {
    // 弹过头时宽度不能是负的。
    const follow = spring.on("change", (value) => width.set(Math.max(0, value)));
    return () => {
      follow();
      spring.stop();
    };
  }, [spring, width]);
  useLayoutEffect(() => {
    if (id === null) animate(spring, 0, arcSpring.island);
  }, [id, spring]);
  if (reduced)
    return id === null ? null : (
      <div className="k-island-slot">
        <div className="k-island-layer">{children}</div>
      </div>
    );
  return (
    <motion.div className="k-island-slot" data-clip={clip || undefined} style={{ width }}>
      <AnimatePresence>
        {id !== null && (
          <Layer key={id} order={order} spring={spring}>
            {children}
          </Layer>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function Layer({ order, spring, children }: { order: number; spring: MotionValue<number>; children: ReactNode }) {
  const present = useIsPresent();
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!present) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
      animate(spring, width, arcSpring.island);
    });
    observer.observe(node.current!, { box: "border-box" });
    return () => observer.disconnect();
  }, [present, spring]);
  return (
    <motion.div
      ref={node}
      className="k-island-layer"
      custom={order}
      variants={variants}
      initial="hidden"
      animate="shown"
      exit="gone"
      inert={!present}
      aria-hidden={present ? undefined : true}
    >
      {children}
    </motion.div>
  );
}
