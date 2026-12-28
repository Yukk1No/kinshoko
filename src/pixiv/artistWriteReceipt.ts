import type { ArtistSubscriptionsReceipt } from "../bindings/ArtistSubscriptionsReceipt";
import type { Subscription } from "../bindings/Subscription";
import { pixivArtistKey } from "../subscriptions/pixivArtistId";

/** 退订后的快照已没有原记录，按回执从写入前捕获的订阅里取回本次移除的部分。 */
export function removedArtists<T extends { row: { userId: string } }>(
  receipt: ArtistSubscriptionsReceipt,
  captured: readonly T[],
) {
  const removed = new Set<string>();
  for (const write of receipt.writes) {
    if (write.outcome === "removed") removed.add(pixivArtistKey(write.userId));
  }
  return captured.filter(({ row }) => removed.has(pixivArtistKey(row.userId)));
}

/** 只撤销本次事务新增的订阅。按目标顺序取回同一份快照里的记录，作为撤销时的 expected。 */
export function insertedArtists<T extends { userId: string }>(
  receipt: ArtistSubscriptionsReceipt,
  targets: readonly T[],
) {
  const inserted = new Set<string>();
  for (const write of receipt.writes) {
    if (write.outcome === "inserted") inserted.add(pixivArtistKey(write.userId));
  }
  if (!inserted.size) return [];

  const byArtist = new Map<string, Subscription>();
  for (const { userId, subscription } of receipt.snapshot.rows) {
    if (!subscription) continue;
    const key = pixivArtistKey(userId);
    if (inserted.has(key)) byArtist.set(key, subscription);
  }
  return targets.flatMap((row) => {
    const subscription = byArtist.get(pixivArtistKey(row.userId));
    return subscription ? [{ row, subscription }] : [];
  });
}
