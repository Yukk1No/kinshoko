// 图片墙上的图集（#418）：叠成一摞的格子，与打开时让出的原位托盘。
import { useMemo, useState } from "react";
import type { Anchor, LayoutInput } from "./core";
import { stackInset } from "./stackPaper";
import { CAP_RATIO, type BrowserCard, type SelectAllCard } from "./wallShared";

/** 托盘的内边距（CSS 像素，界面缩放 100% 时；第 5 版原型）。 */
export const TRAY_PAD = 14;

export type OpenTraySpan = { at: number; count: number };

/**
 * 墙上实际排的格子：`key` 指向的那一摞换成它的各页（按页序，排进托盘），其余照旧。
 * 找不到这一摞时（已离开结果）没有托盘。
 */
export function expandTray(
  cards: BrowserCard[],
  key: string | null,
): { shown: BrowserCard[]; tray: OpenTraySpan | null } {
  const at = key === null ? -1 : cards.findIndex((card) => card.set?.key === key);
  if (at < 0) return { shown: cards, tray: null };
  const pages = cards[at].set!.pages;
  return { shown: [...cards.slice(0, at), ...pages, ...cards.slice(at + 1)], tray: { at, count: pages.length } };
}

/**
 * 这些格子代表的各张图（#418）：整摞（带 `set` 的封面）换成它能显示的各页，按页序；托盘里的页与普通卡片照旧。
 * 删除、整理、移文件夹作用于整摞的全部页；钉图、加入参考组、复制只取封面，不经过这里。
 */
export function pagesOf(cards: readonly BrowserCard[]): BrowserCard[] {
  return cards.flatMap((card) => (card.set ? (card.set.pages as BrowserCard[]) : [card]));
}

export function isSnapshotSelected(card: SelectAllCard, selected: ReadonlySet<string>): boolean {
  return selected.has(card.id) || (card.trayAnchor !== undefined && selected.has(card.trayAnchor));
}

export function revalidateSelectedCards(
  picked: readonly SelectAllCard[],
  fresh: readonly BrowserCard[],
  selected: ReadonlySet<string>,
): SelectAllCard[] {
  const present = new Map(pagesOf(fresh).map((page) => [page.id, page]));
  return picked.flatMap((card) => {
    const cover = isSnapshotSelected(card, selected) && present.get(card.id);
    if (!cover) return [];
    if (!card.set) return [card.trayAnchor === undefined ? cover : { ...cover, trayAnchor: card.trayAnchor }];
    const pages = card.set.pages.flatMap(({ id }) => {
      const page = present.get(id);
      return page ? [{ ...page, sources: page.sources ?? [] }] : [];
    });
    return pages.length > 1 ? [{ ...cover, set: { ...card.set, pages } }] : [cover];
  });
}

export function resolveSelectedCards(
  loaded: readonly BrowserCard[],
  picked: readonly SelectAllCard[],
  selected: ReadonlySet<string>,
): BrowserCard[] {
  const byId = new Map(picked.filter((card) => isSnapshotSelected(card, selected)).map((card) => [card.id, card]));
  const covered = new Set([...byId.values()].flatMap((card) => card.set?.pages.slice(1).map(({ id }) => id) ?? []));
  const cards = loaded.flatMap((card) => {
    if (!selected.has(card.id) || covered.has(card.id)) return [];
    const snapshot = byId.get(card.id);
    byId.delete(card.id);
    return [snapshot ?? card];
  });
  return [...cards, ...byId.values()];
}

export function withoutPages(cards: BrowserCard[], ids: ReadonlySet<string>): BrowserCard[] {
  return cards.flatMap((card) => {
    if (!card.set) return ids.has(card.id) ? [] : [card];
    const pages = card.set.pages.filter((page) => !ids.has(page.id));
    if (pages.length === card.set.pages.length) return [card];
    if (pages.length === 1) return pages;
    return pages.length ? [{ ...pages[0], set: { ...card.set, pages } }] : [];
  });
}

/** 查看器里看的那一张（#418）：从整摞打开时是它的第 1 页，不带 `set`，查看器里的删除因此只作用于这一页。 */
export function viewedPage(card: BrowserCard): BrowserCard {
  return card.set ? (card.set.pages[0] as BrowserCard) : card;
}

/** 一摞的格子四周的内缩（布局单位）：按最外扩的纸角算，见 stackInset。 */
export function cardInset(card: BrowserCard, columnWidth: number, uiScale: number) {
  const set = card.set!;
  return stackInset(
    set.key,
    set.pages.map((page) => ({ w: page.width, h: page.height })),
    columnWidth,
    CAP_RATIO,
    1 / uiScale,
  );
}

/** 收着 `id` 这一页的那一摞（封面 id）；`id` 本身就在墙上或不在这些格子里时为 null。 */
export function stackHolding(cards: readonly BrowserCard[], id: string) {
  if (cards.some((card) => card.id === id)) return null;
  return cards.find((card) => card.set?.pages.some((page) => page.id === id))?.id ?? null;
}

/** 要记下的滚动位置：落在托盘里的页上时记成这一摞，下次进来托盘是关着的，页不在墙上。 */
export function storableAnchor(
  anchor: Anchor | null,
  shown: BrowserCard[],
  tray: OpenTraySpan | null,
  trayIds: ReadonlySet<string>,
) {
  return anchor && tray && trayIds.has(anchor.id) ? { id: shown[tray.at].id, delta: 0 } : anchor;
}

/** 一摞下面要遮住的纸（以空格分隔的页 id）：按各页自己的 adult，封面不是成人内容时纸上的页也可能是。 */
export function veiledSheets(card: BrowserCard, safeMode: boolean, revealed: ReadonlySet<string>) {
  return card.set
    ? card.set.pages
        .filter((p) => p.adult && (safeMode || !revealed.has(p.id)))
        .map((p) => p.id)
        .join(" ")
    : "";
}

/** 排瀑布流用的尺寸：一摞四周留出纸边的内缩。 */
export function layoutItems(shown: BrowserCard[], uiScale: number): LayoutInput {
  return shown.map((card) =>
    card.set
      ? { w: card.width, h: card.height, inset: (columnWidth: number) => cardInset(card, columnWidth, uiScale) }
      : { w: card.width, h: card.height },
  );
}

/**
 * 打开着托盘的那一摞（同一时刻只开一个），与墙上实际排的格子：那一摞换成它的各页，排进托盘。
 * 那一摞离开结果时（删除、换了查找）托盘随之关上。
 */
export function useOpenTray(cards: BrowserCard[], stackSets: boolean) {
  const [openSet, setOpenSet] = useState<string | null>(null);
  const { shown, tray } = useMemo(() => expandTray(cards, stackSets ? openSet : null), [cards, openSet, stackSets]);
  const trayIds = useMemo(
    () => new Set(tray ? shown.slice(tray.at, tray.at + tray.count).map((c) => c.id) : []),
    [shown, tray],
  );
  // 那一摞已不在结果里：在渲染中就关上托盘，不留一帧打开着的状态。
  if (openSet !== null && !tray) setOpenSet(null);
  return { openSet, setOpenSet, shown, tray, trayIds };
}

/**
 * 「叠放图集」开关（#418），默认开。
 * 切换后墙重新挂载、页的格子变了：`onToggle` 让调用方清掉选择，免得详情面板还在编辑看不见的页。
 */
export function useStackSetsSetting(onToggle: () => void) {
  const [on, setOn] = useState(true);
  return {
    on,
    menu: {
      on,
      toggle: () => {
        setOn((value) => !value);
        onToggle();
      },
    },
  };
}
