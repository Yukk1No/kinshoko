import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ArtistOptions } from "../bindings/ArtistOptions";
import type { DesiredArtist } from "../bindings/DesiredArtist";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { CommandFailure, errorText, isErrorCode } from "../ipc";
import { removeLocalSubscription } from "../subscriptions/subscriptionListMirror";
import { useOptionalToast } from "../ui/Toast";
import {
  acceptArtistDirectory,
  artistDirectoryKey,
  artistDirectoryStamp,
  currentArtistDirectory,
  type ArtistDirectory,
  type ArtistDirectoryStamp,
} from "../ipc/useArtistDirectory";
import type { Subscriptions } from "./useSubscriptions";

export type DirectoryArtistHead = { userId: string; name: string };

type RestoreArtist = { row: DirectoryArtistHead; subscription: Subscription };

export function isLoginExpiredError(error: unknown): boolean {
  if (!isErrorCode(error, "subscriptionSource")) return false;
  const source = error instanceof CommandFailure ? error.error : error;
  return (source as { reason?: { code?: unknown } }).reason?.code === "loginExpired";
}

function desiredOf(row: DirectoryArtist, subscription: ArtistOptions | null): DesiredArtist {
  return { userId: row.userId, expected: row.subscription, subscription };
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
          subscription.target.kind === "pixivArtist" ? [[subscription.target.userId, subscription] as const] : [],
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
    const reconciled = snapshotRows.map((row) => {
      const local =
        (row.subscription ? localById.get(row.subscription.id) : undefined) ?? localByArtist.get(row.userId) ?? null;
      if (local === row.subscription) return row;
      changed = true;
      const anotherRecord = !!(row.subscription && local && row.subscription.id !== local.id);
      return {
        ...row,
        subscription: local,
        received: anotherRecord ? 0 : row.received,
        lastReceivedAt: anotherRecord ? null : row.lastReceivedAt,
      };
    });
    return changed ? reconciled : snapshotRows;
  }, [snapshotRows, subs.list, localById, localByArtist]);
  const byId = useMemo(() => new Map((rows ?? []).map((row) => [row.userId, row])), [rows]);
  /** 轻提示上的“撤销”晚些才点：按那时的目录决定哪些还要反向写、expected 是什么。 */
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
      const removed = new Set(userIds);
      acceptArtistDirectory(
        key,
        {
          ...current,
          rows: current.rows.map((row) => (removed.has(row.userId) ? { ...row, subscription: null } : row)),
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

  const subscribeArtist = useCallback(
    async (
      who: DirectoryArtistHead,
      like?: Subscription | null,
      { notify = false, libraryId = null }: { notify?: boolean; libraryId?: string | null } = {},
    ): Promise<boolean> => {
      if (!subs.ready) return false;
      const row = byId.get(who.userId);
      if (row?.subscription) return true;
      const subscription = optionsFor(who, like, libraryId);
      if (!subscription) {
        toast?.show({ title: t("browse.noLibrary"), tone: "info", timeout: 0 });
        return false;
      }
      const key = `artist:${who.userId}`;
      const done = await mark([key], async () => {
        try {
          await directory.setSubscriptions([{ userId: who.userId, expected: row?.subscription ?? null, subscription }]);
          return true;
        } catch (error) {
          fail(error, "browse.subscribeFailed");
          return false;
        }
      });
      if (done && notify) {
        toast?.show({
          title: t("browse.subscribedArtist", { name: who.name }),
          action: { label: t("browse.undo"), onClick: () => void unsubscribeArtistRef.current(who.userId) },
        });
      }
      return done === true;
    },
    [byId, directory, fail, mark, optionsFor, subs.ready, t, toast],
  );

  const unsubscribeArtist = useCallback(
    async (userId: string, { notify = false }: { notify?: boolean } = {}): Promise<boolean> => {
      const row = byId.get(userId);
      const subscription = row?.subscription ?? subs.artist(userId) ?? null;
      if (!subscription) return true;
      const key = `artist:${userId}`;
      const done = await mark([key], async () => {
        const sent = artistDirectoryStamp();
        try {
          await directory.setSubscriptions([{ userId, expected: subscription, subscription: null }]);
          return true;
        } catch (error) {
          if (isLoginExpiredError(error)) {
            try {
              await removeLocalSubscription(subscription);
              acceptLocalUnsubscribe([userId], sent);
              return true;
            } catch (fallbackError) {
              fail(fallbackError, "browse.unsubscribeFailed");
              return false;
            }
          }
          fail(error, "browse.unsubscribeFailed");
          return false;
        }
      });
      if (done && notify) {
        const name = row?.name ?? subscription.name;
        toast?.show({
          title: t("browse.unsubscribedArtist", { name }),
          action: {
            label: t("browse.undo"),
            onClick: () => void subscribeArtistRef.current({ userId, name }, subscription),
          },
        });
      }
      return done === true;
    },
    [byId, directory, fail, mark, subs, t, toast, acceptLocalUnsubscribe],
  );
  const unsubscribeArtistRef = useRef(unsubscribeArtist);
  unsubscribeArtistRef.current = unsubscribeArtist;
  const subscribeArtistRef = useRef(subscribeArtist);
  subscribeArtistRef.current = subscribeArtist;

  /** 批量退订的撤销：每位的收取范围各自按退订前恢复，但仍合成一次目录写入。 */
  const resubscribeMany = useCallback(
    async (restore: readonly RestoreArtist[]): Promise<boolean> => {
      const desired: DesiredArtist[] = [];
      const keys: string[] = [];
      for (const { row, subscription: like } of restore) {
        const current = latestRows.current?.find((candidate) => candidate.userId === row.userId);
        if (current?.subscription) continue;
        const head = current ?? row;
        const subscription = optionsFor(head, like, like.libraryId);
        if (!subscription) {
          toast?.show({ title: t("browse.noLibrary"), tone: "info", timeout: 0 });
          return false;
        }
        desired.push({ userId: row.userId, expected: current?.subscription ?? null, subscription });
        keys.push(`artist:${row.userId}`);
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
      const keys = waiting.map((row) => `artist:${row.userId}`);
      const done = await mark(["bulk", ...keys], async () => {
        try {
          await directory.setSubscriptions(desired);
          return true;
        } catch (error) {
          fail(error, "browse.subscribeFailed");
          return false;
        }
      });
      if (done) {
        const first = waiting[0];
        toast?.show({
          title:
            waiting.length === 1
              ? t("browse.subscribedArtist", { name: first.name })
              : t("browse.subscribedMany", { count: waiting.length }),
          action: {
            label: t("browse.undo"),
            onClick: () => {
              const current = waiting
                .map((row) => latestRows.current?.find((candidate) => candidate.userId === row.userId))
                .filter((row): row is DirectoryArtist => !!row);
              void unsubscribeManyRef.current(current, { notify: false });
            },
          },
        });
      }
      return done === true;
    },
    [directory, fail, mark, optionsFor, subs.ready, t, toast],
  );

  const unsubscribeMany = useCallback(
    async (targets: readonly DirectoryArtist[], { notify = true }: { notify?: boolean } = {}): Promise<boolean> => {
      const subscribed = targets.filter((row) => row.subscription);
      if (!subscribed.length) return true;
      const keys = subscribed.map((row) => `artist:${row.userId}`);
      const done = await mark(["bulk", ...keys], async () => {
        const sent = artistDirectoryStamp();
        try {
          await directory.setSubscriptions(subscribed.map((row) => desiredOf(row, null)));
          return true;
        } catch (error) {
          if (!isLoginExpiredError(error)) {
            fail(error, "browse.unsubscribeFailed");
            return false;
          }
          const removed: string[] = [];
          try {
            for (const row of subscribed) {
              if (!row.subscription) continue;
              await removeLocalSubscription(row.subscription);
              removed.push(row.userId);
            }
            acceptLocalUnsubscribe(removed, sent);
            return true;
          } catch (fallbackError) {
            // 已经删掉的本机订阅不能因后面一条失败而留在目录快照里；否则重试时记录已不在，也没有目录推送能纠正。
            if (removed.length) acceptLocalUnsubscribe(removed, sent);
            fail(fallbackError, "browse.unsubscribeFailed");
            return false;
          }
        }
      });
      if (done && notify) {
        const restore = subscribed.map((row) => ({ row, subscription: row.subscription! }));
        toast?.show({
          title: t("browse.unsubscribedMany", { count: restore.length }),
          action: {
            label: t("browse.undo"),
            onClick: () => void resubscribeMany(restore),
          },
        });
      }
      return done === true;
    },
    [directory, fail, mark, resubscribeMany, t, toast, acceptLocalUnsubscribe],
  );
  const unsubscribeManyRef = useRef(unsubscribeMany);
  unsubscribeManyRef.current = unsubscribeMany;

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
      pending,
      subs.ready,
      pendingKeys.size,
    ],
  );
}

export type ArtistDirectoryControl = ReturnType<typeof useArtistDirectoryControl>;
