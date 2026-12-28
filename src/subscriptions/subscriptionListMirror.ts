import type { NewSubscription } from "../bindings/NewSubscription";
import type { Subscription } from "../bindings/Subscription";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { subscriptionAdd, subscriptionRemove } from "../ipc/subscriptions";
import { LOCAL_SUBSCRIPTIONS_KEY as KEY, localSubscriptionsMirror } from "../state/subscriptions";

/** 订阅名单镜像。`enabled` 为 false 时不订阅后端事件，也不发读取。 */
export function useLocalSubscriptions(enabled = true) {
  return useBackendMirror(listMirror, KEY, enabled);
}

export function invalidateLocalSubscriptions() {
  localSubscriptionsMirror.invalidate(KEY);
}

/** 一次写入在同一事务里带回的完整本机订阅名单：只有写入回执本身被目录层接受时才用它覆盖镜像。 */
export function acceptFull(subscriptions: Subscription[]) {
  const { value, refreshing, error } = localSubscriptionsMirror.snapshot(KEY);
  rereadQueued = false;
  // 完整回执即使与缓存同值，也要挡住读到中间状态的旧请求。
  if (!refreshing && error === null && value && sameList(value, subscriptions)) return;
  localSubscriptionsMirror.accept(KEY, subscriptions);
}

export { acceptFull as acceptLocalSubscriptions };

/** 只记住写入发出时的名单引用。开始刷新不会换名单，提交新值才会换。 */
export function localSubscriptionBaseline() {
  return localSubscriptionsMirror.snapshot(KEY).value;
}

/** 调用方读到的一条订阅，交给后端做 CAS；多余字段不传。 */
export function expectedLocalSubscription(subscription: Subscription) {
  return {
    id: subscription.id,
    libraryId: subscription.libraryId,
    includeExplicit: subscription.includeExplicit,
    includeManga: subscription.includeManga,
  };
}

function sameList(current: Subscription[], next: Subscription[]) {
  return (
    current.length === next.length &&
    current.every((sub, i) => sub === next[i] || JSON.stringify(sub) === JSON.stringify(next[i]))
  );
}

// 并发读取可能共享同一份旧结果。等在途读结束再补读，只记需求，不保留补丁。
let rereadQueued = false;

function flushReread() {
  if (!rereadQueued || localSubscriptionsMirror.snapshot(KEY).refreshing) return;
  rereadQueued = false;
  invalidateLocalSubscriptions();
}

function queueReread() {
  if (rereadQueued) return;
  rereadQueued = true;
  queueMicrotask(flushReread);
}

// 借现有订阅观察读取结束，不另挂监听延长镜像寿命。
const listMirror: typeof localSubscriptionsMirror = {
  ...localSubscriptionsMirror,
  subscribe(key, listener) {
    const stop = localSubscriptionsMirror.subscribe(key, () => {
      flushReread();
      listener();
    });
    return () => {
      stop();
      const { value, refreshing, error } = localSubscriptionsMirror.snapshot(key);
      if (value === null && !refreshing && error === null) rereadQueued = false;
    };
  },
};

function applyDelta(baseline: Subscription[] | null, update: (current: Subscription[]) => Subscription[]) {
  const { value, refreshing, error } = localSubscriptionsMirror.snapshot(KEY);
  if (value === null) {
    if (refreshing || error !== null) queueReread();
    return;
  }
  const next = update(value);
  if (sameList(value, next)) return;
  if (baseline !== value) {
    queueReread();
    return;
  }
  // accept 会让旧读失效，但局部回执无法替代旧读里其他订阅的变化。
  localSubscriptionsMirror.accept(KEY, next);
  if (refreshing) queueReread();
}

export function acceptAddedLocalSubscriptions(added: Subscription[], baseline = localSubscriptionBaseline()) {
  const byId = new Map(added.map((sub) => [sub.id, sub]));
  applyDelta(baseline, (current) => {
    const next = current.map((sub) => {
      const replacement = byId.get(sub.id);
      byId.delete(sub.id);
      return replacement ?? sub;
    });
    return [...next, ...byId.values()];
  });
}

export function acceptSavedLocalSubscriptions(saved: Subscription[], baseline = localSubscriptionBaseline()) {
  const byId = new Map(saved.map((sub) => [sub.id, sub]));
  applyDelta(baseline, (current) => current.map((sub) => byId.get(sub.id) ?? sub));
}

export function acceptRemovedLocalSubscriptions(ids: readonly string[], baseline = localSubscriptionBaseline()) {
  const removed = new Set(ids);
  applyDelta(baseline, (current) => current.filter((sub) => !removed.has(sub.id)));
}

/** 添加订阅并写进同一镜像；后端拒绝时不改镜像。 */
export async function addLocalSubscriptions(subscriptions: NewSubscription[]): Promise<Subscription[]> {
  const baseline = localSubscriptionBaseline();
  const added = await subscriptionAdd(subscriptions);
  acceptAddedLocalSubscriptions(added, baseline);
  return added;
}

/** 退订并写进同一镜像；已收进图库的图不受影响。 */
export async function removeLocalSubscription(subscription: Subscription): Promise<void> {
  const baseline = localSubscriptionBaseline();
  await subscriptionRemove(subscription.id, expectedLocalSubscription(subscription));
  acceptRemovedLocalSubscriptions([subscription.id], baseline);
}

/** 撤销退订时的新订阅：按原来的资料库与收取范围，只收之后的新作。 */
function restoredSubscription(subscription: Subscription): NewSubscription {
  return {
    target: subscription.target,
    name: subscription.name,
    libraryId: subscription.libraryId,
    includeExplicit: subscription.includeExplicit,
    includeManga: subscription.includeManga,
    backlog: { kind: "newOnly" },
    ...(subscription.target.kind === "pixivBookmarks" && { privateBacklog: { kind: "newOnly" as const } }),
  };
}

/** 撤销退订并写进同一镜像。 */
export async function restoreLocalSubscriptions(subscriptions: Subscription[]): Promise<Subscription[]> {
  return addLocalSubscriptions(subscriptions.map(restoredSubscription));
}
