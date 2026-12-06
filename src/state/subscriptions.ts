import { subscription } from "../bindings/commands/subscription";
import type { Feed } from "../bindings/Feed";
import type { OldImages } from "../bindings/OldImages";
import type { Received } from "../bindings/Received";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionPreview } from "../bindings/SubscriptionPreview";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import type { WorkPages } from "../bindings/WorkPages";
import type { WorksPage } from "../bindings/WorksPage";
import { createBackendMirror } from "../ipc/backendMirror";
import { subscriptionCollected } from "../ipc/pixivBrowse";
import {
  onSubscriptionStatus,
  subscriptionOldImages,
  subscriptionPreviews,
  subscriptionStatus,
  subscriptions as listSubscriptions,
} from "../ipc/subscriptions";
import { isLensChanged } from "../ipc/tagsAndSearch";

// 订阅与订阅页的后端镜像（#147 S12-b 从 subscriptions/、pixiv/ 集中到这里）：组件与 hook 只用镜像。

export const LOCAL_SUBSCRIPTIONS_KEY = "local-subscriptions";

/**
 * 本机订阅名单的唯一后端镜像（#741）。订阅页与设置 › 订阅都从这里读；写入成功后才用 `accept` 写回，
 * 因此重读先发出、写入先完成、旧名单后返回时，退订结果不会被盖掉。名单真相仍在后端订阅记录里。
 * 订阅状态变了（`subscription` 主题）就重读。
 */
export const localSubscriptionsMirror = createBackendMirror<typeof LOCAL_SUBSCRIPTIONS_KEY, Subscription[]>({
  read: () => listSubscriptions(),
  topics: ["subscription"],
});

export const SUBSCRIPTION_STATUS_KEY = "subscription-status";

/** 订阅状态的后端镜像（#761）：事件携带完整状态，直接接受，先发出的旧读取不能盖掉它。 */
export const subscriptionStatusMirror = createBackendMirror<typeof SUBSCRIPTION_STATUS_KEY, SubscriptionStatus>({
  read: () => subscriptionStatus(),
  listen: (_invalidate, accept) => onSubscriptionStatus((status) => accept(SUBSCRIPTION_STATUS_KEY, status)),
});

/**
 * 订阅收图概况的后端镜像（#841）：以安全模式为键，两个消费者共用读取、代次防乱序与取消令牌。
 * 名单里的订阅 id 串、后台收图信号与移图计数是镜像外的重读信号；安全模式换键时旧键的读取不能晚到盖上来（#461）。
 */
export type PreviewKey = "safe" | "unsafe";
export const previewKey = (safe: boolean): PreviewKey => (safe ? "safe" : "unsafe");

export const previewMirror = createBackendMirror<PreviewKey, ReadonlyMap<string, SubscriptionPreview>>({
  read: async (key) => {
    const found = await subscriptionPreviews(key === "safe");
    return new Map(found.map((preview) => [preview.subscriptionId, preview]));
  },
});

/**
 * 留在旧库、能移过来的图的后端镜像（#841）：键是 `订阅 id:资料库 id` 逗号串。资料库 id 也在键里，
 * 所以改了订阅以后收进的资料库会换键重读；后台收图信号与移图计数只让同一键失效。
 */
export const oldImagesMirror = createBackendMirror<string, ReadonlyMap<string, OldImages[]>>({
  read: async (key) => {
    const ids = key ? key.split(",").map((target) => target.slice(0, target.lastIndexOf(":"))) : [];
    const found = await subscriptionOldImages(ids);
    const map = new Map<string, OldImages[]>();
    for (const old of found)
      if (old.movable > 0) map.set(old.subscriptionId, [...(map.get(old.subscriptionId) ?? []), old]);
    return map;
  },
});

export type FirstPageQuery = { ownerUserId: string; safeMode: boolean; feed: Feed };

/** 订阅页首屏：键是查询的 JSON，只读缓存。 */
export const firstPages = createBackendMirror<string, WorksPage>({
  read: (key) => subscription.subscriptionBrowse({ ...(JSON.parse(key) as FirstPageQuery), cacheOnly: true }),
  stale: isLensChanged,
});

export type Ledger = ReadonlyMap<string, Received>;

const parsed = new Map<string, WorkPages[]>();

/** 账本键里的作品（同一个键只解析一次）。 */
export function batchWorks(key: string): readonly WorkPages[] {
  let works = parsed.get(key);
  if (!works) {
    works = (JSON.parse(key) as [string, number][]).map(([workId, pageCount]) => ({ workId, pageCount }));
    parsed.set(key, works);
  }
  return works;
}

/**
 * 订阅页的“已收”账本（#956）：后端 `subscription_collected` 的镜像，按订阅墙读回来的每一页作品各持有一个键。
 * 账本只由订阅的收图记录与登记表决定：图库里的图怎么变（整理、打标、回收站）都不改它，不听图库事件。
 * 登记表变了（`workspace` 主题：新登记、改名、移除）时库名与“已移除”的计数都可能变，全部重读；
 * 搬移已收的图由写入方调 `invalidateCollected`。
 */
export const collectedLedger = createBackendMirror<string, Ledger>({
  read: async (key) => {
    const rows = await subscriptionCollected([...batchWorks(key)]);
    return new Map(rows.map((row) => [row.workId, row]));
  },
  topics: ["workspace"],
  listen: (invalidate) => {
    let last: { checking: boolean; newCount: number } | null = null;
    // 自动订阅收完一轮：新收进的作品可能就在墙上。要比较前后两份状态，所以自己挂订阅状态事件。
    return onSubscriptionStatus((status) => {
      const next = { checking: status.checking, newCount: status.newCount };
      const changed = last !== null && ((last.checking && !next.checking) || last.newCount !== next.newCount);
      last = next;
      if (changed) invalidate();
    });
  },
});
