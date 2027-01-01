// 菜单放在哪里。纯函数，不碰 DOM：落地时照搬成 Rust（crates/kinshoko-core/src/desktop/menu.rs 的 menu_surface 旁边）。
// 所有矩形用同一种单位；落地时是物理像素，gap 与 margin 先乘图标所在显示器的缩放。

export type Rect = { x: number; y: number; w: number; h: number };
export type Side = "bottom" | "top" | "left" | "right";
export type Place = {
  x: number;
  y: number;
  /** 菜单在图标的哪一侧。 */
  side: Side;
  /** 哪一头离图标近：常用的两个大键放在这一头，“退出”在另一头。 */
  near: "top" | "bottom";
  /** 书签尾巴对准图标的位置：菜单在上下方时是横坐标，在左右时是纵坐标，相对菜单左上角。 */
  tail: number;
};

export const GAP = 10;
export const MARGIN = 12;
/** 尾巴离圆角至少这么远。 */
const TAIL_INSET = 24;

const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));
const OPPOSITE: Record<Side, Side> = { bottom: "top", top: "bottom", left: "right", right: "left" };

/** 任务栏在屏幕哪一边：工作区比屏幕少掉的那一边。自动隐藏时工作区与屏幕一样大，改看图标离哪边最近。 */
export function taskbarSide(screen: Rect, work: Rect, icon: Rect): Side {
  const cut: Record<Side, number> = {
    bottom: screen.y + screen.h - (work.y + work.h),
    top: work.y - screen.y,
    left: work.x - screen.x,
    right: screen.x + screen.w - (work.x + work.w),
  };
  const sides: Side[] = ["bottom", "top", "left", "right"];
  const widest = sides.reduce((a, b) => (cut[b] > cut[a] ? b : a));
  if (cut[widest] > 0) return widest;
  const far: Record<Side, number> = {
    bottom: screen.y + screen.h - (icon.y + icon.h),
    top: icon.y - screen.y,
    left: icon.x - screen.x,
    right: screen.x + screen.w - (icon.x + icon.w),
  };
  return sides.reduce((a, b) => (far[b] < far[a] ? b : a));
}

/** 菜单对着图标居中，离任务栏 gap；放不下先翻到另一侧，再沿边平移，整个留在屏幕里。 */
export function placeMenu(
  icon: Rect,
  screen: Rect,
  work: Rect,
  size: { w: number; h: number },
  scale = 1,
): Place {
  const gap = GAP * scale;
  const margin = MARGIN * scale;
  const bar = taskbarSide(screen, work, icon);
  const cx = icon.x + icon.w / 2;
  const cy = icon.y + icon.h / 2;
  // 图标在任务栏里时让开整条任务栏；在“^”的溢出面板里时只让开图标。
  const edge: Record<Side, number> = {
    bottom: Math.min(icon.y, work.y + work.h) - gap - size.h,
    top: Math.max(icon.y + icon.h, work.y) + gap,
    left: Math.max(icon.x + icon.w, work.x) + gap,
    right: Math.min(icon.x, work.x + work.w) - gap - size.w,
  };
  const fits = (side: Side) =>
    side === "bottom"
      ? edge.bottom >= screen.y + margin
      : side === "top"
        ? edge.top + size.h <= screen.y + screen.h - margin
        : side === "left"
          ? edge.left + size.w <= screen.x + screen.w - margin
          : edge.right >= screen.x + margin;
  const from = fits(bar) || !fits(OPPOSITE[bar]) ? bar : OPPOSITE[bar];
  const upright = from === "bottom" || from === "top";
  const x = clamp(upright ? cx - size.w / 2 : edge[from], screen.x + margin, screen.x + screen.w - margin - size.w);
  const y = clamp(upright ? edge[from] : cy - size.h / 2, screen.y + margin, screen.y + screen.h - margin - size.h);
  const inset = TAIL_INSET * scale;
  return {
    x,
    y,
    side: from === "bottom" ? "top" : from === "top" ? "bottom" : from === "left" ? "right" : "left",
    near: upright ? (from === "bottom" ? "bottom" : "top") : cy >= y + size.h / 2 ? "bottom" : "top",
    tail: upright ? clamp(cx - x, inset, size.w - inset) : clamp(cy - y, inset, size.h - inset),
  };
}
