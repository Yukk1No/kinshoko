// 图片墙的分页浏览：从头重新浏览（reload）与读下一页（loadMore）。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject, RefObject } from "react";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { PaletteCoverage } from "../bindings/PaletteCoverage";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { workspaceBrowse, isCursorExpired, isLensChanged } from "../ipc";
import { safeTiming } from "../shell/safeTiming";
import { appendPage } from "./core/wallPages";
import type { MasonryWallHandle } from "./core";
import { OVERSCAN, PAGE, type BrowserCard, type BrowsePager } from "./wallShared";
import type { WallStore } from "./wallResults";
import { releaseStartup, startupWallPage } from "../startupGate";
import { markStartup } from "../startupTiming";
import { errorText } from "../ipc/commandError";
import { discardStoredAnchor } from "./core/useWallViewport";
import { withoutPages, pagesOf } from "./imageSets";

/** 查询里和颜色有关的两项。没有颜色时两项都不写，和原来的查询一字不差。 */
export type ColorQuery = Pick<WorkspaceQuery, "colors" | "paletteVersion">;

export const colorQueryOf = (colors: WorkspaceQuery["colors"], version: number | null): ColorQuery =>
  colors === undefined ? {} : { colors, ...(version === null ? {} : { paletteVersion: version }) };

export type WallReadFailure = { action: "reload" | "loadMore"; reason: string; count: number };

const KNOWN_MARGIN = 100;
// workspace/browse/page.rs 的单页上限。恢复锚点与深滚追页用大页。
const CATCH_UP_PAGE = 1000;
const MAX_RELOAD = PAGE * 4;

