import type { SelectionMutation } from "../bindings/SelectionMutation";
import type { BrowserCard } from "./wallShared";

/** A shown index addresses either a whole closed stack or one page in the open tray. */
export function wallSpan(cards: BrowserCard[], shown: BrowserCard[], openSet: string | null, a: number, b: number) {
  const first = Math.min(a, b),
    last = Math.max(a, b);
  const tray = openSet === null ? -1 : cards.findIndex((c) => c.set?.key === openSet);
  const pages = tray < 0 ? 0 : cards[tray].set!.pages.length;
  const row = (i: number) => (tray < 0 || i < tray ? i : i < tray + pages ? tray : i - pages + 1);
  let size = 0;
  for (let i = first; i <= last && size <= 1500; ++i) size += shown[i]?.set?.pages.length ?? 1;
  return {
    anchor: row(first),
    target: row(last),
    partial: tray >= 0 && ((first > tray && first < tray + pages) || (last >= tray && last < tray + pages - 1)),
    size,
    *leaves() {
      for (let i = first; i <= last; ++i) {
        const card = shown[i];
        if (card.set) yield* card.set.pages;
        else yield card;
      }
    },
  };
}

export function* sourceEdits(cards: Iterable<BrowserCard>, include: boolean): Generator<SelectionMutation> {
  let batch: BrowserCard[] = [];
  const mutation = (): SelectionMutation => ({
    kind: "sources",
    excluded: include ? [] : batch.map((c) => c.id),
    included: include ? batch.map((c) => ({ contentId: c.id, libraryId: c.libraryId, imageId: c.imageId })) : [],
  });
  for (const card of cards) {
    batch.push(card);
    if (batch.length === 500) {
      yield mutation();
      batch = [];
    }
  }
  if (batch.length) yield mutation();
}

/** Slice the displayed wall without flattening any closed stack or copying an entire open tray. */
export function memberWindow(cards: BrowserCard[], openSet: string | null, start: number) {
  const tray = openSet === null ? -1 : cards.findIndex((card) => card.set?.key === openSet);
  const pages = tray < 0 ? undefined : cards[tray].set!.pages;
  const extra = (pages?.length ?? 1) - 1;
  const ids: string[] = [];
  for (let i = start; i < Math.min(start + 1500, cards.length + extra); i++) {
    const card = pages && i >= tray ? (i <= tray + extra ? pages[i - tray] : cards[i - extra]) : cards[i];
    ids.push(card.id);
  }
  return ids;
}
