// 没有“含子文件夹”开关以后（#608），从哪里来的文件夹范围都连同子文件夹。
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import { fakeBackend } from "../test/backend";
import { useSafeModeSetting } from "../shell/useShellSettings";
import { wallAnchorKey } from "../wall/wallShared";
import { useWorkspaceView } from "./useWorkspaceView";
import { readScope, withSubfolders } from "./useWorkspaceScope";
import { useState } from "react";

it("只看文件夹本身的范围换成整支，其他范围不变", () => {
  expect(withSubfolders({ kind: "library", libraryId: "L", scope: { kind: "folder", id: "F" } })).toEqual({
    kind: "library",
    libraryId: "L",
    scope: { kind: "folderTree", id: "F" },
  });
  const trash = { kind: "library", libraryId: "L", scope: { kind: "trash" } } as const;
  expect(withSubfolders(trash)).toBe(trash);
  expect(withSubfolders({ kind: "all" })).toEqual({ kind: "all" });
});

const library = { kind: "library", libraryId: "L", scope: { kind: "all" } } as const;
const folder = { ...library, scope: { kind: "folder", id: "F" } } as const;
const registration = { library: { id: "L", name: "参考", root: "D:/refs" }, unavailable: null };
function directories(): WorkspaceDirectories {
  const child = { id: "F", name: "速写", count: 0, children: [] };
  return {
    status: { revision: "r1", libraries: [registration] },
    registrationOrder: ["L"],
    providers: [
      {
        registration,
        unassigned: 0,
        descendants: {},
        sidebar: { all: 0, trash: 0, folders: [{ ...child, id: "parent", children: [child] }] },
      },
    ],
  };
}

afterEach(() => localStorage.clear());

function useRestartedView(safe: boolean) {
  const [startup] = useState(readScope);
  return useWorkspaceView(safe, startup);
}

function selectBeforeExit() {
  const first = renderHook(() => useWorkspaceView(false));
  act(() => first.result.current.selectWorkspaceScope(folder));
  first.unmount();
}

it("只在核实图库和嵌套文件夹后恢复原锚点范围，临时跳转与回收站不覆盖记忆", async () => {
  const read = Promise.withResolvers<WorkspaceDirectories>();
  const api = fakeBackend.typed({ safe_mode: false, workspace_directories: () => read.promise });
  const first = renderHook(() => useWorkspaceView(false));
  act(() => first.result.current.selectWorkspaceScope(folder));
  const key = wallAnchorKey(first.result.current.workspaceScope);
  act(() => first.result.current.selectWorkspaceScope({ ...library, scope: { kind: "trash" } }));
  act(() => first.result.current.setWorkspaceScope({ kind: "all" }));
  first.unmount();
  const next = renderHook(() => useRestartedView(false));
  expect(next.result.current.restoringScope).toBe(true);
  expect(next.result.current.workspaceScope).toEqual({ kind: "all" });
  await act(async () => read.resolve(directories()));
  expect(next.result.current.restoringScope).toBe(false);
  expect(next.result.current.workspaceScope).toEqual(withSubfolders(folder));
  expect(wallAnchorKey(next.result.current.workspaceScope)).toBe(key);
  expect(api.calls("workspace_directories")[0].args.safeMode).toBe(false);
});

it("主动选择整个图库也能接续，主动回到全部图片会清除记忆", async () => {
  fakeBackend.typed({ workspace_directories: directories() });
  const first = renderHook(() => useWorkspaceView(true));
  act(() => first.result.current.selectWorkspaceScope(library));
  first.unmount();
  const next = renderHook(() => useRestartedView(true));
  await waitFor(() => expect(next.result.current.workspaceScope).toEqual(library));
  act(() => next.result.current.selectWorkspaceScope({ kind: "all" }));
  next.unmount();
  const last = renderHook(() => useRestartedView(true));
  expect(last.result.current.restoringScope).toBe(false);
  expect(last.result.current.workspaceScope).toEqual({ kind: "all" });
});

it.each(["离线", "文件夹已删", "同名异库", "安全模式改变", "读取失败"])("%s 时退回全部图片", async (reason) => {
  const dirs = directories();
  const provider = dirs.providers[0];
  if (reason === "离线") provider.registration = { ...registration, unavailable: { code: "libraryNotOpen" } };
  if (reason === "文件夹已删") provider.sidebar!.folders = [];
  if (reason === "同名异库") provider.registration = { ...registration, library: { ...registration.library, id: "B" } };
  fakeBackend.typed({
    safe_mode: reason === "安全模式改变",
    workspace_directories: () => (reason === "读取失败" ? Promise.reject({ code: "lensChanged" }) : dirs),
  });
  selectBeforeExit();
  const next = renderHook(() => useRestartedView(reason === "安全模式改变"));
  await waitFor(() => expect(next.result.current.restoringScope).toBe(false));
  expect(next.result.current.workspaceScope).toEqual({ kind: "all" });
});

it("启动目录晚到时不覆盖新选择", async () => {
  const read = Promise.withResolvers<WorkspaceDirectories>();
  const api = fakeBackend.typed({ safe_mode: false, workspace_directories: () => read.promise });
  selectBeforeExit();
  const next = renderHook(() => useRestartedView(false));
  await waitFor(() => expect(api.calls("workspace_directories")).toHaveLength(1));
  act(() => next.result.current.selectWorkspaceScope(library));
  await act(async () => read.resolve(directories()));
  expect(next.result.current.workspaceScope).toEqual(library);
});

it("安全模式首读晚于工作区挂载时，不把临时开启的视角当成最终设置", async () => {
  const lens = Promise.withResolvers<boolean>();
  fakeBackend.typed({ safe_mode: () => lens.promise, workspace_directories: directories() });
  selectBeforeExit();
  const next = renderHook(() => useRestartedView(useSafeModeSetting().value?.on ?? true));
  expect(next.result.current.restoringScope).toBe(true);
  expect(next.result.current.workspaceScope).toEqual({ kind: "all" });
  await act(async () => lens.resolve(false));
  await waitFor(() => expect(next.result.current.workspaceScope).toEqual(withSubfolders(folder)));
});