export function useWallPages({
  coreRef,
  columnWidth,
  store,
  cursor,
  pager,
  view,
  preservedIds,
  syncSelection,
  releasePage,
  reloadKey,
  loadMoreRef,
  workspaceScope,
  safeMode,
  pendingRemoval,
  stackSets,
}: {
  coreRef: RefObject<MasonryWallHandle | null>;
  columnWidth: number;
  store: WallStore;
  cursor: string | null;
  pager: BrowsePager;
  view: MutableRefObject<{
    conditions: ConditionTree;
    /** 颜色条件与用到哪一批色卡；没有颜色时是空的。 */
    colorQuery: ColorQuery;
    workspaceScope: WorkspaceScope;
    safeMode: boolean;
    cleanupKey: string | null;
  }>;
  preservedIds: MutableRefObject<ReadonlySet<string>>;
  syncSelection: (cards: BrowserCard[], append: boolean, all: BrowserCard[], more: string | null) => void;
  releasePage: MutableRefObject<boolean>;
  reloadKey: number;
  loadMoreRef: MutableRefObject<() => void>;
  workspaceScope: WorkspaceScope;
  safeMode: boolean;
  pendingRemoval: MutableRefObject<Set<string>>;
  stackSets: boolean;
}) {
  /** 正在读的那次浏览的令牌；浏览作废后令牌过期，不必另外清。 */
  const inflight = useRef<number | null>(null);
  /**
   * 上一次读取失败：原因、是哪一步（翻页失败时重试只重拉那一页，墙上已有的图不动）与第几次失败。
   * 读成功或浏览作废（换范围、安全模式、重新浏览）就清掉，过期的重试不留在界面上。
   */
  const [failure, setFailure] = useState<WallReadFailure | null>(null);
  const failures = useRef(0);
  const fail = useCallback(
    (action: WallReadFailure["action"], error: unknown) => {
      const reason = errorText(error);
      setFailure({ action, reason, count: ++failures.current });
      store.update(() => ({ error: reason }));
    },
    [store],
  );
  /** 画师点了重试、还没有结果。游标过期改为整面重读、或途中又从头读了一次时，等最后那次读取有结果才算。 */
  const [retrying, setRetrying] = useState(false);
  const workspaceKey = JSON.stringify(workspaceScope);
  const accepted = useRef<{ gen: number; cards: BrowserCard[]; revision: WorkspaceStatus["revision"] } | null>(null);
  const currentColumnWidth = useRef(columnWidth);
  const prefetchCursor = useRef<string | null>(null);
  currentColumnWidth.current = columnWidth;
  const clearedFor = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies(reloadKey): 重新浏览时作废在途请求（卡片保留）
  // biome-ignore lint/correctness/useExhaustiveDependencies(safeMode): 安全模式切换时作废在途请求（卡片保留）
  useLayoutEffect(() => {
    pager.invalidate();
    accepted.current = null;
    setFailure(null);
    if (clearedFor.current === workspaceKey) return;
    clearedFor.current = workspaceKey;
    coreRef.current?.beginRestore();
    store.update(() => ({ cards: [], total: null, cursor: null, stacked: 0, error: null }));
  }, [reloadKey, safeMode, workspaceKey, pager, coreRef, store]);

  const reloadTarget = useCallback(() => {
    const shown = store.now().cards;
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
  }, [store, coreRef, preservedIds]);

  const reload = useCallback(
    async (want: number) => {
      const gen = pager.begin();
      inflight.current = gen;
      const { conditions, colorQuery, workspaceScope, safeMode, cleanupKey } = view.current;
      const current = () => pager.current(gen);
      if (!safeMode) safeTiming.mark("rebrowse-start");
      const shown = store.now().cards;
      const held = new Map<string, string>();
      for (const card of shown) if (card.placeholder) held.set(card.id, card.placeholder);
      const knownFrom = (start: number, limit: number) =>
        shown
          .slice(start, start + limit + KNOWN_MARGIN)
          .filter((card) => card.placeholder)
          .map((card) => card.id);
      try {
        for (let attempt = 0; ; attempt++) {
          const next: BrowserCard[] = [];
          let after: string | null = null;
          let count = 0;
          let stacked = 0;
          let palettes: PaletteCoverage | null = null;
          let acceptedStatus: WorkspaceStatus | null = null;
          const anchor = coreRef.current?.restoring() ? coreRef.current.getAnchor() : null;
          let holder: string | undefined;
          let complete = true;
          try {
            do {
              // 临时定位或受遮挡的首次浏览先按普通页找，避免为近处目标多读。
              // 已有卡片的刷新、可清理的存储锚点或超出常规重读范围后，按上限追读。
              const catchUp = shown.length > 0 || cleanupKey !== null || next.length >= MAX_RELOAD;
              const limit = after ? (catchUp ? CATCH_UP_PAGE : PAGE) : Math.min(want, PAGE);
              const page = await workspaceBrowse(
                {
                  scope: workspaceScope,
                  conditions,
                  cursor: after,
                  limit,
                  knownPlaceholders: knownFrom(next.length, limit),
                  stackSets,
                  ...colorQuery,
                },
                safeMode,
              );
              if (!current()) return;
              markStartup("wallFirstPage");
              startupWallPage(page.cards.length);
              if (acceptedStatus && (acceptedStatus.revision !== page.status.revision || count !== page.total))
                complete = false;
              if (page.status.libraries.some((entry) => entry.unavailable)) complete = false;
              acceptedStatus = page.status;
              for (const card of page.cards) {
                if (anchor && !holder && (card.id === anchor.id || card.set?.pages.some((p) => p.id === anchor.id)))
                  holder = card.id;
                const kept = card.placeholder ? undefined : held.get(card.id);
                next.push(kept ? { ...card, placeholder: kept } : card);
              }
              after = page.nextCursor;
              count = page.total;
              stacked = (page.images ?? page.total) - page.total;
              palettes = page.palettes ?? null;
              if (next.length >= want && (!anchor || holder || coreRef.current?.getAnchor() !== anchor)) break;
            } while (after);
          } catch (e) {
            // 有意立即重试、不等待（#839 D-M3）：游标过期是从头重读，不是等后端的事办完，不套镜像的 150ms 间隔。
            if (current() && isCursorExpired(e) && attempt < 3) continue;
            throw e;
          }
          const pending = pendingRemoval.current;
          const fetched = pending.size ? next.slice() : next;
          if (pending.size) {
            const kept = withoutPages(next, pending);
            stacked -= pagesOf(next).length - pagesOf(kept).length - (next.length - kept.length);
            count -= next.length - kept.length;
            next.splice(0, next.length, ...kept);
          }
          const prev = store.now().cards;
          const unchanged =
            prev.length === next.length &&
            prev.every((c, i) => c.id === next[i].id && c.width === next[i].width && c.height === next[i].height);
          if (!unchanged) coreRef.current?.prepareReflow();
          if (!acceptedStatus) return;
          // 选择修剪看后端实际还在的卡片（含刚先移走、后端尚未结算的）：期间别的图库推修订或部分失败放回时，不提前剪掉仍在途的选中项。
          if (!pager.deliver({ token: gen, status: acceptedStatus, cards: fetched })) return;
          const core = coreRef.current;
          if (anchor && core?.restoring() && core.getAnchor() === anchor) {
            if (holder && holder !== anchor.id) core.setAnchor({ id: holder, delta: 0 });
            if (
              !holder &&
              !after &&
              complete &&
              !pending.size &&
              next.length === count &&
              cleanupKey &&
              view.current.cleanupKey === cleanupKey
            ) {
              discardStoredAnchor(cleanupKey, anchor);
              core.setAnchor(null);
            }
          }
          syncSelection(next, false, next, after);
          if (!safeMode) {
            safeTiming.mark("cards-returned");
            releasePage.current = true;
          }
          accepted.current = { gen, cards: next, revision: acceptedStatus.revision };
          prefetchCursor.current = !shown.length && next.length < PAGE ? after : null;
          setFailure(null);
          store.update(() => ({ cards: next, cursor: after, total: count, stacked, palettes, error: null }));
          return;
        }
      } catch (e) {
        if (current() && !isLensChanged(e)) {
          // 启动时第一页就没读到：没有缩略图可等，加载页让开，露出原因与重试。
          releaseStartup();
          fail("reload", e);
        }
      } finally {
        if (inflight.current === gen) {
          inflight.current = null;
          setRetrying(false);
        }
      }
    },
    [coreRef, stackSets, pager, view, store, syncSelection, pendingRemoval, releasePage, fail],
  );

  const loadMore = useCallback(
    async (scroll = true) => {
      const reading = inflight.current !== null && pager.current(inflight.current);
      const shown = store.now();
      if (reading || !cursor || shown.cursor !== cursor || pendingRemoval.current.size) return;
      const gen = pager.token();
      inflight.current = gen;
      const { conditions, colorQuery, workspaceScope, safeMode } = view.current;
      let expired = false;
      try {
        // 只在墙深处的近底事件合并两页。首屏预取、查看器手动翻页和重试仍只等一页。
        const batch = scroll && shown.cards.length >= MAX_RELOAD;
        const limit = batch ? CATCH_UP_PAGE : PAGE;
        const fetchPage = (cursor: string) =>
          workspaceBrowse(
            { scope: workspaceScope, conditions, cursor, limit, knownPlaceholders: [], stackSets, ...colorQuery },
            safeMode,
          );
        let page = await fetchPage(cursor);
        if (!pager.current(gen)) return;
        let added = page.cards;
        if (batch && page.nextCursor && page.nextCursor !== cursor && added.length === limit) {
          const tail = await fetchPage(page.nextCursor);
          if (!pager.current(gen)) return;
          if (tail.status.revision !== page.status.revision || tail.total !== page.total) {
            await reload(reloadTarget());
            return;
          }
          added = added.concat(tail.cards);
          page = tail;
        }
        const base = accepted.current;
        const current = store.now();
        const continuous =
          base?.gen === gen &&
          base.cards === shown.cards &&
          current.cards === shown.cards &&
          current.cursor === cursor &&
          !pendingRemoval.current.size &&
          base.revision === page.status.revision &&
          page.total === shown.total &&
          page.nextCursor !== cursor;
        const next = continuous ? appendPage(shown.cards, added) : shown.cards.concat(added);
        const stacked = (page.images ?? page.total) - page.total;
        if (!pager.deliver({ token: gen, status: page.status, cards: next })) return;
        accepted.current = { gen, cards: next, revision: page.status.revision };
        syncSelection(added, true, next, page.nextCursor);
        setFailure(null);
        store.update(() => ({
          cards: next,
          cursor: page.nextCursor,
          total: page.total,
          stacked,
          palettes: page.palettes ?? null,
          error: null,
        }));
      } catch (e) {
        if (!pager.current(gen)) return;
        if (isCursorExpired(e)) expired = true;
        else if (!isLensChanged(e)) fail("loadMore", e);
      } finally {
        if (inflight.current === gen) {
          inflight.current = null;
          if (!expired) setRetrying(false);
        }
      }
      if (expired) await reload(reloadTarget());
    },
    [store, syncSelection, reloadTarget, cursor, reload, stackSets, pendingRemoval, pager, view, fail],
  );
  loadMoreRef.current = () => {
    void loadMore(false);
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
  const retry = useCallback(() => {
    // 有图正在移走时翻页会让开（见 loadMore），这时整面重读，重试不会点了没反应。
    const nextPage = failure?.action === "loadMore" && cursor && !pendingRemoval.current.size;
    setRetrying(true);
    void (nextPage ? loadMore(false) : reload(reloadTarget())).finally(() => {
      if (inflight.current === null) setRetrying(false);
    });
  }, [failure, cursor, loadMore, reload, reloadTarget, pendingRemoval]);
  return { loadMore, failure, retry, retrying };
}
