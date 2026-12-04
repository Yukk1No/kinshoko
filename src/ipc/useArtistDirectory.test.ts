import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { fakeBackend } from "../test/backend";
import { isErrorCode } from "./commandError";
import { useArtistDirectory } from "./useArtistDirectory";
import { useLocalSubscriptions } from "../subscriptions/subscriptionListMirror";

function row(userId: string): DirectoryArtist {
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

function snapshot(owner: string, revision: number, ids: string[], safeMode = false): ArtistDirectorySnapshot {
  return {
    context: { ownerUserId: owner, safeMode },
    revision,
    rows: ids.map(row),
    sync: { complete: true, lastFullSyncAt: 1, lastHeadCheckAt: 1, running: null, error: null },
  };
}

const ids = (value: ArtistDirectorySnapshot | null) => value?.rows.map((r) => r.userId);

const SYNC = { complete: true, lastFullSyncAt: 1, lastHeadCheckAt: 1, running: null, error: null };

/** 一个可以由测试决定什么时候回的请求。 */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** 第一次读直接回 `initial`，之后每次读都等测试放行。 */
function heldReads(initial: ArtistDirectorySnapshot) {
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

describe("统一画师目录镜像", () => {
  it("只按更新的版本号重读，别的账号的推送不理，打开时只请后端核对一次", async () => {
    let stored = snapshot("1", 3, ["10"]);
    const backend = fakeBackend({
      artist_directory_read: () => stored,
      artist_directory_sync: { complete: true, lastFullSyncAt: 1, lastHeadCheckAt: 1, running: null, error: null },
    });
    const report = vi.fn();
    // 每次渲染给一个新的 report：不能因此重发核对。
    const view = renderHook(() =>
      useArtistDirectory({ ownerUserId: "1", safeMode: false, report: (error) => report(error) }),
    );
    await vi.waitFor(() => expect(ids(view.result.current.value)).toEqual(["10"]));
    expect(backend.calls("artist_directory_sync")).toEqual([
      { command: "artist_directory_sync", args: { intent: { kind: "ensureFresh" } } },
    ]);
    expect(backend.calls("artist_directory_read")[0].args).toEqual({ safeMode: false });

    await act(() => emit("artist-directory", { ownerUserId: "1", revision: 3 }));
    await act(() => emit("artist-directory", { ownerUserId: "2", revision: 9 }));
    expect(backend.calls("artist_directory_read")).toHaveLength(1);

    stored = snapshot("1", 4, ["10", "11"]);
    await act(() => emit("artist-directory", { ownerUserId: "1", revision: 4 }));
    await vi.waitFor(() => expect(ids(view.result.current.value)).toEqual(["10", "11"]));
    expect(backend.calls("artist_directory_read")).toHaveLength(2);

    // 设置里的安全模式变了：版本号不变也重读。
    stored = snapshot("1", 4, ["10", "11"], true);
    await act(() => emit("safe-mode-setting", true));
    await vi.waitFor(() => expect(view.result.current.value?.context.safeMode).toBe(true));
    view.rerender();
    expect(backend.calls("artist_directory_sync")).toHaveLength(1);
    // 写入途中开了安全模式：没按安全模式投影的写入结果不接受，改为重读。
    backend.on("artist_subscriptions_set", () => snapshot("1", 5, ["10", "11", "12"]));
    const reads = backend.calls("artist_directory_read").length;
    await act(async () => {
      await view.result.current.setSubscriptions([]);
    });
    await vi.waitFor(() => expect(backend.calls("artist_directory_read")).toHaveLength(reads + 1));
    expect(view.result.current.value?.context.safeMode).toBe(true);
    expect(report).not.toHaveBeenCalled();
    view.unmount();
  });

  it("写入的结果直接进镜像，在途的旧读取与更旧的写入结果都盖不掉它", async () => {
    let release: (value: ArtistDirectorySnapshot) => void = () => {};
    let reads = 0;
    const backend = fakeBackend({
      artist_directory_read: () => {
        reads++;
        if (reads === 1) return snapshot("1", 5, ["10"]);
        return new Promise<ArtistDirectorySnapshot>((resolve) => {
          release = resolve;
        });
      },
      artist_directory_sync: { complete: true, lastFullSyncAt: 1, lastHeadCheckAt: 1, running: null, error: null },
      artist_subscriptions_set: () => snapshot("1", 7, ["10", "12"]),
    });
    const view = renderHook(() => useArtistDirectory({ ownerUserId: "1", safeMode: true, report: () => {} }));
    await vi.waitFor(() => expect(ids(view.result.current.value)).toEqual(["10"]));

    await act(() => emit("artist-directory", { ownerUserId: "1", revision: 6 }));
    await vi.waitFor(() => expect(reads).toBe(2));
    const desired = [{ userId: "12", expected: null, subscription: null }];
    await act(async () => {
      await view.result.current.setSubscriptions(desired);
    });
    expect(backend.calls("artist_subscriptions_set")[0].args).toEqual({ desired, safeMode: true });
    expect(view.result.current.value?.revision).toBe(7);
    await act(async () => release(snapshot("1", 6, ["10"])));
    expect(ids(view.result.current.value)).toEqual(["10", "12"]);

    // 更旧的写入结果（另一处先发、后回）不接受。
    backend.on("artist_subscriptions_set", () => snapshot("1", 6, []));
    await act(async () => {
      await view.result.current.setSubscriptions([]);
    });
    expect(view.result.current.value?.revision).toBe(7);
    view.unmount();
  });

  it("先发后到的写入结果不作废更新一轮的读取，乱序的旧推送不重开读取", async () => {
    const reads = heldReads(snapshot("1", 5, ["10"]));
    const backend = fakeBackend({
      artist_directory_read: reads.read,
      artist_directory_sync: SYNC,
      artist_subscriptions_set: () => snapshot("1", 6, ["10", "11"]),
    });
    const view = renderHook(() => useArtistDirectory({ ownerUserId: "1", safeMode: false, report: () => {} }));
    await vi.waitFor(() => expect(view.result.current.value?.revision).toBe(5));

    // 已经通知到 8，正在读；7 晚到，不重开读取。
    await act(() => emit("artist-directory", { ownerUserId: "1", revision: 8 }));
    await vi.waitFor(() => expect(reads.reads()).toBe(2));
    await act(() => emit("artist-directory", { ownerUserId: "1", revision: 7 }));
    expect(reads.reads()).toBe(2);

    // 6 版的写入结果这时才回：不接受，也不作废读 8 的那次读取。
    await act(async () => {
      await view.result.current.setSubscriptions([]);
    });
    expect(view.result.current.value?.revision).toBe(5);
    expect(reads.reads()).toBe(2);
    await act(async () => reads.release(snapshot("1", 8, ["10", "11", "12"])));
    await vi.waitFor(() => expect(view.result.current.value?.revision).toBe(8));
    expect(ids(view.result.current.value)).toEqual(["10", "11", "12"]);
    expect(backend.calls("artist_directory_read")).toHaveLength(2);
    view.unmount();
  });

  it("写入途中设置里开了安全模式：先发的写入结果不显示，也不作废按安全模式的重读", async () => {
    const reads = heldReads(snapshot("1", 5, ["10"]));
    const write = deferred<ArtistDirectorySnapshot>();
    fakeBackend({
      artist_directory_read: reads.read,
      artist_directory_sync: SYNC,
      artist_subscriptions_set: () => write.promise,
    });
    const view = renderHook(() => useArtistDirectory({ ownerUserId: "1", safeMode: false, report: () => {} }));
    await vi.waitFor(() => expect(view.result.current.value?.revision).toBe(5));
    const shown: ArtistDirectorySnapshot[] = [];
    let sent: Promise<ArtistDirectorySnapshot> = Promise.resolve(snapshot("1", 0, []));
    act(() => {
      sent = view.result.current.setSubscriptions([]);
    });
    await act(() => emit("safe-mode-setting", true));
    await vi.waitFor(() => expect(reads.reads()).toBe(2));
    // 写入是开安全模式之前算的：版本号更新，但预览没按安全模式取舍。
    await act(async () => {
      write.resolve(snapshot("1", 6, ["10", "11"]));
      await sent;
    });
    if (view.result.current.value) shown.push(view.result.current.value);
    expect(reads.reads()).toBe(2);
    await act(async () => reads.release(snapshot("1", 6, ["10", "11"], true)));
    await vi.waitFor(() => expect(view.result.current.value?.context.safeMode).toBe(true));
    shown.push(view.result.current.value as ArtistDirectorySnapshot);
    expect(shown.map((s) => [s.revision, s.context.safeMode])).toEqual([
      [5, false],
      [6, true],
    ]);
    view.unmount();
  });

  it("写入途中离开目录又回来：旧一段的写入结果晚到，不盖掉也不作废新一段按安全模式的重读", async () => {
    const reads = heldReads(snapshot("1", 10, ["10"]));
    const write = deferred<ArtistDirectorySnapshot>();
    const backend = fakeBackend({
      artist_directory_read: reads.read,
      artist_directory_sync: SYNC,
      artist_subscriptions_set: () => write.promise,
    });
    const options = { ownerUserId: "1", safeMode: false, report: () => {} };
    const before = renderHook(() => useArtistDirectory(options));
    await vi.waitFor(() => expect(before.result.current.value?.revision).toBe(10));
    let sent: Promise<ArtistDirectorySnapshot> = Promise.resolve(snapshot("1", 0, []));
    act(() => {
      sent = before.result.current.setSubscriptions([]);
    });
    // 离开目录：镜像没有订阅者、监听断开。这期间设置里开了安全模式，谁也没收到。
    before.unmount();
    await act(() => emit("safe-mode-setting", true));
    // 同一个键重新挂上：重读，这一次后端按安全模式投影。
    const shown: [number, boolean][] = [];
    const after = renderHook(() => {
      const directory = useArtistDirectory(options);
      if (directory.value) shown.push([directory.value.revision, directory.value.context.safeMode]);
      return directory;
    });
    await vi.waitFor(() => expect(reads.reads()).toBe(2));
    // 写入是在开安全模式之前算的，晚到。
    await act(async () => {
      write.resolve(snapshot("1", 11, ["10", "11"]));
      await sent;
    });
    expect(after.result.current.value).toBeNull();
    expect(reads.reads()).toBe(2);
    await act(async () => reads.release(snapshot("1", 12, ["10", "11"], true)));
    await vi.waitFor(() => expect(after.result.current.value?.revision).toBe(12));
    expect(after.result.current.value?.context.safeMode).toBe(true);
    expect(shown.every(([revision]) => revision === 12)).toBe(true);
    expect(backend.calls("artist_directory_read")).toHaveLength(2);

    // 旧一段的写入报冲突：新一段已经重读过，不再多读一次。
    const conflict = deferred<ArtistDirectorySnapshot>();
    backend.on("artist_subscriptions_set", () => conflict.promise);
    let failed: Promise<unknown> = Promise.resolve();
    act(() => {
      failed = after.result.current.setSubscriptions([]).catch((error) => error);
    });
    after.unmount();
    const again = renderHook(() => useArtistDirectory(options));
    await vi.waitFor(() => expect(reads.reads()).toBe(3));
    await act(async () => {
      conflict.reject({ code: "subscriptionUnknown" });
      await failed;
    });
    expect(isErrorCode(await failed, "subscriptionUnknown")).toBe(true);
    expect(reads.reads()).toBe(3);
    await act(async () => reads.release(snapshot("1", 12, ["10", "11"], true)));
    await vi.waitFor(() => expect(again.result.current.value?.revision).toBe(12));
    expect(reads.reads()).toBe(3);
    again.unmount();
  });

  it("写入报冲突时自动重读最新的一份，失败照样交回", async () => {
    let stored = snapshot("1", 5, ["10"]);
    const backend = fakeBackend({
      artist_directory_read: () => stored,
      artist_directory_sync: SYNC,
      artist_subscriptions_set: () => Promise.reject({ code: "subscriptionUnknown" }),
    });
    const view = renderHook(() => useArtistDirectory({ ownerUserId: "1", safeMode: false, report: () => {} }));
    await vi.waitFor(() => expect(view.result.current.value?.revision).toBe(5));
    stored = snapshot("1", 9, ["10", "11"]);
    let failure: unknown;
    await act(async () => {
      await view.result.current.setSubscriptions([]).catch((error) => {
        failure = error;
      });
    });
    expect(isErrorCode(failure, "subscriptionUnknown")).toBe(true);
    await vi.waitFor(() => expect(view.result.current.value?.revision).toBe(9));
    expect(backend.calls("artist_directory_read")).toHaveLength(2);

    // 别的失败（例如登录失效）不重读。
    backend.on("artist_subscriptions_set", () =>
      Promise.reject({ code: "subscriptionSource", reason: { kind: "loginExpired" } }),
    );
    await act(async () => {
      await view.result.current.setSubscriptions([]).catch(() => {});
    });
    expect(backend.calls("artist_directory_read")).toHaveLength(2);
    view.unmount();
  });

  it("读到别的账号的目录时不显示，重试仍不对时报一次失败", async () => {
    fakeBackend({
      artist_directory_read: () => snapshot("2", 1, ["20"]),
      artist_directory_sync: {
        complete: false,
        lastFullSyncAt: null,
        lastHeadCheckAt: null,
        running: null,
        error: null,
      },
    });
    const report = vi.fn();
    const view = renderHook(() => useArtistDirectory({ ownerUserId: "1", safeMode: false, report }));
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(view.result.current.value).toBeNull();
    view.unmount();
  });

  it("被拒收的旧写回执不改本机订阅镜像", async () => {
    const reads = heldReads(snapshot("1", 5, ["10"]));
    const write = deferred<ArtistDirectorySnapshot>();
    fakeBackend({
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
    let sent: Promise<ArtistDirectorySnapshot> = Promise.resolve(snapshot("1", 0, []));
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
      write.resolve({ ...snapshot("1", 6, []), rows: [{ ...row("10"), subscription }] });
      await sent;
    });
    expect(view.result.current.value?.revision).toBe(5);
    expect(local.result.current.value).toEqual([]);
    view.unmount();
    local.unmount();
  });

  it("没登录时不读、不请后端核对", async () => {
    const backend = fakeBackend({});
    const view = renderHook(() => useArtistDirectory({ ownerUserId: null, safeMode: false, report: () => {} }));
    expect(view.result.current.value).toBeNull();
    expect(backend.calls()).toEqual([]);
    view.unmount();
  });
});
