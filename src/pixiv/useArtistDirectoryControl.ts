import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ArtistOptions } from "../bindings/ArtistOptions";
import type { DesiredArtist } from "../bindings/DesiredArtist";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { CommandFailure, errorText, isErrorCode } from "../ipc";
import { invalidateLocalSubscriptions, removeLocalSubscription } from "../subscriptions/subscriptionListMirror";
import { useOptionalToast } from "../ui/Toast";
import {
  acceptArtistDirectory,
  artistDirectoryKey,
  artistDirectoryStamp,
  currentArtistDirectory,
  type ArtistDirectory,
  type ArtistDirectoryStamp,
} from "../ipc/useArtistDirectory";
import { normalizePixivArtistId, pixivArtistKey, samePixivArtistId } from "../subscriptions/pixivArtistId";
import type { ApplyLibraryWrites, LibraryWrite } from "./libraryWrites";
import type { Subscriptions } from "./useSubscriptions";

export type DirectoryArtistHead = { userId: string; name: string };

type RestoreArtist = { row: DirectoryArtistHead; subscription: Subscription };

export function isLoginExpiredError(error: unknown): boolean {
  if (!isErrorCode(error, "subscriptionSource")) return false;
  const source = error instanceof CommandFailure ? error.error : error;
  return (source as { reason?: { code?: unknown } }).reason?.code === "loginExpired";
}

/** 这次事务确实新建了这位画师的订阅；`existing` 是别窗先到的同意图写入，不能进本窗撤销闭包。 */
function insertedByThisWrite(receipt: { writes: { userId: string; outcome: string }[] }, userId: string): boolean {
  const wanted = normalizePixivArtistId(userId) ?? userId;
  return receipt.writes.some(
    (write) => write.outcome === "inserted" && (normalizePixivArtistId(write.userId) ?? write.userId) === wanted,
  );
}

/**
 * 画师订阅的统一写入口（#970）：画师目录卡、卷首与批量动作都走 `artist_subscriptions_set`，后端在一个事务里
 * 改完一批并回目录快照。登录失效时新接口被拒绝；本地退订按契约退回旧的 `subscription_remove`，其他写入不绕过。
 */
