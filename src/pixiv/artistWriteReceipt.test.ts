import { expect, it } from "vitest";
import type { ArtistSubscriptionWriteKind } from "../bindings/ArtistSubscriptionWriteKind";
import { artistSubscription, receipt, row, snapshot } from "../ipc/useArtistDirectory.fixture";
import { insertedArtists } from "./artistWriteReceipt";

it("只撤销本次新增且有订阅快照的目标，归一前导零后仍按原目标顺序", () => {
  const result = receipt(snapshot("1", 1, ["2", "3", "4", "005", "6", "7"]));
  for (const artist of result.snapshot.rows) {
    if (artist.userId !== "6") artist.subscription = artistSubscription("s-" + artist.userId, artist.userId);
  }
  result.writes = [
    { userId: "02", outcome: "inserted" },
    { userId: "3", outcome: "existing" },
    { userId: "4", outcome: "changed" },
    { userId: "5", outcome: "inserted" },
    { userId: "6", outcome: "inserted" },
    { userId: "7", outcome: "inserted" },
    { userId: "8", outcome: "inserted" },
  ];
  const targets = ["5", "3", "4", "002", "6", "8"].map(row);
  expect(insertedArtists(result, targets)).toEqual([
    { row: targets[0], subscription: result.snapshot.rows[3].subscription },
    { row: targets[3], subscription: result.snapshot.rows[0].subscription },
  ]);
});

it("混合大批次只线性读取写入结果和目录行", () => {
  const kinds: ArtistSubscriptionWriteKind[] = ["existing", "changed", "inserted", "removed", "unchanged"];
  const ids = Array.from({ length: 5000 }, (_, i) => String(i + 1));
  const result = receipt(snapshot("1", 1, ids));
  let reads = 0;
  result.writes = ids.map((userId, i) => ({
    userId,
    get outcome() {
      reads++;
      return kinds[i % kinds.length];
    },
  }));
  result.snapshot.rows = result.snapshot.rows.map((artist) => ({
    ...artist,
    get userId() {
      reads++;
      return artist.userId;
    },
    subscription: artistSubscription("s-" + artist.userId, artist.userId),
  }));
  const targets = ids.map(row).reverse();
  const created = insertedArtists(result, targets);
  expect(created.map(({ row }) => row.userId)).toEqual(ids.filter((_, i) => i % kinds.length === 2).reverse());
  expect(reads).toBeLessThanOrEqual(3 * ids.length);
});
