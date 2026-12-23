import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** Matches `--t-slow` in tokens.css: how long a slide lasts, so a resize during it keeps animating. */
const SLIDE_MS = 260;

/**
 * The one sliding thumb of a segmented control (`Segmented`, `SegmentedControl`; design/ui-system/components.md, 分段控件).
 * It is placed by measuring the chosen `.k-seg-item`, so segments may differ in width. It only slides when the choice
 * changes: the first placement and resizes land at once. `index` -1 hides it (nothing chosen yet).
 */
export function useSegmentThumb(
  group: RefObject<HTMLElement | null>,
  thumb: RefObject<HTMLElement | null>,
  index: number,
  count: number,
) {
  const placed = useRef(-1);
  const slidingUntil = useRef(0);
  const place = useRef((_slide: boolean) => {});
  place.current = (slide) => {
    const mark = thumb.current;
    const item = group.current?.querySelectorAll<HTMLElement>(".k-seg-item")[index];
    if (!mark) return;
    if (!item) {
      mark.hidden = true;
      return;
    }
    mark.style.transition = slide ? "" : "none";
    mark.style.width = `${item.offsetWidth}px`;
    mark.style.height = `${item.offsetHeight}px`;
    mark.style.transform = `translate(${item.offsetLeft}px, ${item.offsetTop}px)`;
    mark.hidden = false;
  };

  useLayoutEffect(() => {
    const slide = placed.current >= 0 && index >= 0 && placed.current !== index;
    if (slide) slidingUntil.current = performance.now() + SLIDE_MS;
    place.current(slide);
    placed.current = index;
  }, [index]);

  // Segments change size with the panel, the font and their own content: follow without sliding,
  // unless a slide is under way, which then heads for the new place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different set of segments (count) is observed anew; group is a ref
  useEffect(() => {
    const root = group.current;
    if (!root) return;
    const observer = new ResizeObserver(() => place.current(performance.now() < slidingUntil.current));
    observer.observe(root);
    for (const item of root.querySelectorAll(".k-seg-item")) observer.observe(item);
    return () => observer.disconnect();
  }, [count]);
}
