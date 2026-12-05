// 图片墙的分页浏览：从头重新浏览（reload）与读下一页（loadMore）。
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { workspaceBrowse, workspaceSelectAll, isCursorExpired, isLensChanged } from "../ipc";
import { safeTiming } from "../shell/safeTiming";
import type { MasonryWallHandle } from "./core";
import { OVERSCAN, PAGE, type BrowserCard, type BrowsePager } from "./wallShared";
import { startupWallPage } from "../startupGate";
import { markStartup } from "../startupTiming";
import { errorText } from "../ipc/commandError";
import { stackHolding, withoutPages, pagesOf } from "./imageSets";

const KNOWN_MARGIN = 100;
const MAX_RELOAD = PAGE * 4;

export function useWallPages({
  coreRef,
  columnWidth,
  setCards,
  cursor,
  setCursor,
  setTotal,
  setError,
  pager,
  inflight,
  view,
  shownCards,
  publishCards,
  preservedIds,
  missingSelection,
  revalidateSelection,
  releasePage,
  reloadKey,
  loadMoreRef,
  workspaceScope,
  safeMode,
  pendingRemoval,
  stackSets,
  setStacked,
}: {
  coreRef: RefObject<MasonryWallHandle | null>;
  columnWidth: number;
  setCards: Dispatch<SetStateAction<BrowserCard[]>>;
  cursor: string | null;
  setCursor: Dispatch<SetStateAction<string | null>>;
  setTotal: Dispatch<SetStateAction<number | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  pager: BrowsePager;
  inflight: MutableRefObject<number | null>;
  view: MutableRefObject<{ conditions: ConditionTree; workspaceScope: WorkspaceScope; safeMode: boolean }>;
  shownCards: MutableRefObject<BrowserCard[]>;
  publishCards: MutableRefObject<(cards: BrowserCard[]) => void>;
  preservedIds: MutableRefObject<ReadonlySet<string>>;
  missingSelection: (cards: BrowserCard[]) => string[];
  revalidateSelection: (cards: BrowserCard[]) => void;
  releasePage: MutableRefObject<boolean>;
  reloadKey: number;
  loadMoreRef: MutableRefObject<() => void>;
  workspaceScope: WorkspaceScope;
  safeMode: boolean;
  pendingRemoval: MutableRefObject<Set<string>>;
  stackSets: boolean;
  setStacked: Dispatch<SetStateAction<number>>;
}) {
  const workspaceKey = JSON.stringify(workspaceScope);
  const currentColumnWidth = useRef(columnWidth);
  const prefetchCursor = useRef<string | null>(null);
  currentColumnWidth.current = columnWidth;
  const clearedFor = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies(reloadKey): 重新浏览时作废在途请求（卡片保留）
  // biome-ignore lint/correctness/useExhaustiveDependencies(safeMode): 安全模式切换时作废在途请求（卡片保留）
  useLayoutEffect(() => {
    pager.invalidate();
    inflight.current = null;
    if (clearedFor.current === workspaceKey) return;
    clearedFor.current = workspaceKey;
    coreRef.current?.beginRestore();
    setCards([]);
    setTotal(null);
    setCursor(null);
  }, [reloadKey, safeMode, workspaceKey, pager, inflight, coreRef, setCards, setTotal, setCursor]);

  const reloadTarget = useCallback(() => {
    const shown = shownCards.current;
    if (!shown.length) {
      const el = coreRef.current?.scroller();
      const width = currentColumnWidth.current;
      const columns = Math.ceil((el?.clientWidth || window.innerWidth) / width);
      const rows = Math.ceil(((el?.clientHeight || window.innerHeight) + OVERSCAN) / width);
      return Math.min(PAGE, Math.max(16, columns * rows));
    }
    const wanted = new Set<string>();
    const anchorId = coreRef.current?.getAnchor()?.id;
    if (anchorId) wanted.add(anchorId);
    const visible = coreRef.current?.visibleItemId();
    if (visible) wanted.add(visible);
    for (const id of preservedIds.current) wanted.add(id);
    let furthest = -1;
    if (wanted.size) {
      for (let i = 0; i < shown.length; i++) {
        const card = shown[i];
        if (wanted.has(card.id) || card.set?.pages.some((page) => wanted.has(page.id))) furthest = i;
      }
    }
    if (furthest >= 0 && shown.length > PAGE) return Math.max(PAGE, Math.min(shown.length, furthest + KNOWN_MARGIN));
    return Math.min(Math.max(shown.length, PAGE), MAX_RELOAD);
  }, [shownCards, coreRef, preservedIds]);

  const reload = useCallback(
    async (want: number) => {
      const gen = pager.begin();
      inflight.current = gen;
      const { conditions, workspaceScope, safeMode } = view.current;
      const current = () => pager.current(gen);
      if (!safeMode) safeTiming.mark("rebrowse-start");
      const shown = shownCards.current;
      const held = new Map<string, string>();
      for (const card of shown) if (card.placeholder) held.set(card.id, card.placeholder);
      const knownFrom = (start: number) =>
        shown
          .slice(start, start + PAGE + KNOWN_MARGIN)
          .filter((card) => card.placeholder)
          .map((card) => card.id);
      try {
        for (let attempt = 0; ; attempt++) {
          const next: BrowserCard[] = [];
          let after: string | null = null;
          let count = 0;
          let stacked = 0;
          let acceptedStatus: WorkspaceStatus | null = null;
          let selectionCards: BrowserCard[] | undefined;
          try {
            do {
              const page = await workspaceBrowse(
                {
                  scope: workspaceScope,
                  conditions,
                  cursor: after,
                  limit: after ? PAGE : Math.min(want, PAGE),
                  knownPlaceholders: knownFrom(next.length),
                  stackSets,
                },
                safeMode,
              );
              if (!current()) return;
              markStartup("wallFirstPage");
              startupWallPage(page.cards.length);
              acceptedStatus = page.status;
              for (const card of page.cards) {
                const kept = card.placeholder ? undefined : held.get(card.id);
                next.push(kept ? { ...card, placeholder: kept } : card);
              }
              after = page.nextCursor;
              count = page.total;
              stacked = (page.images ?? page.total) - page.total;
              const isRestoring = coreRef.current?.restoring() ?? false;
              const target = isRestoring ? coreRef.current?.getAnchor()?.id : undefined;
              const stack = target ? stackHolding(next, target) : null;
              if (stack && stack !== target) coreRef.current?.setAnchor({ id: stack, delta: 0 });
              if (next.length >= want && !(target && !stack && !next.some((c) => c.id === target))) break;
            } while (after);
            while (after) {
              selectionCards = undefined;
              const requestedSelection = preservedIds.current;
              const missing = missingSelection(next);
              if (!missing.length) break;
              const reviewed = await workspaceSelectAll(
                { scope: workspaceScope, conditions, cursor: after, limit: PAGE, knownPlaceholders: [], stackSets },
                safeMode,
                missing,
              );
              if (!current()) return;
              if (requestedSelection !== preservedIds.current) continue;
              selectionCards = next.concat(reviewed);
              break;
            }
          } catch (e) {
            // 有意立即重试、不等待（#839 D-M3）：游标过期是从头重读，不是等后端的事办完，不套镜像的 150ms 间隔。
            if (current() && isCursorExpired(e) && attempt < 3) continue;
            throw e;
          }
          const pending = pendingRemoval.current;
          if (pending.size) {
            if (selectionCards) selectionCards = withoutPages(selectionCards, pending);
            const kept = withoutPages(next, pending);
            stacked -= pagesOf(next).length - pagesOf(kept).length - (next.length - kept.length);
            count -= next.length - kept.length;
            next.splice(0, next.length, ...kept);
          }
          const prev = shownCards.current;
          const unchanged =
            prev.length === next.length &&
            prev.every((c, i) => c.id === next[i].id && c.width === next[i].width && c.height === next[i].height);
          if (!unchanged) coreRef.current?.prepareReflow();
          if (!acceptedStatus) return;
          if (
            !pager.deliver({ token: gen, status: acceptedStatus, cards: next, selectionCards, total: count + stacked })
          )
            return;
          publishCards.current(next);
          revalidateSelection(selectionCards ?? next);
          if (!safeMode) {
            safeTiming.mark("cards-returned");
            releasePage.current = true;
          }
          setCards(next);
          prefetchCursor.current = !shown.length && next.length < PAGE ? after : null;
          setCursor(after);
          setTotal(count);
          setStacked(stacked);
          setError(null);
          return;
        }
      } catch (e) {
        if (current() && !isLensChanged(e)) setError(errorText(e));
      } finally {
        if (inflight.current === gen) inflight.current = null;
      }
    },
    [
      coreRef,
      stackSets,
      pager,
      inflight,
      view,
      shownCards,
      publishCards,
      missingSelection,
      preservedIds,
      revalidateSelection,
      pendingRemoval,
      releasePage,
      setCards,
      setCursor,
      setTotal,
      setStacked,
      setError,
    ],
  );

  const loadMore = useCallback(async () => {
    if (inflight.current !== null || !cursor || pendingRemoval.current.size) return;
    const gen = pager.token();
    inflight.current = gen;
    const { conditions, workspaceScope, safeMode } = view.current;
    let expired = false;
    try {
      const page = await workspaceBrowse(
        { scope: workspaceScope, conditions, cursor, limit: PAGE, knownPlaceholders: [], stackSets },
        safeMode,
      );
      if (!pager.current(gen)) return;
      const next = [...shownCards.current, ...page.cards];
      const stacked = (page.images ?? page.total) - page.total;
      if (!pager.deliver({ token: gen, status: page.status, cards: next, total: page.total + stacked })) return;
      publishCards.current(next);
      setCards(next);
      setCursor(page.nextCursor);
      setTotal(page.total);
      setStacked(stacked);
      setError(null);
    } catch (e) {
      if (!pager.current(gen)) return;
      if (isCursorExpired(e)) expired = true;
      else if (!isLensChanged(e)) setError(errorText(e));
    } finally {
      if (inflight.current === gen) inflight.current = null;
    }
    if (expired) void reload(reloadTarget());
  }, [
    shownCards,
    publishCards,
    reloadTarget,
    cursor,
    reload,
    stackSets,
    inflight,
    pendingRemoval,
    pager,
    view,
    setCards,
    setCursor,
    setTotal,
    setStacked,
    setError,
  ]);
  loadMoreRef.current = () => {
    void loadMore();
  };
  // Let the first viewport paint before fetching scroll headroom. A near-end
  // event can win this race; loadMore and the cursor guard share that request.
  useEffect(() => {
    if (!cursor || prefetchCursor.current !== cursor) return;
    const token = pager.token();
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (pager.current(token) && prefetchCursor.current === cursor) {
          prefetchCursor.current = null;
          loadMoreRef.current();
        }
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [cursor, pager, loadMoreRef]);
  // biome-ignore lint/correctness/useExhaustiveDependencies(reloadKey): reloadKey 变了就从头重新浏览
  useLayoutEffect(() => {
    void reload(reloadTarget());
  }, [reload, reloadTarget, reloadKey]);
  return { loadMore };
}
