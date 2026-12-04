import { createContext, useCallback, useContext, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { MovedWork } from "../bindings/MovedWork";
import type { MoveReport } from "../bindings/MoveReport";
import type { NewSubscription } from "../bindings/NewSubscription";
import type { OldImages } from "../bindings/OldImages";
import type { RankingPeriod } from "../bindings/RankingPeriod";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionPreview } from "../bindings/SubscriptionPreview";
import { errorText } from "../ipc";
import { subscriptionMoveOld, subscriptionSetLibrary, subscriptionUndoMove } from "../ipc/subscriptions";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";
import { useSaveDestination } from "../library/SaveDestination";
import { useLibraryOptions } from "../subscriptions/artistOptions";
import {
  acceptAddedLocalSubscriptions,
  acceptSavedLocalSubscriptions,
  addLocalSubscriptions,
  invalidateLocalSubscriptions,
  removeLocalSubscription,
  restoreLocalSubscriptions,
  useLocalSubscriptions,
} from "../subscriptions/subscriptionListMirror";
import { useSubscriptionOldImages, useSubscriptionPreviews } from "../subscriptions/subscriptionPreviewsMirror";
import { useOptionalToast } from "../ui/Toast";
import { displayName, rankingName } from "../subscriptions/rankingNames";
import { pixivArtistKey, samePixivArtistId } from "../subscriptions/pixivArtistId";
import { subscriptionWriteKey } from "../subscriptions/subscriptionWriteKey";
import { invalidateCollected } from "./collectedLedger";

/** 就地打开榜单开关时收前几名；和“订阅榜单”对话框的默认一样。 */
export const RANKING_TOP = 50;

const NO_PREVIEWS: ReadonlyMap<string, SubscriptionPreview> = new Map();
const NO_OLD: ReadonlyMap<string, OldImages[]> = new Map();

/**
 * 订阅页共用的一份订阅名单（#461 第 6、7 步）。画师页、榜单与收藏夹的开关、画师作品页改的
 * 都是它，任一处改了别处立刻跟着变。只读写本机的订阅记录；pixiv 上的关注由 `useFeedback` 写。
 *
 * 就地订阅不弹对话框，资料库按这个顺序挑：订阅设置里选的“新订阅收进” → 同类订阅已经在用的 → 应用内浏览上次亲手选的
 * 收图目标 → 第一个可用的资料库。
 *
 * `safe` 是安全模式：卡片上的缩略图按它过滤。`received` 是后台收图的信号（订阅状态里的新图数、是否在检查），变了就重读收图概况。
 */
