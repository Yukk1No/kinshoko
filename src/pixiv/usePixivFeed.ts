import { type RefObject, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Feed } from "../bindings/Feed";
import type { PixivWork } from "../bindings/PixivWork";
import { subscriptionBrowse } from "../ipc/pixivBrowse";
import { subscription } from "../bindings/commands/subscription";
import { isLensChanged } from "../ipc/tagsAndSearch";
import type { MasonryWallHandle } from "../wall/core";
import { BrowseOwner, useFirstPage } from "./firstPage";
import { useFeedbackContext } from "./useFeedback";
import { isLoginExpiredError } from "./useArtistDirectoryControl";
import { dedupe } from "./pixivWallItems";

export type FeedInteraction = {
  wall: RefObject<MasonryWallHandle | null>;
  touch: () => void;
};

/** 一条作品流读到哪了。 */
export type FeedState = {
  works: PixivWork[];
  /** 按读回来的页分好的作品（去掉重复后，每页一组；没有新作品的页不留空组）：已收账本按页读。 */
  batches: readonly (readonly PixivWork[])[];
  /** 正在读下一页。 */
  loading: boolean;
  /** 上一次读页失败的原因；再读一页时清掉。 */
  error: unknown;
  /** 读到底了。 */
  done: boolean;
  /** 已经读回来的页数。 */
  pages: number;
};

const EMPTY: FeedState = { works: [], batches: [], loading: false, error: null, done: false, pages: 0 };

/**
 * 应用内浏览（#461）的一条作品流：第一页在挂上时读，之后由 `more` 往下翻。同一个作品只留第一次出现的
 * （推荐流翻页时偶尔重复）。`limit` 给了时读够这么多页就算到底。`feed` 为空时什么都不读。
 */
