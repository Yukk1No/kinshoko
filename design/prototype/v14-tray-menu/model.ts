import type { Rect, Side } from "./place";

/** 一张钉图：位置与宽度按所在显示器的比例写，同一份假数据在各种屏幕上都能摆开。 */
export type Pin = {
  id: string;
  art: string;
  /** 宽 / 高 */
  ratio: number;
  monitor: string;
  x: number;
  y: number;
  w: number;
  /** 在安全模式范围内：开着安全模式时遮蔽。 */
  rated?: boolean;
};

export type Monitor = { id: string; rect: Rect; scale: number };
export type Clip = { art: string; ratio: number };
export type Keys = { capture?: string; clip?: string; tuck?: string };
export type Peek = "open" | "news" | "tuck" | "capture" | "clip" | "quit";
export type Action = Peek | "seal";

/** 菜单要显示的全部状态。落地时由应用壳在右键那一刻算好，一次交给页面。 */
export type TrayState = {
  monitors: Monitor[];
  bar: { monitor: string; side: Side; icon: Rect };
  pins: Pin[];
  /** 已收起的钉图。 */
  tucked: ReadonlySet<string>;
  /** 剪贴板里的图片；没有时 null。安全模式开着时只说有没有，不给图。 */
  clip: Clip | null;
  safe: boolean;
  news: number;
  /** 已点过“退出”，正在做当天的备份。 */
  quitting: boolean;
  keys: Keys;
};

export const pinRect = (pin: Pin, m: Monitor): Rect => {
  const w = pin.w * m.rect.w;
  return { x: m.rect.x + pin.x * m.rect.w, y: m.rect.y + pin.y * m.rect.h, w, h: w / pin.ratio };
};

/** 收起后的位置，规则同 crates/kinshoko-core/src/desktop/edge.rs 的 tuck：去最近的边，只露一条细边。 */
export function tuck(home: Rect, m: Rect, sliver: number): { x: number; y: number } {
  const cx = Math.min(Math.max(home.x, m.x), m.x + m.w - home.w);
  const cy = Math.min(Math.max(home.y, m.y), m.y + m.h - home.h);
  const far = [home.x - m.x, m.x + m.w - home.x - home.w, home.y - m.y, m.y + m.h - home.y - home.h];
  const nearest = far.indexOf(Math.min(...far));
  if (nearest === 0) return { x: m.x - home.w + sliver, y: cy };
  if (nearest === 1) return { x: m.x + m.w - sliver, y: cy };
  if (nearest === 2) return { x: cx, y: m.y - home.h + sliver };
  return { x: cx, y: m.y + m.h - sliver };
}

export const artUrl = (name: string) => new URL(`./art/${name}.webp`, import.meta.url).href;
