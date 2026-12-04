import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { ArtistSubscriptionsReceipt } from "../bindings/ArtistSubscriptionsReceipt";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";

export function row(userId: string): DirectoryArtist {
  return {
    userId,
    name: `A${userId}`,
    avatar: null,
    follow: "public",
    followSeenAt: null,
    subscription: null,
    received: 0,
    lastReceivedAt: null,
    previewWorks: [],
  };
}

export function snapshot(owner: string, revision: number, ids: string[], safeMode = false): ArtistDirectorySnapshot {
  return {
    context: { ownerUserId: owner, safeMode },
    revision,
    rows: ids.map(row),
    sync: { complete: true, lastFullSyncAt: 1, lastHeadCheckAt: 1, running: null, error: null },
  };
}

export const ids = (value: ArtistDirectorySnapshot | null) => value?.rows.map((r) => r.userId);

export function receipt(
  snapshot: ArtistDirectorySnapshot,
  subscriptions: Subscription[] = [],
): ArtistSubscriptionsReceipt {
  return { snapshot, subscriptions, writes: [] };
}

export function artistSubscription(id: string, userId: string): Subscription {
  return {
    id,
    target: { kind: "pixivArtist", userId },
    name: `A${userId}`,
    libraryId: "lib",
    includeExplicit: true,
    includeManga: false,
    backlog: { kind: "newOnly" },
    since: null,
    skipped: 0,
    createdAt: 0,
    lastCheckedAt: null,
    lastError: null,
    lastFailedAt: null,
  };
}

export const SYNC = { complete: true, lastFullSyncAt: 1, lastHeadCheckAt: 1, running: null, error: null };

/** 一个可以由测试决定什么时候回的请求。 */
export function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** 第一次读直接回 `initial`，之后每次读都等测试放行。 */
export function heldReads(initial: ArtistDirectorySnapshot) {
  const pending: ReturnType<typeof deferred<ArtistDirectorySnapshot>>[] = [];
  let reads = 0;
  return {
    read: () => {
      reads++;
      if (reads === 1) return initial;
      const next = deferred<ArtistDirectorySnapshot>();
      pending.push(next);
      return next.promise;
    },
    reads: () => reads,
    release: (value: ArtistDirectorySnapshot) => pending.shift()?.resolve(value),
  };
}
