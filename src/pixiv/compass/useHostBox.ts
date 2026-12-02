import { useLayoutEffect, useState, type RefObject } from "react";

/** 托盘离主区上边至少留多少，以及托盘与下面那条之间的间距。 */
const TOP_MARGIN = 12;
const GAP = 8;

/**
 * 量罗盘 Dock 所在的主区：宽度决定紧凑与否；托盘开着时再量 Dock 上方还剩多高（`room`），托盘的最大高度按它定，
 * 矮窗口里托盘在自己里面滚动，不顶出主区。量不到（还没排版）时为 0，样式表用默认值。
 */
export function useHostBox(root: RefObject<HTMLElement | null>, host: HTMLElement | null | undefined, tray: boolean) {
  const [box, setBox] = useState({ width: 0, room: 0 });
  useLayoutEffect(() => {
    const el = host ?? root.current?.parentElement ?? null;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      let room = 0;
      if (tray && root.current) {
        // 托盘压在胶囊（画师去处总有胶囊）或 Dock 上面。
        const base = root.current.querySelector(".pw-dock-pill") ?? root.current.querySelector(".pw-dock-bar");
        const top = base?.getBoundingClientRect().top ?? 0;
        room = Math.max(0, Math.floor(top - el.getBoundingClientRect().top - TOP_MARGIN - GAP));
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
