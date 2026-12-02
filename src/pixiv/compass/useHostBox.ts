import { useLayoutEffect, useState, type RefObject } from "react";

/** 托盘离主区上边至少留多少，以及托盘与下面那条之间的间距。 */
const TOP_MARGIN = 12;
const GAP = 8;
/** 再矮也给托盘留一行高（40）：托盘在自己里面滚动，不会量成 0 高而看不见。 */
const MIN_ROOM = 40;

/**
 * 量罗盘 Dock 所在的主区：宽度决定紧凑与否；托盘开着时再量 Dock 上方还剩多高（`room`），托盘的最大高度按它定，
 * 矮窗口里托盘在自己里面滚动，不顶出主区。没量（托盘关着或还没排版）时 `room` 为空，样式表用默认值。
 */
export function useHostBox(root: RefObject<HTMLElement | null>, host: HTMLElement | null | undefined, tray: boolean) {
  const [box, setBox] = useState<{ width: number; room: number | null }>({ width: 0, room: null });
  useLayoutEffect(() => {
    const el = host ?? root.current?.parentElement ?? null;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      let room: number | null = null;
      const host = el.getBoundingClientRect();
      if (tray && root.current && host.height > 0) {
        // 托盘压在胶囊（画师去处总有胶囊）或 Dock 上面。
        const base = root.current.querySelector(".pw-dock-pill") ?? root.current.querySelector(".pw-dock-bar");
        const top = base?.getBoundingClientRect().top ?? host.bottom;
        room = Math.max(MIN_ROOM, Math.floor(top - host.top - TOP_MARGIN - GAP));
      }
      setBox((old) => (old.width === width && old.room === room ? old : { width, room }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [root, host, tray]);
  return box;
}
