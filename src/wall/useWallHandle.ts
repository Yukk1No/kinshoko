// 图片墙对外的命令（WallHandle）：预览图片大小、作废在途响应、读下一页、全选，以及先移走卡片（#290）。
import { useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, Ref, RefObject, SetStateAction } from "react";
import { findWallItem, type MasonryWallHandle } from "./core";
import { pagesOf, withoutPages } from "./imageSets";
import { focusedWallItemId, removalSuccessors } from "./wallFocus";
import type { BrowserCard, BrowsePager, WallHandle, WallRemoval } from "./wallShared";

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
  order,
  onRemoving,
  onPutBack,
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
  /** 墙上格子此刻的先后（展开的一摞里的页也在内），即阅读顺序。 */
  order: () => readonly string[];
  onRemoving: MutableRefObject<((removal: WallRemoval) => void) | undefined>;
  onPutBack: MutableRefObject<((ids: readonly string[]) => void) | undefined>;
}) {
  /** 上一批移走的格子各自把焦点交给谁。 */
  const successors = useRef(new Map<string, string | null>());
  /** 移走时正拿着焦点的格子交出的焦点：卡片离开 DOM 后在下一次提交里交给这一格。 */
  const refocus = useRef<string | null>(null);
  // 每次提交后检查一次：只在焦点确实掉了（回到 body）时接上，找不到这一格就作罢，不在以后抢焦点。
  useLayoutEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    findWallItem(coreRef.current?.scroller(), id)?.focus({ preventScroll: true });
  });

  useImperativeHandle(ref, () => {
    /**
     * 记下每个被移走的格子把焦点交给谁；正拿着焦点的格子被移走时，下一次提交后把焦点交过去。
     * 一摞只移走了封面时，焦点交给剩下的这一摞（它换成下一页的 id）。
     */
    const handOffFocus = (original: BrowserCard[], kept: BrowserCard[]) => {
      const stays = new Set(pagesOf(kept).map((card) => card.id));
      const top = new Set(kept.map((card) => card.id));
      const stacks = new Map(kept.flatMap((card) => (card.set ? [[card.set.key, card.id] as const] : [])));
      const next = removalSuccessors(order(), (id) => stays.has(id));
      for (const card of original) {
        if (!card.set || stays.has(card.id)) continue;
        const rest = stacks.get(card.set.key) ?? card.set.pages.find((page) => top.has(page.id))?.id;
        if (rest) next.set(card.id, rest);
      }
      successors.current = next;
      const focused = focusedWallItemId(coreRef.current?.scroller());
      refocus.current = focused === null ? null : (next.get(focused) ?? null);
    };
    return {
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
      scroller() {
        return coreRef.current?.scroller() ?? null;
      },
      scheduleReflow(timing) {
        coreRef.current?.scheduleReflow(timing);
      },
      remove(ids, intent) {
        const removing = new Set(ids);
        const original = shownCards.current;
        const rank = new Map(
          original.flatMap((card, index) => pagesOf([card]).map((page) => [page.id, index] as const)),
        );
        let removed = pagesOf(original).filter((card) => removing.has(card.id));
        if (!removed.length) return () => {};
        for (const card of removed) pendingRemoval.current.add(card.id);
        const batch = removed.map((card) => card.id);
        const kept = withoutPages(original, removing);
        handOffFocus(original, kept);
        onRemoving.current?.({ ids: batch, intent });
        pager.invalidate();
        inflight.current = null;
        coreRef.current?.prepareReflow();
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
          onPutBack.current?.(returning.map((card) => card.id));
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
    };
  }, [
    order,
    onRemoving,
    onPutBack,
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
  ]);

  /** 查看器关上时焦点回到的格子：它已被移走时交给接替它的那一格（#181），没有就照旧。 */
  return {
    succeeding: (id: string) => (order().includes(id) ? id : (successors.current.get(id) ?? id)),
  };
}
