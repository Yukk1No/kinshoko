import { useCallback, useMemo, useRef } from "react";
import type { ArtistOptions } from "../bindings/ArtistOptions";
import type { DesiredArtist } from "../bindings/DesiredArtist";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionPreview } from "../bindings/SubscriptionPreview";
import { commandErrorOf } from "../ipc";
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
import { normalizePixivArtistId, pixivArtistKey } from "../subscriptions/pixivArtistId";
import { insertedArtists, removedArtists } from "./artistWriteReceipt";
import type { ApplyLibraryWrites, LibraryWrite } from "./libraryWrites";
import { usePendingKeyAction } from "./usePendingKeyAction";
import type { Subscriptions } from "./useSubscriptions";

export type DirectoryArtistHead = { userId: string; name: string };

type RestoreArtist = { row: DirectoryArtistHead; subscription: Subscription };
type SubscribeTarget = DirectoryArtistHead & { like?: Subscription | null };

const NO_PREVIEWS: ReadonlyMap<string, SubscriptionPreview> = new Map();

const artistKey = (userId: string) => normalizePixivArtistId(userId) ?? userId;

export function isLoginExpiredError(error: unknown): boolean {
  return commandErrorOf(error, "subscriptionSource")?.reason.code === "loginExpired";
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
  const { localById, localByArtist } = useMemo(() => {
    const localById = new Map<string, Subscription>();
    const localByArtist = new Map<string, Subscription>();
    for (const entry of subs.list ?? []) {
      localById.set(entry.id, entry);
      if (entry.target.kind === "pixivArtist") localByArtist.set(artistKey(entry.target.userId), entry);
    }
    return { localById, localByArtist };
  }, [subs.list]);
  const snapshotRows = directory.value?.rows ?? expiredLocalRows;
  // 目录行里的 subscription 只是读取那一刻的投影；本机订阅名单才是这份记录的真相。登录失效后目录推送停了，
  // 改库、改收取范围与本机增删仍要立刻反映到卡片、筛选与下一次写入的 expected 上。
  const rows = useMemo(() => {
    if (!snapshotRows || !subs.list) return snapshotRows;
    let changed = false;
    const reconciled: DirectoryArtist[] = [];
    for (const row of snapshotRows) {
      const local =
        (row.subscription ? localById.get(row.subscription.id) : undefined) ??
        localByArtist.get(artistKey(row.userId)) ??
        null;
      if (!local && row.follow === "none") {
        changed = true;
        continue;
      }
      if (local === row.subscription) {
        reconciled.push(row);
        continue;
      }
      changed = true;
      const anotherRecord = !!(row.subscription && local && row.subscription.id !== local.id);
      reconciled.push({
        ...row,
        subscription: local,
        received: anotherRecord ? 0 : row.received,
        lastReceivedAt: anotherRecord ? null : row.lastReceivedAt,
      });
    }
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

  // 目录镜像按代次一起接收目录和本机名单。只有登录失效时，退订与改库允许本机 CAS。
  const writeArtists = useCallback(
    async (desired: DesiredArtist[], local?: () => Promise<void>) => {
      try {
        return await directory.setSubscriptions(desired);
      } catch (error) {
        if (!local || !isLoginExpiredError(error)) throw error;
        try {
          await local();
          return null;
        } catch (fallbackError) {
          invalidateLocalSubscriptions();
          throw fallbackError;
        }
      }
    },
    [directory.setSubscriptions],
  );

  const subscribeArtist = useCallback(
    async ({ userId }: DirectoryArtistHead, subscription: ArtistOptions) => {
      await writeArtists([{ userId, expected: null, subscription }]);
    },
    [writeArtists],
  );

  /** 退订一批已经精确捕获的订阅：撤销晚些才点也用写入返回的那一条，不按画师重新读最新记录。 */
  const unsubscribeCaptured = useCallback(
    async (captured: readonly RestoreArtist[]): Promise<readonly RestoreArtist[] | null> => {
      if (!captured.length) return [];
      const keys = captured.map(({ row }) => pixivArtistKey(row.userId));
      return mark(captured.length > 1 ? ["bulk", ...keys] : keys, async () => {
        const sent = artistDirectoryStamp();
        try {
          const desired = captured.map(({ row, subscription }) => ({
            userId: row.userId,
            expected: subscription,
            subscription: null,
          }));
          const receipt = await writeArtists(desired, async () => {
            const removed: string[] = [];
            try {
              for (const { row, subscription } of captured) {
                await removeLocalSubscription(subscription);
                removed.push(row.userId);
              }
            } finally {
              // 后续 CAS 失败时也只投影已删掉的部分。
              if (removed.length) acceptLocalUnsubscribe(removed, sent);
            }
          });
          return receipt ? removedArtists(receipt, captured) : captured;
        } catch (error) {
          fail(error, "browse.unsubscribeFailed");
          return null;
        }
      });
    },
    [acceptLocalUnsubscribe, writeArtists, fail, mark],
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
      const created = await mark(bulk ? ["bulk", ...keys] : keys, async () => {
        try {
          const receipt = await writeArtists(desired);
          return receipt && insertedArtists(receipt, waiting);
        } catch (error) {
          fail(error, "browse.subscribeFailed");
          return null;
        }
      });
      if (created && notify) {
        const first = waiting[0];
        undoToast(
          waiting.length === 1
            ? t("browse.subscribedArtist", { name: first.name })
            : t("browse.subscribedMany", { count: waiting.length }),
          created.length ? () => void unsubscribeCaptured(created) : undefined,
        );
      }
      return created !== null;
    },
    [
      writeArtists,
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
      const removed = await unsubscribeCaptured([{ row: { userId, name }, subscription }]);
      if (removed?.length && notify) {
        undoToast(
          t("browse.unsubscribedArtist", { name }),
          () => void subscribeRowsRef.current([{ userId, name }], { like: subscription }),
        );
      }
      return removed !== null;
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
      const removed = await unsubscribeCaptured(restore);
      if (removed?.length && notify) {
        undoToast(t("browse.unsubscribedMany", { count: removed.length }), () => void resubscribeMany(removed));
      }
      return removed !== null;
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
        await writeArtists(desired, () => apply(artists.map(({ write }) => write)));
      }
      if (others.length) await apply(others);
    },
    [writeArtists],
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
      localByArtist,
      subscribeArtist,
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
      localByArtist,
      subscribeArtist,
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
