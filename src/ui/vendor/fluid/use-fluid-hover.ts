// Adapted from fluid-functionalism (https://github.com/mickadesign/fluid-functionalism), MIT License,
// Copyright (c) 2026 Micka Touillaud. Specialized for Kinshoko's vertical FluidList.
import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";

const ROW = "[data-fluid-index]";
const CONTROL = "input, textarea, select, button, a, summary, [contenteditable], [role='textbox'], [role='searchbox'], [role='button']";

// In the indent or a gap, search visible rows in DOM order. A hit beats
// nearest center, and equal distances favor the earlier row.
function nearest(root: HTMLElement, y: number) {
  const rows = root.querySelectorAll<HTMLElement>(`${ROW}:not([inert], [inert] *)`);
  let low = 0;
  let high = rows.length;
  let best: HTMLElement | null = null;
  let distance = Infinity;
  while (low < high) {
    const i = (low + high) >>> 1;
    const row = rows[i];
    const { top, bottom } = row.getBoundingClientRect();
    if (y >= top && y <= bottom) return row;
    const d = Math.abs(y - (top + bottom) / 2);
    if (d < distance || (d === distance && top < y)) {
      best = row;
      distance = d;
    }
    if (y < top) high = i;
    else low = i + 1;
  }
  return best;
}

// Layout coordinates ignore in-flight transforms on ancestors.
function measure(root: HTMLElement, row: HTMLElement) {
  const width = row.offsetWidth;
  const height = row.offsetHeight;
  if (!width || !height) return null;
  let top = row.offsetTop;
  let left = row.offsetLeft;
  let el = row.offsetParent as HTMLElement | null;
  while (el && el !== root && root.contains(el)) {
    top += el.offsetTop + el.clientTop;
    left += el.offsetLeft + el.clientLeft;
    el = el.offsetParent as HTMLElement | null;
  }
  return { row, index: row.dataset.fluidIndex, top, left, width, height };
}

export type Highlight = NonNullable<ReturnType<typeof measure>>;

export function useFluidHover(ref: RefObject<HTMLElement | null>, gapClick: boolean, layoutKey?: string) {
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const active = highlight?.row;
  const frame = useRef(0);
  const pointer = useRef<{ target: Element; y: number } | null>(null);
  const schedule = useCallback(() => {
    if (frame.current || !pointer.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const root = ref.current;
      const point = pointer.current;
      if (!root || !point) return;
      const direct = point.target.closest<HTMLElement>(ROW);
      const row = direct && root.contains(direct) && !direct.closest("[inert]") ? direct : nearest(root, point.y);
      const next = row && measure(root, row);
      setHighlight((prev) =>
        prev && next && prev.row === next.row && prev.index === next.index && prev.top === next.top && prev.left === next.left &&
        prev.width === next.width && prev.height === next.height ? prev : next,
      );
    });
  }, [ref]);

  // A folded or removed row must relinquish its highlight before the next click.
  useLayoutEffect(() => {
    if (active && (!ref.current?.contains(active) || active.closest("[inert]"))) {
      pointer.current = null;
      setHighlight(null);
    } else if (active && active.dataset.fluidIndex !== highlight.index && pointer.current) {
      // Keyed rows can swap without resizing. Re-pick at the pointer, not the old DOM node.
      pointer.current.target = ref.current!;
      schedule();
    }
  });
  useLayoutEffect(() => {
    if (!active) return;
    active.setAttribute("data-fluid-hover-active", "");
    const observer = new ResizeObserver(schedule);
    observer.observe(ref.current!);
    observer.observe(active);
    return () => {
      active.removeAttribute("data-fluid-hover-active");
      observer.disconnect();
    };
  }, [active, ref, schedule]);
  useLayoutEffect(() => {
    schedule();
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [layoutKey, schedule]);

  return {
    highlight,
    handlers: {
      "data-fluid-hover-active-index": highlight?.index,
      onMouseMove(e: MouseEvent<HTMLElement>) {
        const target = e.target as Element;
        if (!e.currentTarget.contains(target)) return;
        pointer.current = { target, y: e.clientY };
        if (!active?.contains(target)) schedule();
      },
      onMouseLeave() {
        pointer.current = null;
        cancelAnimationFrame(frame.current);
        frame.current = 0;
        setHighlight(null);
      },
      onClick(e: MouseEvent<HTMLElement>) {
        const target = e.target as Element;
        if (!gapClick || !active || !e.currentTarget.contains(target) || !e.currentTarget.contains(active)) return;
        if (active.dataset.fluidIndex !== highlight.index || active.closest("[inert]")) return;
        if (target.closest(ROW) || target.closest(CONTROL)) return;
        (active.querySelector<HTMLElement>("button, a[href], [role='button']") ?? active).click();
      },
    },
  };
}
