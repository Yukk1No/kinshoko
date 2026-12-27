import type { Subscription } from "../bindings/Subscription";
import { subscriptionSetLibraries } from "../ipc/subscriptions";
import {
  acceptSavedLocalSubscriptions,
  expectedLocalSubscription,
  invalidateLocalSubscriptions,
  localSubscriptionBaseline,
} from "../subscriptions/subscriptionListMirror";

/** 一条改库写入：`subscription` 是写入前读到并用于 CAS 的状态，`to` 是它要去的资料库。 */
export type LibraryWrite = { subscription: Subscription; to: string };
export type ApplyLibraryWrites = (writes: LibraryWrite[]) => Promise<void>;
/** 目录这类写入方可以换成自己的批量 CAS；`apply` 是本机订阅记录的同一事务 CAS 写入。 */
export type WriteLibrary = (writes: LibraryWrite[], apply: ApplyLibraryWrites) => Promise<void>;

/** 交给本机订阅记录 CAS 批量改库命令的一条写入。 */
export function libraryWriteOf(write: LibraryWrite) {
  return {
    ...expectedLocalSubscription(write.subscription),
    toLibraryId: write.to,
  };
}

/** 本机订阅记录的同一事务 CAS 改库；冲突时先让共享名单重读，再把失败交回调用方。 */
export async function applyLocalLibraryWrites(writes: LibraryWrite[]): Promise<void> {
  const baseline = localSubscriptionBaseline();
  try {
    acceptSavedLocalSubscriptions(await subscriptionSetLibraries(writes.map(libraryWriteOf)), baseline);
  } catch (error) {
    // CAS 冲突说明手里的名单已经过时；重读后再由画师决定要不要重试。
    invalidateLocalSubscriptions();
    throw error;
  }
}
