// 图片墙对外的命令（WallHandle）：预览图片大小、作废在途响应、读下一页、全选，以及先移走卡片（#290）。
import { useImperativeHandle } from "react";
import type { Dispatch, MutableRefObject, Ref, RefObject, SetStateAction } from "react";
import type { MasonryWallHandle } from "./core";
import { pagesOf, withoutPages } from "./imageSets";
import type { BrowserCard, BrowsePager, WallHandle } from "./wallShared";

/** 这些格子里叠着、不占格子的页数（#418）。 */
const stackedIn = (cards: BrowserCard[]) =>
  cards.reduce((sum, card) => sum + (card.set ? card.set.pages.length - 1 : 0), 0);

export function useWallHandle({
  ref,
  coreRef,
  pager,
  inflight,
  loadMoreRef,
  canActOnSelection,
  shownCards,
  pendingRemoval,
  setCards,
  setTotal,
  setStacked,
}: {
  ref: Ref<WallHandle> | undefined;
  coreRef: RefObject<MasonryWallHandle | null>;
  pager: BrowsePager;
  inflight: MutableRefObject<number | null>;
  loadMoreRef: MutableRefObject<() => void>;
  canActOnSelection: () => boolean;
  shownCards: MutableRefObject<BrowserCard[]>;
  pendingRemoval: MutableRefObject<Set<string>>;
  setCards: Dispatch<SetStateAction<BrowserCard[]>>;
  setTotal: Dispatch<SetStateAction<number | null>>;
  setStacked: Dispatch<SetStateAction<number>>;
}) {
  useImperativeHandle(
    ref,
    () => ({
      previewDensity(value) {
        coreRef.current?.previewDensity(value);
      },
      invalidate() {
        pager.invalidate();
        inflight.current = null;
      },
      loadMore() {
        loadMoreRef.current();
      },
      selectAll() {
        coreRef.current?.selectAll();
      },
      canActOnSelection,
      remove(ids) {
        const removing = new Set(ids);
        const original = shownCards.current;
        const rank = new Map(
          original.flatMap((card, index) => pagesOf([card]).map((page) => [page.id, index] as const)),
        );
        let removed = pagesOf(original).filter((card) => removing.has(card.id));
        if (!removed.length) return () => {};
        for (const card of removed) pendingRemoval.current.add(card.id);
        const batch = removed.map((card) => card.id);
        pager.invalidate();
        inflight.current = null;
        coreRef.current?.prepareReflow();
        const kept = withoutPages(original, removing);
        setCards(kept);
        setTotal((count) => (count === null ? count : count + kept.length - original.length));
        setStacked((count) => count + stackedIn(kept) - stackedIn(original));
        return (failedIds) => {
          for (const id of batch) pendingRemoval.current.delete(id);
          const failing = new Set(failedIds);
          const shown = new Set(pagesOf(shownCards.current).map((card) => card.id));
          const returning = removed.filter((card) => failing.has(card.id) && !shown.has(card.id));
          removed = removed.filter((card) => !returning.includes(card));
          if (!returning.length) return;
          pager.invalidate();
          inflight.current = null;
          coreRef.current?.prepareReflow();
          const now = shownCards.current;
          const restored = new Set(returning.map((card) => card.id));
          const currentCards = new Map(now.map((card) => [card.set?.key ?? card.id, card]));
          const replacements = new Map<string, BrowserCard>();
          const back: BrowserCard[] = [];
          for (const card of original) {
            if (!pagesOf([card]).some((page) => restored.has(page.id))) continue;
            const current =
              currentCards.get(card.set?.key ?? card.id) ??
              card.set?.pages.map((page) => currentCards.get(page.id)).find((item) => item !== undefined);
            if (card.set) {
              const present = current?.set?.pages ?? (current ? [{ ...current, sources: current.sources ?? [] }] : []);
              const order = new Map(card.set.pages.map((page, index) => [page.id, index]));
              const missing = card.set.pages.filter((page) => restored.has(page.id));
              const pages: typeof present = [];
              let i = 0;
              for (const page of present) {
                const at = order.get(page.id);
                if (at !== undefined)
                  while (i < missing.length && order.get(missing[i].id)! < at) pages.push(missing[i++]);
                pages.push(page);
              }
              pages.push(...missing.slice(i));
              const replacement = pages.length === 1 ? pages[0] : { ...pages[0], set: { ...card.set, pages } };
              if (current) replacements.set(current.id, replacement);
              else back.push(replacement);
            } else back.push(card);
          }
          const next: BrowserCard[] = [];
          let i = 0;
          for (const card of now) {
            const at = rank.get(card.id);
            if (at !== undefined) while (i < back.length && rank.get(back[i].id)! < at) next.push(back[i++]);
            next.push(replacements.get(card.id) ?? card);
          }
          next.push(...back.slice(i));
          setCards(next);
          setTotal((count) => (count === null ? count : count + next.length - now.length));
          setStacked((count) => count + stackedIn(next) - stackedIn(now));
        };
      },
    }),
    [
      coreRef,
      pager,
      inflight,
      loadMoreRef,
      canActOnSelection,
      shownCards,
      pendingRemoval,
      setCards,
      setTotal,
      setStacked,
    ],
  );
}
