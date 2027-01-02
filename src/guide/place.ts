// 教程卡放在哪里：贴着要点的地方，留出画箭头的空；没有要点的地方、或旁边放不下时，回到左下角。
// 永远不盖住要点的东西和刚打开的菜单；同一句话说着的时候，放得住就不动。
// 窗口小（或界面放得很大）时只待在角上：贴着查找框放会盖住正中间的图，点不到也看不见。
import type { Box } from "./Pencil";

type Size = { w: number; h: number };
export type Spot = { x: number; y: number };

const EDGE = 12;
/** 左边的图标栏和顶栏这么宽、这么高：都是要点的按钮，卡片不压上去。 */
const RAIL = 64;
const TOPBAR = 64;
/** 卡片和红圈之间留这么宽，正好画一道短箭头。 */
const GAP = 54;
/** 左下角的老位置：图标栏右边，和右下角的通知、图片大小浮岛错开。 */
const HOME = { left: 76, bottom: 20 };

/** 比这还小的窗口里，卡片不贴过去。 */
const ROOMY = { w: 720, h: 520 };

const overlaps = (a: Box, b: Box, gap = 0) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));

export function placeCard({
  card,
  view,
  ring,
  avoid = [],
  near = true,
  last,
}: {
  card: Size;
  view: Size;
  /** 要点的东西。 */
  ring: Box | null;
  /** 开着的菜单和浮层。 */
  avoid?: readonly Box[];
  /** 圈的是墙上的图时不贴过去：旁边的图也要看得见、点得到。 */
  near?: boolean;
  /** 同一句话上次放的位置。 */
  last?: Spot | null;
}): Spot {
  const inside = ({ x, y }: Spot) =>
    x >= RAIL && y >= TOPBAR && x + card.w <= view.w - EDGE && y + card.h <= view.h - EDGE;
  const clear = (spot: Spot) => {
    const box = { ...spot, ...card };
    return !(ring && overlaps(box, ring, 14)) && !avoid.some((one) => overlaps(box, one, 8));
  };
  const fits = (spot: Spot) => inside(spot) && clear(spot);
  const within = (spot: Spot) => ({
    x: clamp(spot.x, RAIL, view.w - card.w - EDGE),
    y: clamp(spot.y, TOPBAR, view.h - card.h - EDGE),
  });
  const roomy = view.w >= ROOMY.w && view.h >= ROOMY.h;
  if (roomy && last && fits(last)) return last;

  const home = within({ x: HOME.left, y: view.h - card.h - HOME.bottom });
  const beside: Spot[] = [];
  if (ring && near && roomy) {
    const [cx, cy] = [ring.x + ring.w / 2, ring.y + ring.h / 2];
    // 靠着窗口哪一边，就往窗口里面多放一点，箭头斜着过去。
    const x = clamp(cx - card.w * (cx > view.w / 2 ? 0.72 : 0.28), RAIL, view.w - card.w - EDGE);
    const y = clamp(cy - card.h / 2, TOPBAR, view.h - card.h - EDGE);
    beside.push(
      { x, y: ring.y + ring.h + GAP },
      { x, y: ring.y - GAP - card.h },
      { x: ring.x - GAP - card.w, y },
      { x: ring.x + ring.w + GAP, y },
    );
  }
  const corners = [
    home,
    within({ x: view.w, y: view.h - HOME.bottom - card.h }),
    within({ x: HOME.left, y: TOPBAR }),
    within({ x: view.w, y: TOPBAR }),
  ];
  return [...beside, ...corners].find(fits) ?? home;
}
