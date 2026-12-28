import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { SaveMemory } from "../bindings/SaveMemory";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import { fakeBackend } from "../test/backend";
import { pushStateChanged } from "../test/stateChanged";
import {
  acceptSaveMemoryUpdate,
  beginCaptureMemorySync,
  useRegisteredLibraries,
  useSaveMemory,
  useWorkspaceDirectories,
} from "./workspaceDirectoriesMirror";

const directories = (revision: string): WorkspaceDirectories => ({
  status: { revision, libraries: [] },
  providers: [],
  registrationOrder: [],
});

describe("工作区目录镜像", () => {
  it("同一 safe 透镜的订阅者共用一份读取，工作区事件让共享镜像重读", async () => {
    let current = directories("r1");
    const backend = fakeBackend.typed({ workspace_directories: () => current });
    const first = renderHook(() => useWorkspaceDirectories(true));
    const second = renderHook(() => useWorkspaceDirectories(true));
    await vi.waitFor(() => expect(first.result.current.value?.status.revision).toBe("r1"));
    expect(second.result.current.value?.status.revision).toBe("r1");
    expect(backend.calls("workspace_directories")).toHaveLength(1);

    current = directories("r2");
    await act(async () => {
      await pushStateChanged(["workspace"]);
    });
    await vi.waitFor(() => expect(first.result.current.value?.status.revision).toBe("r2"));
    expect(second.result.current.value?.status.revision).toBe("r2");
    expect(backend.calls("workspace_directories")).toHaveLength(2);
    first.unmount();
    second.unmount();
  });

  it("safe 与完整透镜分开缓存；读取过期按镜像统一策略重试", async () => {
    let calls = 0;
    const backend = fakeBackend.typed({
      workspace_directories: () => {
        calls++;
        return calls === 1 ? Promise.reject({ code: "cursorExpired" }) : directories(`r${calls}`);
      },
    });
    const safe = renderHook(() => useWorkspaceDirectories(true));
    const full = renderHook(() => useWorkspaceDirectories(false));
    await vi.waitFor(() => expect(safe.result.current.value).not.toBeNull(), { timeout: 3000 });
    await vi.waitFor(() => expect(full.result.current.value).not.toBeNull());
    expect(backend.calls("workspace_directories").map((call) => call.args.safeMode)).toEqual([true, false, true]);
    safe.unmount();
    full.unmount();
  });

  it("资料库登记镜像直接接受工作区事件携带的完整登记", async () => {
    const library = { id: "L", name: "参考", root: "D:/参考" };
    const backend = fakeBackend.typed({ registered_libraries: [] });
    const view = renderHook(() => useRegisteredLibraries());
    await vi.waitFor(() => expect(view.result.current.value).toEqual([]));
    const before = backend.calls("registered_libraries").length;
    const registration = { library, unavailable: null };
    await act(async () => {
      await emit("workspace-changed", { revision: "r2", libraries: [registration] });
    });
    expect(view.result.current.value).toEqual([registration]);
    expect(backend.calls("registered_libraries")).toHaveLength(before);
    view.unmount();
  });

  it("截图记忆同步只合并 captureDestination，并在并发或重放时失效重读", async () => {
    let stored: SaveMemory = {
      importDestination: { libraryId: "A", folderId: null },
      newLibraryParent: "D:/libs",
      pixivDestination: { libraryId: "A", folderId: "f1" },
      subscriptionDestination: null,
      captureDestination: { libraryId: "B", folderId: null },
    };
    const backend = fakeBackend.typed({ save_memory: () => ({ ...stored }) });
    const view = renderHook(() => useSaveMemory());
    await vi.waitFor(() => expect(view.result.current.value).toEqual(stored));

    // 单次同步期间其他入口改动了导入与 pixiv 目标，旧快照落地后仅更新 captureDestination
    const single = beginCaptureMemorySync("mirror-single-1");
    const nextImport = { libraryId: "C", folderId: "f2" };
    const nextPixiv = { libraryId: "B", folderId: "f3" };
    act(() => {
      acceptSaveMemoryUpdate((current) => ({ ...current, importDestination: nextImport, pixivDestination: nextPixiv }));
    });
    const staleSnapshot: SaveMemory = {
      ...stored,
      captureDestination: { libraryId: "C", folderId: null },
    };
    act(() => {
      single.settle(staleSnapshot);
    });
    expect(view.result.current.value).toEqual({
      ...stored,
      importDestination: nextImport,
      pixivDestination: nextPixiv,
      captureDestination: { libraryId: "C", folderId: null },
    });
    expect(backend.calls("save_memory")).toHaveLength(1);

    // 同一 requestId 重放时放弃局部合并，改为失效重读回到真实后端状态
    stored = {
      ...stored,
      importDestination: nextImport,
      pixivDestination: nextPixiv,
      captureDestination: { libraryId: "D", folderId: null },
    };
    const replayed = beginCaptureMemorySync("mirror-single-1");
    act(() => {
      replayed.settle(staleSnapshot);
    });
    await vi.waitFor(() =>
      expect(view.result.current.value?.captureDestination).toEqual({ libraryId: "D", folderId: null }),
    );
    expect(backend.calls("save_memory")).toHaveLength(2);

    // 并发请求乱序返回时同样触发失效重读，不被晚到的旧请求覆盖
    const first = beginCaptureMemorySync("mirror-race-1");
    const second = beginCaptureMemorySync("mirror-race-2");
    stored = { ...stored, captureDestination: { libraryId: "E", folderId: null } };
    act(() => {
      second.settle({ ...stored, captureDestination: { libraryId: "E", folderId: null } });
      first.settle({ ...stored, captureDestination: { libraryId: "A", folderId: null } });
    });
    await vi.waitFor(() =>
      expect(view.result.current.value?.captureDestination).toEqual({ libraryId: "E", folderId: null }),
    );
    expect(backend.calls("save_memory").length).toBeGreaterThanOrEqual(4);

    // 重读在途时，其他入口的局部更新不能作废重读，应改为重读拿到双方最新结果
    const pendingReload: Array<(value: SaveMemory) => void> = [];
    backend.on(
      "save_memory",
      () =>
        new Promise<SaveMemory>((resolve) => {
          pendingReload.push(resolve);
        }),
    );
    const replayedWhileReading = beginCaptureMemorySync("mirror-single-1");
    act(() => {
      replayedWhileReading.settle(staleSnapshot);
    });
    expect(pendingReload).toHaveLength(1);
    const latestImport = { libraryId: "F", folderId: null };
    act(() => {
      acceptSaveMemoryUpdate((current) => ({ ...current, importDestination: latestImport }));
    });
    expect(pendingReload).toHaveLength(2);
    const finalMemory: SaveMemory = {
      ...stored,
      importDestination: latestImport,
      captureDestination: { libraryId: "G", folderId: null },
    };
    act(() => {
      pendingReload[0]({ ...stored, captureDestination: { libraryId: "stale", folderId: null } });
      pendingReload[1](finalMemory);
    });
    await vi.waitFor(() => expect(view.result.current.value).toEqual(finalMemory));

    view.unmount();
  });
});