export function useArtistDirectoryControl(directory: ArtistDirectory, subs: Subscriptions) {
  const { t } = useTranslation("subscriptions");
  const toast = useOptionalToast();
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(new Set());
  const writing = useRef(new Set<string>());
  // 登录失效时统一目录命令会被后端拒绝；本机订阅名单仍能读，用它在没有目录快照时撑起名录与速切托盘。
  // 这些行不写回目录镜像：它们不是后端目录事实，本地订阅镜像删掉一条后这里跟着少一行。
  const expiredLocalRows = useMemo<DirectoryArtist[] | null>(() => {
    if (directory.value || !isLoginExpiredError(directory.error)) return null;
    if (!subs.list) return null;
    return subs.list.flatMap((subscription) => {
      if (subscription.target.kind !== "pixivArtist") return [];
      const preview = subs.previews.get(subscription.id);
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
  }, [directory.value, directory.error, subs.list, subs.previews]);
  const localById = useMemo(
    () => new Map((subs.list ?? []).map((subscription) => [subscription.id, subscription])),
    [subs.list],
  );
  const localByArtist = useMemo(
    () =>
      new Map(
        (subs.list ?? []).flatMap((subscription) =>
          subscription.target.kind === "pixivArtist"
            ? [
                [
                  normalizePixivArtistId(subscription.target.userId) ?? subscription.target.userId,
                  subscription,
                ] as const,
              ]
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
          localByArtist.get(normalizePixivArtistId(row.userId) ?? row.userId) ??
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
  const byId = useMemo(
    () => new Map((rows ?? []).map((row) => [normalizePixivArtistId(row.userId) ?? row.userId, row])),
    [rows],
  );
  /** 批量退订的“撤销”晚些才点：重新订阅前按那时的目录跳过已经订回来的画师。 */
  const latestRows = useRef(rows);
  latestRows.current = rows;

  const mark = useCallback(async <T>(keys: string[], run: () => Promise<T>): Promise<T | null> => {
    if (keys.some((key) => writing.current.has(key))) return null;
    for (const key of keys) writing.current.add(key);
    setPendingKeys(new Set(writing.current));
    try {
      return await run();
    } finally {
      for (const key of keys) writing.current.delete(key);
      setPendingKeys(new Set(writing.current));
    }
  }, []);

  // 登录失效时的本地退订兜底走旧命令：统一目录读不了，但本机订阅记录已经删掉；按同一事实改写手里的目录快照。
  const acceptLocalUnsubscribe = useCallback(
    (userIds: readonly string[], sent: ArtistDirectoryStamp) => {
      const base = directory.value;
      if (!base) return;
      const key = artistDirectoryKey(base.context.ownerUserId, base.context.safeMode);
      const current = currentArtistDirectory(key) ?? base;
      const removed = new Set(userIds.map((userId) => normalizePixivArtistId(userId) ?? userId));
      acceptArtistDirectory(
        key,
        {
          ...current,
          rows: current.rows.flatMap((row) => {
            if (!removed.has(normalizePixivArtistId(row.userId) ?? row.userId)) return [row];
            return row.follow === "none" ? [] : [{ ...row, subscription: null }];
          }),
        },
        sent,
      );
    },
    [directory.value],
  );

  const fail = useCallback(
    (error: unknown, key: "browse.subscribeFailed" | "browse.unsubscribeFailed") => {
      toast?.error(t(key, { error: errorText(error) }));
    },
    [t, toast],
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

  const subscribeArtist = useCallback(
    async (
      who: DirectoryArtistHead,
      like?: Subscription | null,
      { notify = false, libraryId = null }: { notify?: boolean; libraryId?: string | null } = {},
    ): Promise<boolean> => {
      if (!subs.ready) return false;
      const id = normalizePixivArtistId(who.userId) ?? who.userId;
      const row = byId.get(id);
      if (row?.subscription) return true;
      const subscription = optionsFor(who, like, libraryId);
      if (!subscription) {
        toast?.show({
          title: t("browse.noLibrary"),
          tone: "info",
          timeout: 0,
          action: { label: t("browse.newLibrary"), onClick: subs.openLibraryCreate },
        });
        return false;
      }
      let created: Subscription | null = null;
      const done = await mark([pixivArtistKey(who.userId)], async () => {
        try {
          const receipt = await directory.setSubscriptions([
            { userId: who.userId, expected: row?.subscription ?? null, subscription },
          ]);
          created = insertedByThisWrite(receipt, who.userId)
            ? (receipt.snapshot.rows.find((candidate) => samePixivArtistId(candidate.userId, who.userId))
                ?.subscription ?? null)
            : null;
          return true;
        } catch (error) {
          fail(error, "browse.subscribeFailed");
          return false;
        }
      });
      const written = created;
      if (done && notify) {
        toast?.show({
          title: t("browse.subscribedArtist", { name: who.name }),
          action: written
            ? {
                label: t("browse.undo"),
                onClick: () =>
                  void unsubscribeCaptured([{ row: { userId: who.userId, name: who.name }, subscription: written }]),
              }
            : undefined,
        });
      }
      return done === true;
    },
    [byId, directory, fail, mark, optionsFor, subs.openLibraryCreate, subs.ready, t, toast, unsubscribeCaptured],
  );

  const unsubscribeArtist = useCallback(
    async (userId: string, { notify = false }: { notify?: boolean } = {}): Promise<boolean> => {
      const id = normalizePixivArtistId(userId) ?? userId;
      const row = byId.get(id);
      const subscription = row?.subscription ?? subs.artist(userId) ?? null;
      if (!subscription) return true;
      const name = row?.name ?? subscription.name;
      const done = await unsubscribeCaptured([{ row: { userId, name }, subscription }]);
      if (done && notify) {
        toast?.show({
          title: t("browse.unsubscribedArtist", { name }),
          action: {
            label: t("browse.undo"),
            onClick: () => void subscribeArtistRef.current({ userId, name }, subscription),
          },
        });
      }
      return done;
    },
    [byId, subs, t, toast, unsubscribeCaptured],
  );
  const subscribeArtistRef = useRef(subscribeArtist);
  subscribeArtistRef.current = subscribeArtist;

  /** 批量退订的撤销：每位的收取范围各自按退订前恢复，但仍合成一次目录写入。 */
  const resubscribeMany = useCallback(
    async (restore: readonly RestoreArtist[]): Promise<boolean> => {
      const desired: DesiredArtist[] = [];
      const keys: string[] = [];
      for (const { row, subscription: like } of restore) {
        const current = latestRows.current?.find((candidate) => samePixivArtistId(candidate.userId, row.userId));
        if (current?.subscription) continue;
        const head = current ?? row;
        const subscription = optionsFor(head, like, like.libraryId);
        if (!subscription) {
          toast?.show({ title: t("browse.noLibrary"), tone: "info", timeout: 0 });
          return false;
        }
        desired.push({ userId: row.userId, expected: current?.subscription ?? null, subscription });
        keys.push(pixivArtistKey(row.userId));
      }
      if (!desired.length) return true;
      const done = await mark(["bulk", ...keys], async () => {
        try {
          await directory.setSubscriptions(desired);
          return true;
        } catch (error) {
          fail(error, "browse.subscribeFailed");
          return false;
        }
      });
      return done === true;
    },
    [directory, fail, mark, optionsFor, t, toast],
  );

  const subscribeMany = useCallback(
    async (targets: readonly DirectoryArtist[], libraryId?: string | null): Promise<boolean> => {
      if (!subs.ready) return false;
      const waiting = targets.filter((row) => !row.subscription);
      if (!waiting.length) return true;
      const desired: DesiredArtist[] = [];
      for (const row of waiting) {
        const subscription = optionsFor(row, null, libraryId);
        if (!subscription) {
          toast?.show({ title: t("browse.noLibrary"), tone: "info", timeout: 0 });
          return false;
        }
        desired.push({ userId: row.userId, expected: null, subscription });
      }
      const keys = waiting.map((row) => pixivArtistKey(row.userId));
      let created: RestoreArtist[] = [];
      const done = await mark(["bulk", ...keys], async () => {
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
      if (done) {
        const first = waiting[0];
        const written = created;
        toast?.show({
          title:
            waiting.length === 1
              ? t("browse.subscribedArtist", { name: first.name })
              : t("browse.subscribedMany", { count: waiting.length }),
          action: written.length
            ? {
                label: t("browse.undo"),
                onClick: () => void unsubscribeCaptured(written),
              }
            : undefined,
        });
      }
      return done === true;
    },
    [directory, fail, mark, optionsFor, subs.ready, t, toast, unsubscribeCaptured],
  );

  const unsubscribeMany = useCallback(
    async (targets: readonly DirectoryArtist[], { notify = true }: { notify?: boolean } = {}): Promise<boolean> => {
      const restore = targets.flatMap((row) => (row.subscription ? [{ row, subscription: row.subscription }] : []));
      if (!restore.length) return true;
      const done = await unsubscribeCaptured(restore);
      if (done && notify) {
        toast?.show({
          title: t("browse.unsubscribedMany", { count: restore.length }),
          action: {
            label: t("browse.undo"),
            onClick: () => void resubscribeMany(restore),
          },
        });
      }
      return done;
    },
    [resubscribeMany, t, toast, unsubscribeCaptured],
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
      subscribeArtist,
      unsubscribeArtist,
      subscribeMany,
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
      subscribeArtist,
      unsubscribeArtist,
      subscribeMany,
      unsubscribeMany,
      setLibraryMany,
      pending,
      subs.ready,
      pendingKeys.size,
    ],
  );
}

export type ArtistDirectoryControl = ReturnType<typeof useArtistDirectoryControl>;
