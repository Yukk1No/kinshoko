import { useLayoutEffect, useState, type RefObject } from "react";

/** 托盘离主区上边至少留多少，以及托盘与下面那条之间的间距。 */
const TOP_MARGIN = 12;
const GAP = 8;
/** 再矮也给托盘留一行高（40）：托盘在自己里面滚动，不会量成 0 高而看不见。 */
const MIN_ROOM = 40;

/**
 * 量罗盘 Dock 所在的主区：宽度决定紧凑与否；托盘或搜索条开着时再量上方还剩多高（`room`），托盘的最大高度、
 * 最近搜索露出几条按它定，矮窗口里不顶出主区。没量（都关着或还没排版）时 `room` 为空，样式表用默认值。
 */
export function useHostBox(root: RefObject<HTMLElement | null>, host: HTMLElement | null | undefined, tray: boolean) {
  const [box, setBox] = useState<{ width: number; room: number | null }>({ width: 0, room: null });
  useLayoutEffect(() => {
    const el = host ?? root.current?.parentElement ?? null;
    if (!el) return;
    // 托盘压在 Dock 那一排上面；最近搜索压在搜索条上面。
    const bar = tray ? root.current?.querySelector(".pw-dock-bar") : null;
    let row: Element | null = null;
    let search: Element | null = null;
    const measure = () => {
      const width = el.clientWidth;
      let room: number | null = null;
      const bounds = tray && el.getBoundingClientRect();
      if (bounds && bounds.height > 0) {
        if (bar && row !== bar.firstElementChild) {
          row = bar.firstElementChild;
          search = row?.querySelector(".pw-dock-search") ?? null;
        }
        const top = (search ?? bar)?.getBoundingClientRect().top ?? bounds.bottom;
        room = Math.max(MIN_ROOM, Math.floor(top - bounds.top - TOP_MARGIN - GAP));
      }
      setBox((old) => (old.width === width && old.room === room ? old : { width, room }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, [root, host, tray]);
  return box;
}
