import type { ArtistSubscriptionsReceipt } from "../bindings/ArtistSubscriptionsReceipt";
import type { Subscription } from "../bindings/Subscription";
import { pixivArtistKey } from "../subscriptions/pixivArtistId";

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
