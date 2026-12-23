import { createContext, useCallback, useMemo, useState } from "react";
import type { PixivWork } from "../bindings/PixivWork";

type Memory = {
  /** 这次打开程序以来查过或改过的作品，`bookmarked` 是最后知道的样子；没查过时为 null。 */
  recall: (workId: string) => PixivWork | null;
  remember: (work: PixivWork, bookmarked?: boolean) => void;
};

/**
 * pixiv 收藏的会话记忆：图库的详情面板不主动联网查收藏状态，画师点过心形，或在订阅页改过收藏，之后才知道。
 * 只记在内存里，换账号就清空；写入开始后换了账号，晚到的结果不算进新账号。
 */
export const BookmarkMemory = createContext<Memory | null>(null);

export function useBookmarkMemory(account: string): Memory {
  const [known, setKnown] = useState<{ account: string; works: ReadonlyMap<string, PixivWork> }>({
    account,
    works: new Map(),
  });
  if (known.account !== account) setKnown({ account, works: new Map() });
  const works = known.account === account ? known.works : null;
  const recall = useCallback((workId: string) => works?.get(workId) ?? null, [works]);
  const remember = useCallback(
    (work: PixivWork, bookmarked = work.bookmarked) =>
      setKnown((now) =>
        now.account === account ? { account, works: new Map(now.works).set(work.id, { ...work, bookmarked }) } : now,
      ),
    [account],
  );
  return useMemo(() => ({ recall, remember }), [recall, remember]);
}
