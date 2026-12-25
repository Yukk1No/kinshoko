import { useCallback, useMemo, useRef } from "react";
import type { ArtistOptions } from "../bindings/ArtistOptions";
import type { DesiredArtist } from "../bindings/DesiredArtist";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionPreview } from "../bindings/SubscriptionPreview";
import { CommandFailure, isErrorCode } from "../ipc";
import { invalidateLocalSubscriptions, removeLocalSubscription } from "../subscriptions/subscriptionListMirror";
import {
  acceptArtistDirectory,
  artistDirectoryKey,
  artistDirectoryStamp,
  currentArtistDirectory,
  type ArtistDirectory,
  type ArtistDirectoryStamp,
} from "../state/artistDirectory";
import { useSubscriptionPreviews } from "../subscriptions/subscriptionPreviewsMirror";
import { normalizePixivArtistId, pixivArtistKey, samePixivArtistId } from "../subscriptions/pixivArtistId";
import type { ApplyLibraryWrites, LibraryWrite } from "./libraryWrites";
import { usePendingKeyAction } from "./usePendingKeyAction";
import type { Subscriptions } from "./useSubscriptions";

export type DirectoryArtistHead = { userId: string; name: string };

type RestoreArtist = { row: DirectoryArtistHead; subscription: Subscription };
type SubscribeTarget = DirectoryArtistHead & { like?: Subscription | null };

const NO_PREVIEWS: ReadonlyMap<string, SubscriptionPreview> = new Map();

const artistKey = (userId: string) => normalizePixivArtistId(userId) ?? userId;

export function isLoginExpiredError(error: unknown): boolean {
  if (!isErrorCode(error, "subscriptionSource")) return false;
  const source = error instanceof CommandFailure ? error.error : error;
  return (source as { reason?: { code?: unknown } }).reason?.code === "loginExpired";
}

/** 这次事务确实新建了这位画师的订阅；`existing` 是别窗先到的同意图写入，不能进本窗撤销闭包。 */
function insertedByThisWrite(receipt: { writes: { userId: string; outcome: string }[] }, userId: string): boolean {
  const wanted = artistKey(userId);
  return receipt.writes.some((write) => write.outcome === "inserted" && artistKey(write.userId) === wanted);
}

/**
 * 画师订阅的统一写入口（#970）：画师目录卡、卷首与批量动作都走 `artist_subscriptions_set`，后端在一个事务里
 * 改完一批并回目录快照。登录失效时新接口被拒绝；本地退订按契约退回旧的 `subscription_remove`，其他写入不绕过。
 */
