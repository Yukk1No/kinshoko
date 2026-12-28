import { useLayoutEffect, useMemo, type ReactNode } from "react";
import { fluidHover } from "./vendor/fluid/use-fluid-hover";

type Content = { children: ReactNode; className?: string };
type List = Content & { gapClick?: boolean; indented?: boolean };

export function FluidList({ children, className = "", gapClick = true, indented = false }: List) {
  const hover = useMemo(() => fluidHover(indented, gapClick), [indented, gapClick]);
  useLayoutEffect(hover.validate);
  return (
    <div className={`k-fluid ${className}`} {...hover.handlers}>
      {children}
    </div>
  );
}

export function FluidRow({ index, children, className = "" }: Content & { index: number }) {
  return (
    <div data-fluid-index={index} className={`k-fluid-row ${className}`}>
      {children}
    </div>
  );
}
