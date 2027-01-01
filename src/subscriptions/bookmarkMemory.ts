import { createContext, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PixivWork } from "../bindings/PixivWork";

type Memory = {
  /** 正在写收藏的作品，图库与订阅页共用。 */
  pendingBookmarks: Set<string>;
  /** 列表读取与写入的先后，图库与订阅页共用：一边写过，另一边更早发出的列表就不能盖掉它。 */
  listOrder: ListOrder;
  writeSession: { ownerUserId: string; current: () => boolean; onInvalidate: Set<() => void> };
  /** 这次打开程序以来查过或改过的作品，`bookmarked` 是最后知道的样子；没查过时为 null。 */
  recall: (workId: string) => PixivWork | null;
  /** 写成了：`bookmarked` 是现在的样子。 */
  remember: (work: PixivWork, bookmarked: boolean) => void;
  /** 开始查之前先取，查到后交给它记下；查的途中写过这件作品时以写的为准，返回这件作品现在的样子。 */
  beginRead: () => (work: PixivWork) => PixivWork;
  /** 知道的收藏是公开还是非公开（作品 id → 非公开）：撤销取消收藏时按原样收回去。pixiv 查作品时不说，没有就是不知道。 */
  visibility: { readonly current: Map<string, boolean> };
  /** 同一作品在图库与订阅页共用一次撤销机会。 */
  undo: Map<string, symbol>;
};

/** 收藏列表读取与写入共用的序号。`lastChange` 是每件作品最近一次改动的序号，没有在途读取时清空。 */
type ListOrder = { sequence: number; lastChange: Map<string, number>; reads: Set<number> };

export function useBookmarkSession(account = "") {
  // biome-ignore lint/correctness/useExhaustiveDependencies: 换了账号就换一份空的。
  const session = useMemo(
    () => ({
      pendingBookmarks: new Set<string>(),
      listOrder: { sequence: 0, lastChange: new Map(), reads: new Set() } as ListOrder,
      latest: new Map<string, { at: number; bookmarked: boolean }>(),
      visibility: { current: new Map<string, boolean>() },
      undo: new Map<string, symbol>(),
    }),
    [account],
  );
  // 轻提示比发起取消的来源行活得久。换账号或离开整个会话时，旧提示不能再写。
  useLayoutEffect(() => () => session.undo.clear(), [session]);
  return session;
}

/**
 * pixiv 收藏的会话记忆：图库的详情面板不主动联网查收藏状态，画师点过心形，或在订阅页改过收藏，之后才知道。
 * 只记在内存里，换账号就清空；写入开始后换了账号，晚到的结果不算进新账号。
 *
 * 不走 `createBackendMirror`：镜像一有订阅就读取，选中一张图便会联网；最后一个订阅者离开就丢掉内容，换张图回来
 * 又变成不知道；没有订阅者时 `accept` 也不留下，订阅页里写成的收藏传不到图库。这里是一次点击查一次，加上本页写入的记录。
 */
export const BookmarkMemory = createContext<Memory | null>(null);

export function useBookmarkMemory(account: string, ownerUserId: string, safe: boolean, generation: number): Memory {
  // 订阅页卸载后仍由 ArtistJump 判定。即使账号和安全模式又变回原样，旧的写入也不能恢复。
  const accountSession = useBookmarkSession(account);
  const active = useRef<{ accountSession: typeof accountSession } | null>(null);
  const writeSession = useMemo(() => {
    const token = { accountSession };
    const onInvalidate = new Set<() => void>();
    return {
      ownerUserId,
      safe,
      generation,
      token,
      onInvalidate,
      current: () => !!ownerUserId && active.current === token,
    };
  }, [accountSession, ownerUserId, safe, generation]);
  useLayoutEffect(() => {
    active.current = writeSession.token;
    return () => {
      active.current = null;
      for (const notify of writeSession.onInvalidate) notify();
      writeSession.onInvalidate.clear();
    };
  }, [writeSession]);
  const { visibility, undo, latest, pendingBookmarks, listOrder } = accountSession;
  const [known, setKnown] = useState<{ account: string; works: ReadonlyMap<string, PixivWork> }>({
    account,
    works: new Map(),
  });
  if (known.account !== account) setKnown({ account, works: new Map() });
  const works = known.account === account ? known.works : null;
  const recall = useCallback((workId: string) => works?.get(workId) ?? null, [works]);
  const keep = useCallback(
    (work: PixivWork) =>
      setKnown((now) => (now.account === account ? { account, works: new Map(now.works).set(work.id, work) } : now)),
    [account],
  );
  // 读和写排成一列：比写入更早发出的读取，回来得再晚也不能盖掉写入的结果。写入按账号分开记，
  // 上一个账号晚写成的不影响这个账号的读取。
  const sequence = useRef(0);
  const remember = useCallback(
    (work: PixivWork, bookmarked: boolean) => {
      // 安全模式变化只阻止后续写入；已成功的回执仍属于原账号。退出后再登同一账号也已换了会话。
      if (active.current?.accountSession !== accountSession) return;
      latest.set(work.id, { at: ++sequence.current, bookmarked });
      keep({ ...work, bookmarked });
    },
    [accountSession, keep, latest],
  );
  const beginRead = useCallback(() => {
    const at = ++sequence.current;
    return (work: PixivWork) => {
      if (active.current?.accountSession !== accountSession) return work;
      const previous = latest.get(work.id);
      if (previous && previous.at > at) return { ...work, bookmarked: previous.bookmarked };
      if (previous?.bookmarked === false && work.bookmarked && !pendingBookmarks.has(work.id)) undo.delete(work.id);
      latest.set(work.id, { at, bookmarked: work.bookmarked });
      keep(work);
      return work;
    };
  }, [accountSession, keep, latest, pendingBookmarks, undo]);
  return useMemo(
    () => ({ recall, remember, beginRead, visibility, undo, pendingBookmarks, listOrder, writeSession }),
    [recall, remember, beginRead, visibility, undo, pendingBookmarks, listOrder, writeSession],
  );
}
