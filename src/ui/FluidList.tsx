import { useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { useFluidHover, type Highlight } from "./vendor/fluid/use-fluid-hover";
import { spring } from "./motion";
import { useReducedMotion } from "./reducedMotion";

// Use the first row as a stable surface for this hover session. Only its transform changes.
function Pill({ rect, indented }: { rect: Highlight; indented: boolean }) {
  const reduced = useReducedMotion();
  const [{ width, height }] = useState(() => ({ width: rect.width, height: rect.height }));
  const x = indented ? rect.left : 0;
  const sx = indented ? rect.width / width : 1;
  return (
    <motion.span
      className="k-fluid-pill"
      aria-hidden="true"
      initial={false}
      style={{ top: 0, width: indented ? width : undefined, height, transformOrigin: "0 0" }}
      animate={{ transform: `translate(${x}px, ${rect.top}px) scale(${sx}, ${rect.height / height})` }}
      transition={reduced ? { duration: 0 } : spring.moderate}
    />
  );
}

/**
 * Fluid hover (fluid-functionalism): one highlight glides to the row nearest the pointer inside the
 * list, and a click in the gaps lands on the highlighted row. Rows join with `<FluidRow index>`; the
 * index is the row's visible order, so a tree passes its pre-order position.
 */
export function FluidList({
  children,
  className = "",
  gapClick = true,
  indented = false,
  layoutKey,
}: {
  children: ReactNode;
  className?: string;
  gapClick?: boolean;
  /** 行按层级缩进（左栏的文件夹树，#608）：高亮块跟着行的左边与宽度，不铺满整个列表。 */
  indented?: boolean;
  /**
   * 行以外的内容（参考组展开的成员）挪动了行、列表总高却没变时，尺寸观察收不到通知：换一个值让高亮重新量所在行。
   */
  layoutKey?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { highlight, handlers } = useFluidHover(ref, gapClick, layoutKey);
  return (
    <div ref={ref} className={`k-fluid ${className}`} {...handlers}>
      {highlight && <Pill rect={highlight} indented={indented} />}
      {children}
    </div>
  );
}

export function FluidRow({
  index,
  children,
  className = "",
}: {
  index: number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-fluid-index={index} className={`k-fluid-row ${className}`}>
      {children}
    </div>
  );
}
