// 图片墙这次浏览读到的结果：卡片、游标、张数、错误与打开着的那一摞，只有这一份。
// 工作区持有它并交给图片墙；侧栏、查看器与详情面板读同一份，不再由图片墙另外上报。
import { useMemo, useRef, useState } from "react";
import type { PaletteCoverage } from "../bindings/PaletteCoverage";
import { expandTray, pagesOf } from "./imageSets";
import type { BrowserCard } from "./wallShared";

export type WallPage = {
  /** 墙上的格子，一摞图集算一格。 */
  readonly cards: BrowserCard[];
  readonly cursor: string | null;
  /** 格子总数；还没读到结果时为 null。 */
  readonly total: number | null;
  /** 叠着、不占格子的张数（#418）。 */
  readonly stacked: number;
  /** 按颜色找时，这个位置的色卡算完了多少、用的是哪一批；没有颜色条件时为 null。 */
  readonly palettes: PaletteCoverage | null;
  readonly error: string | null;
  /** 打开着托盘的那一摞（同一时刻只开一个）。 */
  readonly openSet: string | null;
};

export type WallStore = {
  /** 此刻的结果，包括刚写入、还没渲染的。 */
  now: () => WallPage;
  update: (change: (page: WallPage) => Partial<WallPage>) => void;
};

export type WallResults = WallPage & {
  /** 墙上实际排的格子：打开的那一摞换成它的各页。 */
  shown: BrowserCard[];
  tray: ReturnType<typeof expandTray>["tray"];
  trayIds: ReadonlySet<string>;
  /** 画师看到的总张数，叠放时按各页计。 */
  count: number | null;
  store: WallStore;
};

const EMPTY: WallPage = {
  cards: [],
  cursor: null,
  total: null,
  stacked: 0,
  palettes: null,
  error: null,
  openSet: null,
};
const FIELDS = Object.keys(EMPTY) as (keyof WallPage)[];

const stackedIn = (cards: readonly BrowserCard[]) => pagesOf(cards).length - cards.length;

/** 换掉墙上的卡片而不重新浏览（先移走、放回）：张数跟着这次的增减走。 */
export const replaceCards = (page: WallPage, cards: BrowserCard[]): Partial<WallPage> => ({
  cards,
  total: page.total === null ? null : page.total + cards.length - page.cards.length,
  stacked: page.stacked + stackedIn(cards) - stackedIn(page.cards),
});

/**
 * `view` 是图片墙的视图键：换了视图就从空结果开始，上一个视图留下的写入（例如迟到的删除失败）不再生效。
 */
export function useWallResults(view: string): WallResults {
  const live = useRef<{ view: string; store: WallStore; page: WallPage } | null>(null);
  const [rendered, setRendered] = useState<{ store: WallStore; page: WallPage } | null>(null);
  if (live.current?.view !== view) {
    const store: WallStore = {
      now: () => (live.current?.store === store ? live.current.page : EMPTY),
      update: (change) => {
        const current = live.current;
        if (current?.store !== store) return;
        const next = { ...current.page, ...change(current.page) };
        // 挂载清空与后端返回零张共享同一份布局输入；未知张数变成 0、报错或清错仍要发布。
        if (!next.cards.length) next.cards = EMPTY.cards;
        // 那一摞离开结果时（删除、换了查找）托盘随之关上，它再回来也不会自己打开。
        if (next.openSet !== null && !next.cards.some((card) => card.set?.key === next.openSet)) next.openSet = null;
        if (FIELDS.every((key) => next[key] === current.page[key])) return;
        current.page = next;
        setRendered({ store, page: next });
      },
    };
    live.current = { view, store, page: EMPTY };
  }
  const { store } = live.current;
  const page = rendered?.store === store ? rendered.page : EMPTY;
  const { cards, openSet } = page;
  const { shown, tray } = useMemo(() => expandTray(cards, openSet), [cards, openSet]);
  const trayIds = useMemo(
    () => new Set(tray ? shown.slice(tray.at, tray.at + tray.count).map((card) => card.id) : []),
    [shown, tray],
  );
  return useMemo(
    () => ({ ...page, shown, tray, trayIds, count: page.total === null ? null : page.total + page.stacked, store }),
    [page, shown, tray, trayIds, store],
  );
}
