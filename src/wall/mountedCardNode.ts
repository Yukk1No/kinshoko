import { useRef, type MutableRefObject, type ReactNode } from "react";
import { resolveCachedCardNode, type RenderedItemCache } from "./core/itemNodeCache";
import type { Box, Layout, WallItem } from "./core";
import type { OpenTraySpan } from "./imageSets";
import { veiledSheets } from "./imageSets";
import { wallCardNode, type CardHandlers } from "./WallCard";
import { imageDragMode, type BrowserCard, type WallProps } from "./wallShared";

export type RenderedCards = RenderedItemCache<WallCardItem>;
export type WallCardItem = WallItem & { card: BrowserCard };

function sameSources(a: BrowserCard["sources"], b: BrowserCard["sources"]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((s, idx) => {
    const o = b[idx];
    return (
      s.libraryId === o.libraryId &&
      s.libraryName === o.libraryName &&
      s.imageId === o.imageId &&
      s.matches === o.matches &&
      s.deleted === o.deleted &&
      (s.unavailable === o.unavailable ||
        (s.unavailable != null &&
          o.unavailable != null &&
          s.unavailable.code === o.unavailable.code &&
          JSON.stringify(s.unavailable) === JSON.stringify(o.unavailable)))
    );
  });
}

export function sameBrowserCard(a: BrowserCard, b: BrowserCard): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.adult !== b.adult ||
    a.libraryId !== b.libraryId ||
    a.imageId !== b.imageId ||
    a.placeholder !== b.placeholder ||
    !sameSources(a.sources, b.sources)
  ) {
    return false;
  }
  if (a.set === b.set) return true;
  if (!a.set || !b.set || a.set.key !== b.set.key || a.set.pages.length !== b.set.pages.length) return false;
  return a.set.pages.every((page, idx) => sameBrowserCard(page, b.set!.pages[idx]));
}

export function cardRenderKey({
  uiScale,
  veiled,
  leaving,
  landing,
  tier,
  language,
  veiledPages,
  dragMode,
}: {
  uiScale: number;
  veiled: boolean;
  leaving: boolean;
  landing: boolean;
  tier: number;
  language: string;
  veiledPages: string;
  dragMode: ReturnType<typeof imageDragMode>;
}): string {
  return `${uiScale}|${veiled}|${leaving}|${landing}|${tier}|${language}|${veiledPages}|${dragMode}`;
}

const noopHandlersRef = {
  current: {
    click: () => {},
    itemKeyDown: () => {},
    dragStart: () => {},
    toggle: () => {},
  },
};

type Args = {
  i: number;
  shown: BrowserCard[];
  layout: Layout;
  safeMode: boolean;
  revealed: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  arriving: ReadonlySet<string>;
  tray: OpenTraySpan | null;
  renderedCards: { current: RenderedCards };
  nextRendered: RenderedCards;
  tier: number;
  language: string;
  thumbnailPx: number;
  workspaceScope: WallProps["workspaceScope"];
  cardHandlers: MutableRefObject<CardHandlers>;
  lastOpened: MutableRefObject<string | null>;
  uiScale: number;
};

/** 挂载范围内一张卡片的元素：通过共用节点缓存沿用未变化的节点（#109）。 */
export function mountedCardNode({
  i,
  shown,
  layout,
  safeMode,
  revealed,
  selected,
  arriving,
  tray,
  renderedCards,
  nextRendered,
  tier,
  language,
  thumbnailPx,
  workspaceScope,
  cardHandlers,
  lastOpened,
  uiScale,
}: Args): ReactNode {
  const card = shown[i];
  const b: Box = layout.boxes[i];
  const trayPage = tray && i >= tray.at && i < tray.at + tray.count ? i - tray.at + 1 : 0;
  const dragMode = imageDragMode(workspaceScope);
  const item: WallCardItem = { id: card.id, width: card.width, height: card.height, card };
  return resolveCachedCardNode({
    item,
    index: i,
    box: b,
    selected: selected.has(card.id),
    trayIndex: trayPage,
    prevCache: renderedCards.current,
    nextCache: nextRendered,
    handlersRef: noopHandlersRef,
    interactive: false,
    adapter: {
      sameItem: (a, prev) => sameBrowserCard(a.card, prev.card),
      renderKey: ({ card: c }) =>
        cardRenderKey({
          uiScale,
          veiled: c.adult && (safeMode || !revealed.has(c.id)),
          leaving: c.adult && safeMode,
          landing: arriving.has(c.id),
          tier,
          language,
          veiledPages: veiledSheets(c, safeMode, revealed),
          dragMode,
        }),
      renderCard: ({ item: wrapped, box }) => {
        const c = wrapped.card;
        const veiled = c.adult && (safeMode || !revealed.has(c.id));
        const veiledPages = veiledSheets(c, safeMode, revealed);
        const leaving = c.adult && safeMode;
        const landing = arriving.has(c.id);
        return wallCardNode({
          card: c,
          thumbnailPx,
          b: box,
          landing,
          veiled,
          leaving,
          selected,
          dragMode,
          cardHandlers,
          lastOpened,
          trayPage,
          uiScale,
          veiledPages,
        });
      },
    },
  });
}

export function useDummyCacheRef() {
  return useRef<RenderedCards>(new Map());
}
