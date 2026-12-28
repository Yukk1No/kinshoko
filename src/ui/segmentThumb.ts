import { useLayoutEffect, useRef, type RefObject } from "react";

/** A selection change slides. First placement and idle resizes snap to the measured segment. */
export function useSegmentThumb(
  group: RefObject<HTMLElement | null>,
  thumb: RefObject<HTMLElement | null>,
  index: number,
  count: number,
) {
  const last = useRef({ index: -1, box: "" });
  // Re-observing on selection gets a post-layout, pre-paint measurement even for equal-width items.
  // biome-ignore lint/correctness/useExhaustiveDependencies: count changes replace the observed items
  useLayoutEffect(() => {
    const root = group.current!;
    const mark = thumb.current!;
    const items = root.getElementsByClassName("k-seg-item");
    if (!items[index]) {
      mark.hidden = true;
      last.current = { index: -1, box: "" };
      return;
    }
    const observer = new ResizeObserver(() => {
      const item = items[index] as HTMLElement | undefined;
      if (!item) return;
      const { offsetWidth: w, offsetHeight: h, offsetLeft: x, offsetTop: y } = item;
      const box = `width:${w}px;height:${h}px;transform:translate(${x}px, ${y}px)`;
      const prev = last.current;
      if (prev.box === box) return;
      const slide =
        prev.index >= 0 && (prev.index !== index || mark.getAnimations().some((a) => "transitionProperty" in a));
      last.current = { index, box };
      mark.style.cssText = slide ? box : `${box};transition:none`;
      if (mark.hidden) mark.hidden = false;
    });
    observer.observe(root);
    for (const item of items) observer.observe(item);
    return () => observer.disconnect();
  }, [group, thumb, index, count]);
}
