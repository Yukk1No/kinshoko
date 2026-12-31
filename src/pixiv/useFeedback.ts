import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { FollowState } from "../bindings/FollowState";
import type { PixivWork } from "../bindings/PixivWork";
import { errorText } from "../ipc";
import { subscriptionSetBookmark, subscriptionSetFollow } from "../ipc/pixivBrowse";
import { useOptionalToast } from "../ui/Toast";
import { BookmarkMemory, useBookmarkSession } from "../subscriptions/bookmarkMemory";
import type { Subscriptions } from "./useSubscriptions";

/** 单件写 pixiv 的选项。批量处理自己汇总失败时用 `quiet`，免得几件失败叠几条轻提示。 */
export type FeedbackWriteOptions = {
  quiet?: boolean;
  /** 静默写入仍把失败原因交给调用方汇总。 */
  onError?: (error: unknown) => void;
  /** 收藏或关注是否非公开；默认仅 R-18 收藏非公开。 */
  private?: boolean;
  /**
   * 关注成功后对还没订阅的画师给带“订阅”的轻提示；默认给。画师页名片旁边就有“订阅”，传假不给。
   * 只管成功的提示：写失败照样说明（不说明用 `quiet`）。
   */
  suggestSubscribe?: boolean;
};

/** 改回写之前的样子：之前没有覆盖的就去掉覆盖，回到读到的数据。 */
function restore(map: ReadonlyMap<string, boolean>, key: string, before: boolean | undefined) {
  const next = new Map(map);
  if (before === undefined) next.delete(key);
  else next.set(key, before);
  return next;
}

/**
 * 给画师的反馈（#461 第 5 步，#409）：pixiv 收藏与关注。只由画师亲手点，不做任何自动写入。
 * 整页共用一份：在一面墙上点了，别的墙上同一个作品、同一位画师跟着变。点下去先改界面，写失败再改回来并说明。
 *
 * 关注与订阅各管各的（订阅页补充件 D3）：关注只写 pixiv，订阅只记在本机，谁也不顺带改另一个。给了订阅名单（`subs`）时，
 * 关注成功后对还没订阅的画师给一条轻提示，上面的“订阅”一下就能订上（`suggestSubscribe` 为假时不给）。
 */
