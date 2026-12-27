import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { ArtistSubscriptionsReceipt } from "../bindings/ArtistSubscriptionsReceipt";
import type { Subscription } from "../bindings/Subscription";
import { fakeBackend } from "../test/backend";
import {
  acceptLocalSubscriptions,
  invalidateLocalSubscriptions,
  useLocalSubscriptions,
} from "../subscriptions/subscriptionListMirror";
import { useArtistDirectory } from "../state/artistDirectory";
import {
  SYNC,
  artistSubscription,
  deferred,
  heldReads,
  ids,
  receipt,
  row,
  snapshot,
} from "./useArtistDirectory.fixture";

describe("统一画师目录写回执", () => {
  it("目录完整回执与缓存相同时，仍拦住读到中间改库状态的旧名单", async () => {
    const original = artistSubscription("s-10", "10");
    const old = deferred<Subscription[]>();
    const backend = fakeBackend.typed({ subscriptions: [original] });
    const local = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(local.result.current.value).toEqual([original]));
    backend.on("subscriptions", () => old.promise);
    act(invalidateLocalSubscriptions);
    act(() => acceptLocalSubscriptions([{ ...original }]));
    await act(async () => old.resolve([{ ...original, libraryId: "intermediate" }]));
    expect(local.result.current.value).toEqual([original]);
    expect(backend.calls("subscriptions")).toHaveLength(2);
    local.unmount();
  });

  it("两笔写入回执倒序到达时，目录与本机订阅镜像仍按更新的一份一致", async () => {
    const reads = heldReads(snapshot("1", 5, []));
    const ten = deferred<ArtistSubscriptionsReceipt>();
    const twenty = deferred<ArtistSubscriptionsReceipt>();
    fakeBackend.typed({
      artist_directory_read: reads.read,
      artist_directory_sync: SYNC,
      subscriptions: [],
      artist_subscriptions_set: (args) =>
        (args.desired as { userId: string }[])[0].userId === "10" ? ten.promise : twenty.promise,
    });
    const local = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(local.result.current.value).toEqual([]));
    const view = renderHook(() => useArtistDirectory({ ownerUserId: "1", safeMode: false, report: () => {} }));
    await vi.waitFor(() => expect(view.result.current.value?.revision).toBe(5));
    const options = {
      name: "A",
      libraryId: "lib",
      includeExplicit: true,
      includeManga: false,
      backlog: { kind: "newOnly" as const },
    };
    let writeTen: Promise<ArtistSubscriptionsReceipt> = Promise.resolve(receipt(snapshot("1", 0, [])));
    let writeTwenty: Promise<ArtistSubscriptionsReceipt> = Promise.resolve(receipt(snapshot("1", 0, [])));
    act(() => {
      writeTen = view.result.current.setSubscriptions([{ userId: "10", expected: null, subscription: options }]);
      writeTwenty = view.result.current.setSubscriptions([{ userId: "20", expected: null, subscription: options }]);
    });
    const s10 = artistSubscription("s-10", "10");
    const s20 = artistSubscription("s-20", "20");
    const onlyTen = { ...snapshot("1", 6, ["10"]), rows: [{ ...row("10"), subscription: s10 }] };
    const both = {
      ...snapshot("1", 7, ["10", "20"]),
      rows: [
        { ...row("10"), subscription: s10 },
        { ...row("20"), subscription: s20 },
      ],
    };
    // 20 的事务后 commit、回执却先到；10 的旧回执晚到。旧回执不能把本机镜像回滚成只有 10。
    await act(async () => {
      twenty.resolve(receipt(both, [s10, s20]));
      await writeTwenty;
    });
    expect(ids(view.result.current.value)).toEqual(["10", "20"]);
    expect(local.result.current.value?.map((subscription) => subscription.id)).toEqual(["s-10", "s-20"]);
    await act(async () => {
      ten.resolve(receipt(onlyTen, [s10]));
      await writeTen;
    });
    expect(view.result.current.value?.revision).toBe(7);
    expect(ids(view.result.current.value)).toEqual(["10", "20"]);
    expect(local.result.current.value?.map((subscription) => subscription.id)).toEqual(["s-10", "s-20"]);
    view.unmount();
    local.unmount();
  });

  it("被拒收的旧写回执不改本机订阅镜像", async () => {
    const reads = heldReads(snapshot("1", 5, ["10"]));
    const write = deferred<ArtistSubscriptionsReceipt>();
    fakeBackend.typed({
      artist_directory_read: reads.read,
      artist_directory_sync: SYNC,
      artist_subscriptions_set: () => write.promise,
      subscriptions: [],
    });
    const local = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(local.result.current.value).toEqual([]));
    const view = renderHook(() => useArtistDirectory({ ownerUserId: "1", safeMode: false, report: () => {} }));
    await vi.waitFor(() => expect(view.result.current.value?.revision).toBe(5));
    const options = {
      name: "A10",
      libraryId: "lib",
      includeExplicit: true,
      includeManga: false,
      backlog: { kind: "newOnly" as const },
    };
    let sent: Promise<ArtistSubscriptionsReceipt> = Promise.resolve(receipt(snapshot("1", 0, [])));
    act(() => {
      sent = view.result.current.setSubscriptions([{ userId: "10", expected: null, subscription: options }]);
    });
    // 写入在途中换了安全模式代次：这份回执会被目录层拒收。
    await act(() => emit("safe-mode-setting", true));
    await vi.waitFor(() => expect(reads.reads()).toBe(2));
    const subscription: Subscription = {
      id: "s-10",
      target: { kind: "pixivArtist", userId: "10" },
      name: "A10",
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
    await act(async () => {
      write.resolve(receipt({ ...snapshot("1", 6, []), rows: [{ ...row("10"), subscription }] }, [subscription]));
      await sent;
    });
    expect(view.result.current.value?.revision).toBe(5);
    expect(local.result.current.value).toEqual([]);
    view.unmount();
    local.unmount();
  });
});
