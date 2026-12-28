import type { MutableRefObject } from "react";
import type { WallCardAdapter, WallItem } from "./core";
import { veiledSheets } from "./imageSets";
import { wallCardNode, type CardHandlers } from "./WallCard";
import type { imageDragMode, BrowserCard } from "./wallShared";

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

function sameBrowserCard(a: BrowserCard, b: BrowserCard): boolean {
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

function cardRenderKey({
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

export function createWallCardAdapter({
  uiScale,
  safeMode,
  revealed,
  arriving,
  tier,
  language,
  thumbnailPx,
  dragMode,
  cardHandlers,
  lastOpened,
}: {
  uiScale: number;
  safeMode: boolean;
  revealed: ReadonlySet<string>;
  arriving: ReadonlySet<string>;
  tier: number;
  language: string;
  thumbnailPx: number;
  dragMode: ReturnType<typeof imageDragMode>;
  cardHandlers: MutableRefObject<CardHandlers>;
  lastOpened: MutableRefObject<string | null>;
}): WallCardAdapter<WallCardItem> {
  return {
    sameItem: (a, b) => sameBrowserCard(a.card, b.card),
    renderKey: ({ card }) =>
      cardRenderKey({
        uiScale,
        veiled: card.adult && (safeMode || !revealed.has(card.id)),
        leaving: card.adult && safeMode,
        landing: arriving.has(card.id),
        tier,
        language,
        veiledPages: veiledSheets(card, safeMode, revealed),
        dragMode,
      }),
    renderCard: ({ item, box, selected, trayIndex, itemProps, toggleSelect }) => {
      const card = item.card;
      const veiled = card.adult && (safeMode || !revealed.has(card.id));
      return wallCardNode({
        card,
        thumbnailPx,
        b: box,
        landing: arriving.has(card.id),
        veiled,
        leaving: card.adult && safeMode,
        selected,
        dragMode,
        cardHandlers,
        lastOpened,
        trayPage: trayIndex,
        uiScale,
        veiledPages: veiledSheets(card, safeMode, revealed),
        itemProps,
        toggleSelect,
      });
    },
  };
}
