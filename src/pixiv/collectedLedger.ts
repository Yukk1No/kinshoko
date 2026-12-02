import type { PixivWork } from "../bindings/PixivWork";
import type { Received } from "../bindings/Received";
import type { WorkPages } from "../bindings/WorkPages";
import { onWorkspaceChanged } from "../ipc";
import { createBackendMirror, type MirrorSnapshot, type Unlisten } from "../ipc/backendMirror";
import { subscriptionCollected } from "../ipc/pixivBrowse";
import { onSubscriptionStatus } from "../ipc/subscriptions";

/**
 * 订阅页的“已收”账本（#956）：后端 `subscription_collected` 的镜像，按订阅墙读回来的每一页作品各持有一个键。
 * 墙、详情面板、右键菜单与查看器都读这同一份已接受的快照；写入只让相交的页重读，不拿收图回执冒充账本。
 */

/** 一份读取的生命周期：还在读（含重读）、读失败且没有可用的旧结果、读好了。 */
export type Reading<T> = { kind: "pending" } | { kind: "failed"; error: unknown } | { kind: "ready"; value: T };

export type Ledger = ReadonlyMap<string, Received>;

/** 一页作品的键：作品 id 与页数，按墙上的先后。 */
export function batchKey(works: readonly PixivWork[]): string {
  return JSON.stringify(works.map((work) => [work.id, work.pageCount]));
}

const parsed = new Map<string, WorkPages[]>();

/** 键里的作品（同一个键只解析一次）。 */
export function batchWorks(key: string): readonly WorkPages[] {
  let works = parsed.get(key);
  if (!works) {
    works = (JSON.parse(key) as [string, number][]).map(([workId, pageCount]) => ({ workId, pageCount }));
    parsed.set(key, works);
  }
  return works;
}

export function batchHas(key: string, workIds: ReadonlySet<string>): boolean {
  return batchWorks(key).some((work) => workIds.has(work.workId));
}

/** 镜像快照译成一份读取：重读中的旧结果仍是 `pending`，但显示时照用 `snapshot.value`。 */
export function reading(snapshot: MirrorSnapshot<Ledger>): Reading<Ledger> {
  // 镜像在重读时保留上次的失败（`error`），读成了才清掉；这里重读中一律算 `pending`。
  if (snapshot.refreshing || (snapshot.value === null && snapshot.error === null)) return { kind: "pending" };
  if (snapshot.value === null) return { kind: "failed", error: snapshot.error };
  return { kind: "ready", value: snapshot.value };
}

function listenAll(starts: Promise<Unlisten>[]): Promise<Unlisten> {
  return Promise.allSettled(starts).then((results) => () => {
    for (const result of results) if (result.status === "fulfilled") result.value();
  });
}

export const collectedLedger = createBackendMirror<string, Ledger>({
  read: async (key) => {
    const rows = await subscriptionCollected([...batchWorks(key)]);
    return new Map(rows.map((row) => [row.workId, row]));
  },
  // 账本只由订阅的收图记录与登记表决定：图库里的图怎么变（整理、打标、回收站）都不改它，不听图库事件。
  // 搬移已收的图由写入方调 `invalidateCollected`。
  listen: (invalidate) => {
    let last: { checking: boolean; newCount: number } | null = null;
    return listenAll([
      // 登记表变了（新登记、改名、移除）：库名与“已移除”的计数都可能变。
      onWorkspaceChanged(() => invalidate()),
      // 自动订阅收完一轮：新收进的作品可能就在墙上。
      onSubscriptionStatus((status) => {
        const next = { checking: status.checking, newCount: status.newCount };
        const changed = last !== null && ((last.checking && !next.checking) || last.newCount !== next.newCount);
        last = next;
        if (changed) invalidate();
      }),
    ]);
  },
});

/** 改收进的库时搬移已收的图、撤销搬移之后：仍在墙上的各页全部重读。 */
export function invalidateCollected(): void {
  collectedLedger.invalidate();
}

/** 等这些键的重读都落定（不在读了）；键不再被订阅时立刻落定。 */
export function ledgerSettled(keys: readonly string[]): Promise<void> {
  if (!keys.length) return Promise.resolve();
  return new Promise((resolve) => {
    const stops: Unlisten[] = [];
    let done = false;
    const check = () => {
      if (done || keys.some((key) => collectedLedger.snapshot(key).refreshing)) return;
      done = true;
      queueMicrotask(() => {
        for (const stop of stops) stop();
      });
      resolve();
    };
    for (const key of keys) stops.push(collectedLedger.subscribe(key, check));
    check();
  });
}
