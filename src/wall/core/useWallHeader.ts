// Wall header slot: chrome above the canvas, outside the item list. Its measured height is where the sections begin,
// so layout boxes, scroll positions, keyboard reveal and section jumps share one coordinate system.

import { useCallback, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { flushSync } from "react-dom";

/** Marks the header subtree: clicks, context menus and keys that start inside it are left to the header. */
export const WALL_CHROME_ATTR = "data-wall-chrome";

/**
 * True when a wall event is not the wall's own: it started in the header, or in a portal (such as a popup opened
 * from a header control) whose events React bubbles through the wall although its nodes are elsewhere.
 */
export function leftToChrome(e: { target: EventTarget; currentTarget: EventTarget }): boolean {
  const { target } = e;
  if (!(target instanceof Node) || !(e.currentTarget as Node).contains(target)) return true;
  return target instanceof Element && target.closest(`[${WALL_CHROME_ATTR}]`) !== null;
}

/**
 * Measures the header node with a ResizeObserver. When the header resizes while the reader has scrolled past it,
 * the scroll position moves by the same amount so the items on screen stay put (unless the wall already restored
 * its own anchor during that render).
 */
export function useWallHeader(
  scrollerRef: MutableRefObject<HTMLDivElement | null>,
  onShift: (el: HTMLElement) => void,
) {
  const [height, setHeight] = useState(0);
  const heightRef = useRef(0);
  const onShiftRef = useRef(onShift);
  onShiftRef.current = onShift;

  const headerRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      const measure = (observed: boolean) => {
        const next = node.offsetHeight;
        const prev = heightRef.current;
        if (next === prev) return;
        heightRef.current = next;
        if (!observed) {
          setHeight(next);
          return;
        }
        const el = scrollerRef.current;
        const before = el?.scrollTop ?? 0;
        flushSync(() => setHeight(next));
        if (el && before > 0 && before >= prev && el.scrollTop === before) {
          el.scrollTop = before + next - prev;
          onShiftRef.current(el);
        }
      };
      measure(false);
      const observer = new ResizeObserver(() => measure(true));
      observer.observe(node);
      return () => {
        observer.disconnect();
        heightRef.current = 0;
        setHeight(0);
      };
    },
    [scrollerRef],
  );

  return { headerRef, headerHeight: height };
}