export function useSubscriptions(safe = false, received: unknown = null) {
  const { t } = useTranslation("subscriptions");
  const { memory } = useSaveDestination();
  const toast = useOptionalToast();
  const libraries = useLibraryOptions();
  const { value: list, error } = useLocalSubscriptions();
  // 有旧名单时后台重读失败不打断浏览；只有第一份就读不到时才把整页换成失败状态（与迁移前一致）。
  const failed = list ? null : error;
  const [creatingLibrary, setCreatingLibrary] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  /** 移过图、撤销过移图：再读一次概况与旧库图。 */
  const [moves, setMoves] = useState(0);
  const writing = useRef(new Set<string>());
  /** 名单的最新一份：撤销提示之类晚些才跑的回调拿到的 `artist` 可能是旧的，订阅前按这一份再看一次。 */
  const latest = useRef(list);
  latest.current = list;

  const retry = useCallback(() => invalidateLocalSubscriptions(), []);
  const closeLibraryCreate = useCallback(() => setCreatingLibrary(false), []);
  const openLibraryCreate = useCallback(() => setCreatingLibrary(true), []);
  const reportMirrorError = useCallback(
    (readError: unknown) => toast?.error(t("browse.failed", { error: errorText(readError) })),
    [t, toast],
  );
  // 第一份读不到时整页已有失败状态；有旧名单后后台重读失败才用轻提示报一次。
  useMirrorErrorReport(list ? error : null, reportMirrorError);

  // 名单里的订阅变了（多了、少了）、后台又收了图（`received` 变了）时再读一次概况；只是改了设置不用重读。
  const ids = list?.map((s) => s.id).join(",") ?? null;
  const previews = useSubscriptionPreviews(safe, ids, received, moves).value ?? NO_PREVIEWS;

  // 旧库图以 `订阅 id:资料库 id` 串为键：改了收进的库会换键重读，移过图、后台又收了图时同一键失效。
  const targets = list?.map((s) => `${s.id}:${s.libraryId}`).join(",") ?? null;
  const old = useSubscriptionOldImages(targets, received, moves).value ?? NO_OLD;

  /** 对话框自己调过后端添加命令时，把结果交进共享镜像。 */
  const added = useCallback((subs: Subscription[]) => acceptAddedLocalSubscriptions(subs), []);
  const saved = useCallback((sub: Subscription) => acceptSavedLocalSubscriptions([sub]), []);

  const artist = useCallback(
    (userId: string) =>
      list?.find((s) => s.target.kind === "pixivArtist" && samePixivArtistId(s.target.userId, userId)),
    [list],
  );
  const ranking = useCallback(
    (period: RankingPeriod) =>
      list?.find((s) => s.target.kind === "pixivRanking" && s.target.period === period && !s.target.explicit),
    [list],
  );
  const bookmarks = useCallback(() => list?.find((s) => s.target.kind === "pixivBookmarks"), [list]);

  /** 新订阅放进哪个资料库；一个可用的都没有时为空。 */
  const libraryFor = useCallback(
    (kind: Subscription["target"]["kind"]) => {
      const usable = new Set(libraries.options.map((o) => o.value));
      const same = [...(list ?? [])].reverse().find((s) => s.target.kind === kind && usable.has(s.libraryId));
      const chosen = memory.subscriptionDestination?.libraryId;
      if (chosen && usable.has(chosen)) return chosen;
      const remembered = memory.pixivDestination?.libraryId;
      return (
        same?.libraryId ??
        (remembered && usable.has(remembered) ? remembered : null) ??
        libraries.options[0]?.value ??
        null
      );
    },
    [list, libraries.options, memory.pixivDestination, memory.subscriptionDestination],
  );

  /** 改一条订阅：同一条正在写时再点不算；失败只说明，不抛出。成功返回 true。 */
  const write = useCallback(
    async (
      key: string,
      run: () => Promise<void>,
      failure: "browse.subscribeFailed" | "browse.unsubscribeFailed" | "browse.libraryFailed" | "browse.moveFailed",
    ) => {
      if (writing.current.has(key)) return false;
      writing.current.add(key);
      setPending(new Set(writing.current));
      try {
        await run();
        return true;
      } catch (error) {
        toast?.error(t(failure, { error: errorText(error) }));
        return false;
      } finally {
        writing.current.delete(key);
        setPending(new Set(writing.current));
      }
    },
    [t, toast],
  );

  const subscribe = useCallback(
    async (key: string, make: (libraryId: string) => NewSubscription) => {
      const kind = make("").target.kind;
      const library = libraryFor(kind);
      if (!library) {
        toast?.show({
          title: t("browse.noLibrary"),
          tone: "info",
          timeout: 0,
          action: { label: t("browse.newLibrary"), onClick: openLibraryCreate },
        });
        return false;
      }
      return write(key, async () => void (await addLocalSubscriptions([make(library)])), "browse.subscribeFailed");
    },
    [libraryFor, write, openLibraryCreate, t, toast],
  );

  /**
   * 按原来的资料库和收取范围重新订阅（撤销退订、从“已取消订阅的”里找回）：只收之后的新作，不把退订期间的旧作补回来。
   * 已经用开关或“关注”重新订阅了的跳过。
   */
  const again = useCallback(
    (subs: Subscription[]) =>
      write(
        subs.length === 1 ? subscriptionWriteKey(subs[0].target) : "again",
        async () => {
          const back = subs.filter(
            (sub) => !latest.current?.some((s) => subscriptionWriteKey(s.target) === subscriptionWriteKey(sub.target)),
          );
          if (back.length) await restoreLocalSubscriptions(back);
        },
        "browse.subscribeFailed",
      ),
    [write],
  );

  /** 删掉一条订阅；不给提示。 */
  const drop = useCallback(
    (sub: Subscription) =>
      write(
        sub.id,
        async () => {
          await removeLocalSubscription(sub);
        },
        "browse.unsubscribeFailed",
      ),
    [write],
  );

  /**
   * 退订；`undoable` 时做完给一条带“撤销”的轻提示（界面文字规则：能撤销的不先确认）。画师的退订不动 pixiv 上的关注，
   * 提示里说清楚。
   */
  const unsubscribe = useCallback(
    async (sub: Subscription, undoable = false) => {
      const done = await drop(sub);
      if (done && undoable)
        toast?.show({
          title: t(sub.target.kind === "pixivArtist" ? "browse.unsubscribedArtist" : "browse.unsubscribed", {
            name: sub.name,
          }),
          action: { label: t("browse.undo"), onClick: () => void again([sub]) },
        });
      return done;
    },
    [drop, again, toast, t],
  );

  /** 一次退订几位画师（画师页的批量）：一条提示，撤销把它们一起订回来。 */
  const unsubscribeMany = useCallback(
    async (subs: Subscription[]) => {
      if (subs.length === 1) return unsubscribe(subs[0], true);
      const done: Subscription[] = [];
      for (const sub of subs) if (await drop(sub)) done.push(sub);
      if (done.length)
        toast?.show({
          title: t("browse.unsubscribedMany", { count: done.length }),
          action: { label: t("browse.undo"), onClick: () => void again(done) },
        });
      return done.length === subs.length;
    },
    [unsubscribe, drop, again, toast, t],
  );

  /**
   * 改几条订阅以后收进的资料库（`libraryName` 给提示用，刚新建的库还不在名单里）。做完给带“撤销”的提示，撤销把每条
   * 改回原来的库。已收的图留在原来的库。
   */
  const libraryName = useCallback(
    (id: string) => libraries.options.find((o) => o.value === id)?.label,
    [libraries.options],
  );

  /** 撤销移图：图回到旧库，订阅记录也改回去。 */
  const undoMove = useCallback(
    async (works: MovedWork[]) => {
      await write("library", () => subscriptionUndoMove(works), "browse.moveFailed");
      setMoves((n) => n + 1);
      invalidateCollected();
    },
    [write],
  );

  /** 卡片上的“移过来”：把这几条订阅留在旧库、没整理过的图移到现在收进的库。做完给带“撤销”的提示。 */
  const moveOld = useCallback(
    async (subs: Subscription[]) => {
      let report: MoveReport | null = null;
      const done = await write(
        "library",
        async () => {
          report = await subscriptionMoveOld(subs.map((s) => s.id));
        },
        "browse.moveFailed",
      );
      setMoves((n) => n + 1);
      invalidateCollected();
      const r = report as MoveReport | null;
      if (!done || !r?.moved) return done;
      toast?.show({
        title: t("browse.movedHere", { count: r.moved, library: libraryName(subs[0].libraryId) ?? "" }),
        action: { label: t("browse.undo"), onClick: () => void undoMove(r.works) },
      });
      return true;
    },
    [write, undoMove, libraryName, toast, t],
  );

  /**
   * 改几条订阅以后收进的资料库（`libraryName` 给提示用，刚新建的库还不在名单里）。已收的图默认一起移过去（整理过的
   * 留在原处），提示上的“留在「旧库」”把图移回去；没有能移的图时，提示带“撤销”，把每条改回原来的库。
   */
  const setLibrary = useCallback(
    async (
      subs: Subscription[],
      libraryId: string,
      newName?: string,
      writeLibrary?: (
        moving: Subscription[],
        libraryId: string,
        apply: (ids: string[], to: string) => Promise<void>,
      ) => Promise<void>,
    ) => {
      const moving = subs.filter((s) => s.libraryId !== libraryId);
      if (!moving.length) return true;
      const apply = async (ids: string[], to: string) => {
        acceptSavedLocalSubscriptions(await subscriptionSetLibrary(ids, to));
      };
      let report: MoveReport | null = null;
      const done = await write(
        "library",
        async () => {
          const ids = moving.map((s) => s.id);
          if (writeLibrary) await writeLibrary(moving, libraryId, apply);
          else await apply(ids, libraryId);
          // 忽略失败：移图没成不算改库失败，图留在旧库，卡片上还能“移过来”。
          report = await subscriptionMoveOld(ids).catch(() => null);
        },
        "browse.libraryFailed",
      );
      setMoves((n) => n + 1);
      invalidateCollected();
      if (!done) return false;
      const library = newName ?? libraryName(libraryId) ?? "";
      const before = new Map<string, string[]>();
      for (const s of moving) before.set(s.libraryId, [...(before.get(s.libraryId) ?? []), s.id]);
      const [only] = before.keys();
      const oldName = before.size === 1 ? libraryName(only) : undefined;
      const r = report as MoveReport | null;
      if (r?.moved) {
        const works = r.works;
        toast?.show({
          title:
            moving.length === 1
              ? t("browse.libraryMovedOne", { name: displayName(t, moving[0]), library, count: r.moved })
              : t("browse.libraryMovedMany", { count: moving.length, library, images: r.moved }),
          action: {
            label: oldName ? t("browse.keepIn", { library: oldName }) : t("browse.keepInOld"),
            onClick: () => void undoMove(works),
          },
        });
        return true;
      }
      const kept = oldName ? t("browse.keptIn", { library: oldName }) : t("browse.keptInOld");
      toast?.show({
        title:
          moving.length === 1
            ? t("browse.libraryChangedOne", { name: displayName(t, moving[0]), library, kept })
            : t("browse.libraryChangedMany", { count: moving.length, library, kept }),
        action: {
          label: t("browse.undo"),
          onClick: () =>
            void write(
              "library",
              async () => {
                for (const [from, ids] of before) {
                  if (!writeLibrary) {
                    await apply(ids, from);
                    continue;
                  }
                  const current = ids.flatMap((id) => {
                    const subscription = moving.find((candidate) => candidate.id === id);
                    return subscription ? [{ ...subscription, libraryId }] : [];
                  });
                  if (current.length) await writeLibrary(current, from, apply);
                }
              },
              "browse.libraryFailed",
            ),
        },
      });
      return true;
    },
    [write, libraryName, undoMove, toast, t],
  );

  /**
   * 订阅一位画师：只收之后的新作，漫画不收，R-18 照收（和“订阅画师”对话框的默认一样）。给了 `like`（原来那条订阅）
   * 就照它的资料库与收取范围。已订阅时什么都不做。不碰 pixiv 上的关注（D3）。`notify` 时订上后给一条带“撤销”的轻提示。
   */
  const subscribeArtist = useCallback(
    async (who: Artist, like?: Subscription, { notify = false }: { notify?: boolean } = {}) => {
      if (
        latest.current?.some((s) => s.target.kind === "pixivArtist" && samePixivArtistId(s.target.userId, who.userId))
      )
        return true;
      const make = (libraryId: string): NewSubscription => ({
        target: { kind: "pixivArtist", userId: who.userId },
        name: who.name,
        libraryId,
        includeExplicit: like?.includeExplicit ?? true,
        includeManga: like?.includeManga ?? false,
        backlog: { kind: "newOnly" },
      });
      const done = like
        ? await write(
            pixivArtistKey(who.userId),
            async () => void (await addLocalSubscriptions([make(like.libraryId)])),
            "browse.subscribeFailed",
          )
        : await subscribe(pixivArtistKey(who.userId), make);
      if (done && notify)
        toast?.show({
          title: t("browse.subscribedArtist", { name: who.name }),
          action: { label: t("browse.undo"), onClick: () => void unsubscribeArtistRef.current(who.userId) },
        });
      return done;
    },
    [subscribe, write, toast, t],
  );

  /** 退订一位画师；按最新一份名单找（撤销提示晚些才点，名单可能已经变了）。不碰 pixiv 上的关注。 */
  const unsubscribeArtist = useCallback(
    async (userId: string) => {
      const sub = latest.current?.find(
        (s) => s.target.kind === "pixivArtist" && samePixivArtistId(s.target.userId, userId),
      );
      return sub ? drop(sub) : true;
    },
    [drop],
  );
  const unsubscribeArtistRef = useRef(unsubscribeArtist);
  unsubscribeArtistRef.current = unsubscribeArtist;

  /** 榜单开关（全年龄）：打开时收前 50 名，榜上已有的也收（和对话框一样）。 */
  const setRanking = useCallback(
    async (period: RankingPeriod, on: boolean) => {
      const sub = ranking(period);
      if (!on) return sub ? unsubscribe(sub, true) : true;
      if (sub) return true;
      return subscribe(`ranking:${period}`, (libraryId) => ({
        target: { kind: "pixivRanking", period, top: RANKING_TOP, explicit: false },
        name: rankingName(t, period, false, RANKING_TOP),
        libraryId,
        includeExplicit: true,
        includeManga: false,
        backlog: { kind: "all" },
      }));
    },
    [ranking, unsubscribe, subscribe, t],
  );

  /** 收藏夹开关：公开与非公开收藏一起同步，打开之后新收藏的才收。 */
  const setBookmarks = useCallback(
    async (on: boolean) => {
      const sub = bookmarks();
      if (!on) return sub ? unsubscribe(sub, true) : true;
      if (sub) return true;
      return subscribe("bookmarks", (libraryId) => ({
        target: { kind: "pixivBookmarks" },
        name: "",
        libraryId,
        includeExplicit: true,
        includeManga: false,
        backlog: { kind: "newOnly" },
        privateBacklog: { kind: "newOnly" },
      }));
    },
    [bookmarks, unsubscribe, subscribe],
  );

  /** 名单和可用的资料库都读到了：之前不能就地订阅，否则会把“还没读到资料库”当成“没有资料库”。 */
  const ready = !!list && libraries.ready;

  const isPending = useCallback((key: string) => pending.has(key), [pending]);

  return {
    list,
    ready,
    failed,
    retry,
    creatingLibrary,
    openLibraryCreate,
    closeLibraryCreate,
    artist,
    ranking,
    bookmarks,
    added,
    saved,
    unsubscribe,
    unsubscribeMany,
    again,
    previews,
    old,
    moveOld,
    setLibrary,
    libraryFor,
    subscribeArtist,
    unsubscribeArtist,
    setRanking,
    setBookmarks,
    pending: isPending,
  };
}

export type Subscriptions = ReturnType<typeof useSubscriptions>;

/** 订阅页共用的一份订阅名单；不在订阅页里时为空。 */
export const SubscriptionsContext = createContext<Subscriptions | null>(null);

export function useSubscriptionsContext(): Subscriptions | null {
  return useContext(SubscriptionsContext);
}