export function usePixivFeed(
  feed: Feed | null,
  limit: number | null = null,
  safe = false,
  visible = true,
): FeedState & { more: () => void; retry: () => void; interaction?: FeedInteraction } {
  const [state, setState] = useState<FeedState>(EMPTY);
  const next = useRef<string | null>(null);
  const pages = useRef(0);
  const busy = useRef(false);
  const seenIds = useRef(new Set<string>());
  const finishRead = useRef<(() => void) | undefined>(undefined);
  /** 换了作品流时加一，之前发出的请求回来也不再用。 */
  const generation = useRef(0);
  /** 已经开始读的作品流；子组件的副作用先于这里的重置运行，换流之前的 `more` 不算数。 */
  const active = useRef<string | null>(null);
  const key = feed ? JSON.stringify(feed) : null;
  const ownerUserId = useContext(BrowseOwner);
  const feedback = useFeedbackContext();
  const beginBookmarkRead = feedback?.beginBookmarkRead;
  const expired = feedback?.expired;
  const bookmarkedAs = feed?.kind === "bookmarks" ? feed.private : undefined;
  const scoped = !!ownerUserId && !!feed;
  /** 这条流：作品流加账号。安全模式不算在内，开关它不重读、不清墙（R-18 作品由墙按安全模式藏起或放回）。 */
  const stream = key === null ? null : JSON.stringify([key, ownerUserId]);
  const snapshot = useFirstPage(ownerUserId && feed ? { ownerUserId, safeMode: safe, feed } : null);
  const snapshotReady = !scoped || snapshot.value !== null || snapshot.error !== null;
  const snapshotWorks = useMemo(() => dedupe(snapshot.value?.works ?? []), [snapshot.value]);
  /**
   * 这条流开始时用的本地第一页。开始之后换安全模式会换一份本地第一页（按安全模式分开存），
   * 但这条流已经在读，不再拿它换墙上的作品。
   */
  const started = useRef<{ stream: string; cached: PixivWork[] } | null>(null);
  const startedHere = stream !== null && started.current?.stream === stream;
  const ready = startedHere || snapshotReady;
  const cached = startedHere ? started.current!.cached : snapshotWorks;
  const cachedBatches = useMemo(() => (cached.length ? [cached] : []), [cached]);
  /** 读下一页时用当时的安全模式：开着时后端不给读不安全的视角。 */
  const safeNow = useRef(safe);
  safeNow.current = safe;
  const cachedNow = useRef(cached);
  cachedNow.current = cached;
  const wall = useRef<MasonryWallHandle>(null);
  const touched = useRef(false);
  const interaction = useMemo(
    () => ({
      wall,
      touch: () => {
        touched.current = true;
      },
    }),
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies(feed): 按内容比较，`stream` 里就有 `feed` 的内容；对象本身每次渲染都是新的
  const load = useCallback(() => {
    if (!feed || busy.current || active.current !== stream) return;
    const gen = generation.current;
    busy.current = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    const cursor = next.current;
    const read = () =>
      ownerUserId
        ? subscription.subscriptionBrowse({ feed, next: cursor, ownerUserId, safeMode: safeNow.current })
        : subscriptionBrowse(feed, cursor);
    const applyBookmarks = beginBookmarkRead?.();
    finishRead.current = applyBookmarks?.finish;
    const request = read().catch((error: unknown) => {
      // A stricter view can mount just before its setting commits and revokes the first grant.
      if (ownerUserId && gen === generation.current && isLensChanged(error)) return read();
      throw error;
    });
    request.then(
      (page) => {
        if (gen !== generation.current) return;
        // 只有本次网络页能说明收藏的可见性，不能再拿本地快照或已累积的旧页更新。
        finishRead.current = undefined;
        applyBookmarks?.(page.works, bookmarkedAs);
        busy.current = false;
        const first = pages.current === 0;
        const cached = cachedNow.current;
        const prepend = first && touched.current && cached.length > 0;
        if (prepend && wall.current) {
          const id = wall.current.visibleItemId();
          const before = wall.current.layoutSnapshot();
          const box = id && before.boxes.get(id);
          if (id && box) wall.current.setAnchor({ id, delta: before.scrollTop - box.y });
        }
        pages.current += 1;
        next.current = page.next;
        const done = page.next === null || (limit !== null && pages.current >= limit);
        // Update once per accepted network page, outside React's replayable updater.
        const seen = seenIds.current;
        if (prepend) for (const work of cached) seen.add(work.id);
        const fresh = page.works.filter(({ id }) => !seen.has(id) && seen.add(id));
        setState((s) => {
          if (prepend) {
            const updated = new Map(page.works.map((w) => [w.id, w]));
            const kept = cached.map((w) => updated.get(w.id) ?? w);
            return {
              works: [...fresh, ...kept],
              batches: fresh.length ? [fresh, kept] : [kept],
              loading: false,
              error: null,
              done,
              pages: 1,
            };
          }
          return {
            works: fresh.length ? [...s.works, ...fresh] : s.works,
            batches: fresh.length ? [...s.batches, fresh] : s.batches,
            loading: false,
            error: null,
            done,
            pages: s.pages + 1,
          };
        });
      },
      (error: unknown) => {
        if (gen !== generation.current) return;
        finishRead.current = undefined;
        applyBookmarks?.finish();
        busy.current = false;
        setState((s) => ({ ...s, loading: false, error }));
      },
    );
  }, [stream, limit, ownerUserId, beginBookmarkRead, bookmarkedAs]);

  useLayoutEffect(() => {
    generation.current += 1;
    active.current = ready ? stream : null;
    started.current = ready && stream !== null ? { stream, cached: cachedNow.current } : null;
    next.current = null;
    pages.current = 0;
    seenIds.current = new Set();
    busy.current = false;
    touched.current = false;
    setState(EMPTY);
    if (stream !== null && ready) load();
    return () => {
      generation.current += 1;
      active.current = null;
      finishRead.current?.();
      finishRead.current = undefined;
    };
  }, [stream, load, ready]);

  // FeedWall 按账号与作品流挂载。只消费一次重登，若当时还在读，等这一页回来再判断失败原因。
  const wasExpired = useRef(expired);
  const awaitingPage = useRef(false);
  useLayoutEffect(() => {
    const resume = visible && ownerUserId && expired === false && (wasExpired.current || awaitingPage.current);
    wasExpired.current = expired;
    awaitingPage.current = !!resume && state.loading;
    if (resume && isLoginExpiredError(state.error)) load();
  }, [visible, ownerUserId, expired, state.loading, state.error, load]);

  const latest = useRef(state);
  latest.current = state;
  const more = useCallback(() => {
    const s = latest.current;
    if (!s.done && !s.loading && s.error === null) load();
  }, [load]);

  const shown =
    state.pages === 0 && cached.length ? { ...state, works: cached, batches: cachedBatches, loading: false } : state;
  return { ...shown, more, retry: load, interaction: scoped ? interaction : undefined };
}
