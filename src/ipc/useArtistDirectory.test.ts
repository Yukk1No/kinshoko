import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import { fakeBackend } from "../test/backend";
import { useArtistDirectory } from "./useArtistDirectory";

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
    const desired = [{ userId: "12", expectedSubscriptionId: null, subscription: null }];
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

  it("没登录时不读、不请后端核对", async () => {
    const backend = fakeBackend({});
    const view = renderHook(() => useArtistDirectory({ ownerUserId: null, safeMode: false, report: () => {} }));
    expect(view.result.current.value).toBeNull();
    expect(backend.calls()).toEqual([]);
    view.unmount();
  });
});