export function useArtistDirectoryControl(directory: ArtistDirectory, subs: Subscriptions) {
  const { t, pendingKeys, run: mark, fail, noLibrary, undoToast } = usePendingKeyAction();
  // 登录失效时统一目录命令会被后端拒绝；本机订阅名单仍能读，用它在没有目录快照时撑起名录与速切托盘。
  // 这些行不写回目录镜像：它们不是后端目录事实，本地订阅镜像删掉一条后这里跟着少一行。
  const expired = !directory.value && isLoginExpiredError(directory.error);
  // 收图概况只给这些行补数量与末次时间：目录读得到、或名单里没有画师时不读。
  const expiredIds = expired
    ? (subs.list ?? []).flatMap((s) => (s.target.kind === "pixivArtist" ? [s.id] : [])).join(",") || null
    : null;
  const previews = useSubscriptionPreviews(subs.safe, expiredIds, subs.received, subs.moves).value ?? NO_PREVIEWS;
  const expiredLocalRows = useMemo<DirectoryArtist[] | null>(() => {
    if (!expired || !subs.list) return null;
    return subs.list.flatMap((subscription) => {
      if (subscription.target.kind !== "pixivArtist") return [];
      const preview = previews.get(subscription.id);
      return [
        {
          userId: subscription.target.userId,
          name: subscription.name,
          avatar: null,
          follow: "unknown" as const,
          followSeenAt: null,
          subscription,
          received: preview?.received ?? 0,
          lastReceivedAt: preview?.lastReceivedAt ?? null,
          previewWorks: [],
        },
      ];
    });
  }, [expired, subs.list, previews]);
  const localById = useMemo(
    () => new Map((subs.list ?? []).map((subscription) => [subscription.id, subscription])),
    [subs.list],
  );
  const localByArtist = useMemo(
    () =>
      new Map(
        (subs.list ?? []).flatMap((subscription) =>
          subscription.target.kind === "pixivArtist"
            ? [[artistKey(subscription.target.userId), subscription] as const]
            : [],
        ),
      ),
    [subs.list],
  );
  const snapshotRows = directory.value?.rows ?? expiredLocalRows;
  // 目录行里的 subscription 只是读取那一刻的投影；本机订阅名单才是这份记录的真相。登录失效后目录推送停了，
  // 改库、改收取范围与本机增删仍要立刻反映到卡片、筛选与下一次写入的 expected 上。
  const rows = useMemo(() => {
    if (!snapshotRows || !subs.list) return snapshotRows;
    let changed = false;
    const reconciled = snapshotRows
      .flatMap((row) => {
        const local =
          (row.subscription ? localById.get(row.subscription.id) : undefined) ??
          localByArtist.get(artistKey(row.userId)) ??
          null;
        if (!local && row.follow === "none") {
          changed = true;
          return null;
        }
        if (local === row.subscription) return row;
        changed = true;
        const anotherRecord = !!(row.subscription && local && row.subscription.id !== local.id);
        return {
          ...row,
          subscription: local,
          received: anotherRecord ? 0 : row.received,
          lastReceivedAt: anotherRecord ? null : row.lastReceivedAt,
        };
      })
      .filter((row): row is DirectoryArtist => row !== null);
    return changed ? reconciled : snapshotRows;
  }, [snapshotRows, subs.list, localById, localByArtist]);
  const byId = useMemo(() => new Map((rows ?? []).map((row) => [artistKey(row.userId), row])), [rows]);
  /** 晚些才点的撤销不看闭包里的旧目录：写入前按那时已经 reconcile 的目录跳过订回来的画师。 */
  const latestById = useRef(byId);
  latestById.current = byId;

  // 登录失效时的本地退订兜底走旧命令：统一目录读不了，但本机订阅记录已经删掉；按同一事实改写手里的目录快照。
  const acceptLocalUnsubscribe = useCallback(
    (userIds: readonly string[], sent: ArtistDirectoryStamp) => {
      const base = directory.value;
      if (!base) return;
      const key = artistDirectoryKey(base.context.ownerUserId, base.context.safeMode);
      const current = currentArtistDirectory(key) ?? base;
      const removed = new Set(userIds.map((userId) => artistKey(userId)));
      acceptArtistDirectory(
        key,
        {
          ...current,
          rows: current.rows.flatMap((row) => {
            if (!removed.has(artistKey(row.userId))) return [row];
            return row.follow === "none" ? [] : [{ ...row, subscription: null }];
          }),
        },
        sent,
      );
    },
    [directory.value],
  );

  const optionsFor = useCallback(
    (who: DirectoryArtistHead, like?: Subscription | null, libraryId?: string | null): ArtistOptions | null => {
      const library = libraryId ?? like?.libraryId ?? subs.libraryFor("pixivArtist");
      if (!library) return null;
      return {
        name: who.name,
        libraryId: library,
        includeExplicit: like?.includeExplicit ?? true,
        includeManga: like?.includeManga ?? false,
        backlog: { kind: "newOnly" },
      };
    },
    [subs],
  );

  /** 退订一批已经精确捕获的订阅：撤销晚些才点也用写入返回的那一条，不按画师重新读最新记录。 */
  const unsubscribeCaptured = useCallback(
    async (captured: readonly RestoreArtist[]): Promise<boolean> => {
      if (!captured.length) return true;
      const keys = captured.map(({ row }) => pixivArtistKey(row.userId));
      const done = await mark(captured.length > 1 ? ["bulk", ...keys] : keys, async () => {
        const sent = artistDirectoryStamp();
        try {
          await directory.setSubscriptions(
            captured.map(({ row, subscription }) => ({
              userId: row.userId,
              expected: subscription,
              subscription: null,
            })),
          );
          return true;
        } catch (error) {
          if (!isLoginExpiredError(error)) {
            fail(error, "browse.unsubscribeFailed");
            return false;
          }
          const removed: string[] = [];
          try {
            for (const { row, subscription } of captured) {
              await removeLocalSubscription(subscription);
              removed.push(row.userId);
            }
            acceptLocalUnsubscribe(removed, sent);
            return true;
          } catch (fallbackError) {
            // CAS 拒收说明别窗改过或删过：先重读本机名单 reconcile，已经安全删掉的仍从手里的目录快照拿掉。
            invalidateLocalSubscriptions();
            if (removed.length) acceptLocalUnsubscribe(removed, sent);
            fail(fallbackError, "browse.unsubscribeFailed");
            return false;
          }
        }
      });
      return done === true;
    },
    [acceptLocalUnsubscribe, directory, fail, mark],
  );

  /** 订阅一位或一批画师：每行按此刻目录跳过已订阅的，其余合成一次目录事务；批量写额外占住 `bulk` 锁。 */
  const subscribeRows = useCallback(
    async (
      targets: readonly SubscribeTarget[],
      {
        notify = false,
        libraryId = null,
        like = null,
        bulk = false,
        createLibrary = true,
      }: {
        notify?: boolean;
        libraryId?: string | null;
        like?: Subscription | null;
        bulk?: boolean;
        createLibrary?: boolean;
      } = {},
    ): Promise<boolean> => {
      if (!subs.ready) return false;
      const desired: DesiredArtist[] = [];
      const waiting: SubscribeTarget[] = [];
      for (const row of targets) {
        const current = latestById.current.get(artistKey(row.userId));
        if (current?.subscription) continue;
        const subscription = optionsFor(row, row.like ?? like, libraryId);
        if (!subscription) {
          noLibrary(createLibrary ? subs.openLibraryCreate : undefined);
          return false;
        }
        desired.push({ userId: row.userId, expected: current?.subscription ?? null, subscription });
        waiting.push(row);
      }
      if (!desired.length) return true;
      const keys = waiting.map((row) => pixivArtistKey(row.userId));
      let created: RestoreArtist[] = [];
      const done = await mark(bulk ? ["bulk", ...keys] : keys, async () => {
        try {
          const receipt = await directory.setSubscriptions(desired);
          created = waiting.flatMap((row) => {
            if (!insertedByThisWrite(receipt, row.userId)) return [];
            const subscription = receipt.snapshot.rows.find((candidate) =>
              samePixivArtistId(candidate.userId, row.userId),
            )?.subscription;
            return subscription ? [{ row, subscription }] : [];
          });
          return true;
        } catch (error) {
          fail(error, "browse.subscribeFailed");
          return false;
        }
      });
      if (done && notify) {
        const first = waiting[0];
        undoToast(
          waiting.length === 1
            ? t("browse.subscribedArtist", { name: first.name })
            : t("browse.subscribedMany", { count: waiting.length }),
          created.length ? () => void unsubscribeCaptured(created) : undefined,
        );
      }
      return done === true;
    },
    [
      directory,
      fail,
      mark,
      noLibrary,
      optionsFor,
      subs.openLibraryCreate,
      subs.ready,
      t,
      undoToast,
      unsubscribeCaptured,
    ],
  );

  const unsubscribeArtist = useCallback(
    async (userId: string, { notify = false }: { notify?: boolean } = {}): Promise<boolean> => {
      const id = artistKey(userId);
      const row = byId.get(id);
      const subscription = row?.subscription ?? subs.artist(userId) ?? null;
      if (!subscription) return true;
      const name = row?.name ?? subscription.name;
      const done = await unsubscribeCaptured([{ row: { userId, name }, subscription }]);
      if (done && notify) {
        undoToast(
          t("browse.unsubscribedArtist", { name }),
          () => void subscribeRowsRef.current([{ userId, name }], { like: subscription }),
        );
      }
      return done;
    },
    [byId, subs, t, undoToast, unsubscribeCaptured],
  );
  const subscribeRowsRef = useRef(subscribeRows);
  subscribeRowsRef.current = subscribeRows;

  /** 批量退订的撤销：每位的收取范围各自按退订前恢复，但仍合成一次目录写入。 */
  const resubscribeMany = useCallback(
    (restore: readonly RestoreArtist[]) =>
      subscribeRows(
        restore.flatMap(({ row, subscription: like }) => {
          const current = latestById.current.get(artistKey(row.userId));
          return current?.subscription ? [] : [{ ...(current ?? row), like }];
        }),
        { bulk: true, createLibrary: false },
      ),
    [subscribeRows],
  );

  const unsubscribeMany = useCallback(
    async (targets: readonly DirectoryArtist[], { notify = true }: { notify?: boolean } = {}): Promise<boolean> => {
      const restore = targets.flatMap((row) => (row.subscription ? [{ row, subscription: row.subscription }] : []));
      if (!restore.length) return true;
      const done = await unsubscribeCaptured(restore);
      if (done && notify) {
        undoToast(t("browse.unsubscribedMany", { count: restore.length }), () => void resubscribeMany(restore));
      }
      return done;
    },
    [resubscribeMany, t, undoToast, unsubscribeCaptured],
  );

  /** 目录里批量改库的写入：先按每条捕获的订阅做 CAS；撤销时 `to` 可以逐条不同，仍是一次目录事务。
   * 登录失效时统一写被后端拒绝，退回本机订阅记录的同一个 CAS 事务，不覆盖别窗改动。 */
  const writeLibraryThroughDirectory = useCallback(
    async (writes: LibraryWrite[], apply: ApplyLibraryWrites) => {
      const artists = writes.flatMap((write) =>
        write.subscription.target.kind === "pixivArtist" ? [{ write, userId: write.subscription.target.userId }] : [],
      );
      const others = writes.filter((write) => write.subscription.target.kind !== "pixivArtist");
      if (artists.length) {
        const desired: DesiredArtist[] = artists.map(({ write, userId }) => ({
          userId,
          expected: write.subscription,
          subscription: {
            name: write.subscription.name,
            libraryId: write.to,
            includeExplicit: write.subscription.includeExplicit,
            includeManga: write.subscription.includeManga,
            backlog: write.subscription.backlog,
          },
        }));
        try {
          await directory.setSubscriptions(desired);
        } catch (error) {
          if (!isLoginExpiredError(error)) throw error;
          try {
            await apply(artists.map(({ write }) => write));
          } catch (fallbackError) {
            invalidateLocalSubscriptions();
            throw fallbackError;
          }
        }
      }
      if (others.length) await apply(others);
    },
    [directory],
  );

  const setLibraryMany = useCallback(
    (targets: readonly DirectoryArtist[], libraryId: string, newName?: string) => {
      const subscriptions = targets.flatMap((row) => (row.subscription ? [row.subscription] : []));
      return subs.setLibrary(subscriptions, libraryId, newName, writeLibraryThroughDirectory);
    },
    [subs, writeLibraryThroughDirectory],
  );

  const pending = useCallback((key: string) => pendingKeys.has(key) || pendingKeys.has("bulk"), [pendingKeys]);

  return useMemo(
    () => ({
      directory,
      rows,
      byId,
      subscribeRows,
      unsubscribeArtist,
      unsubscribeMany,
      setLibraryMany,
      pending,
      ready: subs.ready,
      busy: pendingKeys.size > 0,
    }),
    [
      directory,
      rows,
      byId,
      subscribeRows,
      unsubscribeArtist,
      unsubscribeMany,
      setLibraryMany,
      pending,
      subs.ready,
      pendingKeys.size,
    ],
  );
}

export type ArtistDirectoryControl = ReturnType<typeof useArtistDirectoryControl>;