export function useFeedback(subs: Subscriptions | null = null, expired = false) {
  const { t } = useTranslation("subscriptions");
  const toast = useOptionalToast();
  // 改成了的收藏也记进会话记忆，图库的详情面板据此显示心形。
  const memory = useContext(BookmarkMemory);
  const pendingBookmarks = memory?.pendingBookmarks;
  const remember = memory?.remember;
  const session = memory?.writeSession;
  const local = useBookmarkSession();
  const visibility = memory?.visibility ?? local.visibility;
  const undo = memory?.undo ?? local.undo;
  const [bookmarks, setBookmarks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [follows, setFollows] = useState<ReadonlyMap<string, boolean>>(new Map());
  /** 读回来的作品里带着的关注状态，画师页顶上的“关注”用它。 */
  const [known, setKnown] = useState<ReadonlyMap<string, boolean>>(new Map());
  /** 正在写的作品与画师：写完之前不再接受第二次点击，失败时才能准确改回写之前的样子。 */
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const writing = useRef(new Set<string>());
  const begin = useCallback((key: string) => {
    if (writing.current.has(key)) return false;
    writing.current.add(key);
    setPending(new Set(writing.current));
    return true;
  }, []);
  const end = useCallback((key: string) => {
    writing.current.delete(key);
    setPending(new Set(writing.current));
  }, []);

  const learn = useCallback((entries: [userId: string, followed: boolean][]) => {
    setKnown((map) => {
      const fresh = entries.filter(([id]) => !map.has(id));
      if (!fresh.length) return map;
      const next = new Map(map);
      for (const [id, followed] of fresh) next.set(id, followed);
      return next;
    });
  }, []);

  // 收藏状态与可见性共用序号：写入中、写成前发出的读取、比已接纳的页更早的读取都不能覆盖结果。
  const sequence = useRef(0);
  const lastChange = useRef(new Map<string, number>());
  const reads = useRef(new Set<number>());
  const beginBookmarkRead = useCallback(() => {
    const read = ++sequence.current;
    reads.current.add(read);
    const finish = () => {
      if (reads.current.delete(read) && !reads.current.size) lastChange.current.clear();
    };
    const accept = (works: readonly PixivWork[], isPrivate?: boolean) => {
      const updates = new Map<string, boolean>();
      for (const work of works) {
        const last = lastChange.current.get(work.id);
        if (read <= (last ?? 0) || writing.current.has(`w:${work.id}`)) continue;
        lastChange.current.set(work.id, read);
        if (work.bookmarked) {
          undo.delete(work.id);
          if (isPrivate !== undefined) visibility.current.set(work.id, isPrivate);
        } else visibility.current.delete(work.id);
        updates.set(work.id, work.bookmarked);
      }
      if (updates.size)
        setBookmarks((before) => {
          // 只同步本页写过的覆盖值，普通的未收藏作品不能算作刚取消过收藏。
          let next: Map<string, boolean> | undefined;
          for (const [id, on] of updates) {
            if (!before.has(id) || before.get(id) === on) continue;
            next ??= new Map(before);
            next.set(id, on);
          }
          return next ?? before;
        });
    };
    return Object.assign(
      (works: readonly PixivWork[], isPrivate?: boolean) => {
        if (!reads.current.has(read)) return;
        try {
          accept(works, isPrivate);
        } finally {
          finish();
        }
      },
      { finish },
    );
  }, [undo, visibility]);
  const bookmarked = useCallback((work: PixivWork) => bookmarks.get(work.id) ?? work.bookmarked, [bookmarks]);
  /** 关注了没有；还不知道时为空。 */
  const followed = useCallback(
    (userId: string): boolean | null => follows.get(userId) ?? known.get(userId) ?? null,
    [follows, known],
  );

  /**
   * pixiv 收藏或取消收藏。R-18 作品收成非公开（#461）。写完才回，失败不抛出，只说明；写成时为真。
   * 正在写时再点不算，也为假。
   */
  const setBookmark = useCallback(
    async (work: PixivWork, on: boolean, options: FeedbackWriteOptions & { undo?: symbol } = {}): Promise<boolean> => {
      if (expired) {
        if (!options.quiet) toast?.error(t("reason.loginExpired"));
        return false;
      }
      if (session && !session.current()) return false;
      const key = `w:${work.id}`;
      if (pendingBookmarks?.has(work.id) || !begin(key)) return false;
      pendingBookmarks?.add(work.id);
      // 在发出写入前就让旧撤销失效，包含从另一张图或另一个入口发起的写入。
      if (options.undo) undo.set(work.id, options.undo);
      else undo.delete(work.id);
      const before = bookmarks.get(work.id);
      setBookmarks((map) => new Map(map).set(work.id, on));
      const isPrivate = options.private ?? (work.explicit || (on && visibility.current.get(work.id) === true));
      try {
        await subscriptionSetBookmark(work.id, on, isPrivate, session?.ownerUserId);
        if (on) visibility.current.set(work.id, isPrivate);
        else visibility.current.delete(work.id);
        if (reads.current.size) lastChange.current.set(work.id, ++sequence.current);
        remember?.(work, on);
        return true;
      } catch (error) {
        setBookmarks((map) => restore(map, work.id, before));
        options.onError?.(error);
        if (!options.quiet)
          toast?.error(t(on ? "browse.bookmarkFailed" : "browse.unbookmarkFailed", { error: errorText(error) }));
        return false;
      } finally {
        pendingBookmarks?.delete(work.id);
        end(key);
      }
    },
    [t, begin, end, bookmarks, toast, expired, remember, pendingBookmarks, visibility, undo, session],
  );

  /** 轻提示上的“订阅”晚些才点：用那时的订阅名单。 */
  const latestSubs = useRef(subs);
  latestSubs.current = subs;

  const followUndo = useRef(new Map<string, symbol>());
  useEffect(() => {
    const tokens = followUndo.current;
    return () => tokens.clear();
  }, []);
  const setFollow = useCallback(
    async (artist: Artist, on: boolean, options: FeedbackWriteOptions & { undo?: symbol } = {}) => {
      if (expired) {
        if (!options.quiet) toast?.error(t("reason.loginExpired"));
        return false;
      }
      if (session && !session.current()) return false;
      const key = `a:${artist.userId}`;
      if (!begin(key)) return false;
      // 任一入口再次写这位画师时，旧提示都不能再改关注。
      if (options.undo) followUndo.current.set(artist.userId, options.undo);
      else followUndo.current.delete(artist.userId);
      const before = follows.get(artist.userId);
      setFollows((map) => new Map(map).set(artist.userId, on));
      try {
        try {
          await subscriptionSetFollow(artist.userId, on, options.private ?? false, session?.ownerUserId);
        } catch (error) {
          setFollows((map) => restore(map, artist.userId, before));
          options.onError?.(error);
          if (!options.quiet)
            toast?.error(t(on ? "browse.followFailed" : "browse.unfollowFailed", { error: errorText(error) }));
          return false;
        }
        if (session && !session.current()) return true;
        const suggest = options.suggestSubscribe ?? true;
        if (on && suggest && !options.quiet && subs?.ready && !subs.artist(artist.userId))
          toast?.show({
            title: t("browse.followedArtist", { name: artist.name }),
            action: {
              label: t("browse.subscribe"),
              onClick: () => {
                if (!session || session.current()) void latestSubs.current?.subscribeArtist(artist);
              },
            },
          });
        return true;
      } finally {
        end(key);
      }
    },
    [t, begin, end, follows, subs, toast, expired, session],
  );

  const setFollowRef = useRef(setFollow);
  setFollowRef.current = setFollow;
  const unfollow = useCallback(
    async (artist: Artist, previous: FollowState) => {
      const token = Symbol();
      const tokens = followUndo.current;
      const release = () => tokens.get(artist.userId) === token && tokens.delete(artist.userId);
      const removed = await setFollow(artist, false, { undo: token });
      if (!removed || !toast || (session && !session.current()) || tokens.get(artist.userId) !== token) {
        release();
        return;
      }
      toast.show({
        title: t("browse.unfollowedArtist", { name: artist.name }),
        onClose: release,
        action: {
          kind: "undo",
          onClick: () => {
            // 只知道已关注时，不能推断原来是公开关注。
            if (release() && (!session || session.current()))
              void setFollowRef.current(artist, true, { private: previous !== "public" });
          },
        },
      });
    },
    [setFollow, toast, t, session],
  );

  const setBookmarkRef = useRef(setBookmark);
  setBookmarkRef.current = setBookmark;
  /**
   * 所有入口按取消前的可见性恢复。pixiv 只告诉我们已收藏时，撤销收成非公开并说明。
   */
  const unbookmark = useCallback(
    async (work: PixivWork) => {
      const wasPrivate = visibility.current.get(work.id);
      const token = Symbol();
      const release = () => {
        if (undo.get(work.id) !== token) return false;
        return undo.delete(work.id);
      };
      const removed = await setBookmark(work, false, { undo: token });
      if (!removed || !toast || (session && !session.current()) || undo.get(work.id) !== token) {
        release();
        return removed;
      }
      const restoreBookmark = async () => {
        if (!release() || (session && !session.current())) return;
        const done = await setBookmarkRef.current(work, true, { private: wasPrivate ?? true });
        if (done && wasPrivate === undefined) toast.show({ title: t("browse.restoredPrivate"), tone: "success" });
      };
      toast.show({
        title: t("browse.unbookmarked"),
        onClose: release,
        action: {
          kind: "undo",
          onClick: () => void restoreBookmark(),
        },
      });
      return true;
    },
    [setBookmark, t, toast, visibility, undo, session],
  );

  const bookmarkPending = useCallback((workId: string) => pending.has(`w:${workId}`), [pending]);
  const followPending = useCallback((userId: string) => expired || pending.has(`a:${userId}`), [expired, pending]);

  // 卡片缓存的是操作入口。执行时读最近一次提交的会话、可见性与回滚状态。
  const latest = useRef({ setBookmark, unbookmark, setFollow, unfollow });
  useLayoutEffect(() => {
    latest.current = { setBookmark, unbookmark, setFollow, unfollow };
  }, [setBookmark, unbookmark, setFollow, unfollow]);
  const actions = useMemo(
    () => ({
      setBookmark: (...args: Parameters<typeof setBookmark>) => latest.current.setBookmark(...args),
      unbookmark: (work: PixivWork) => latest.current.unbookmark(work),
      setFollow: (...args: Parameters<typeof setFollow>) => latest.current.setFollow(...args),
      unfollow: (...args: Parameters<typeof unfollow>) => latest.current.unfollow(...args),
    }),
    [],
  );
  return useMemo(
    () => ({
      ...actions,
      expired,
      beginBookmarkRead,
      removedBookmark: (id: string) => bookmarks.get(id) === false,
      bookmarked,
      followed,
      learn,
      bookmarkPending,
      followPending,
    }),
    [actions, expired, beginBookmarkRead, bookmarks, bookmarked, followed, learn, bookmarkPending, followPending],
  );
}

export type Feedback = ReturnType<typeof useFeedback>;

/** 订阅页共用的一份反馈；不在订阅页里（例如单测只挂一面墙）时为空，墙上就不显示关注和取消收藏。 */
export const FeedbackContext = createContext<Feedback | null>(null);

export function useFeedbackContext(): Feedback | null {
  return useContext(FeedbackContext);
}
