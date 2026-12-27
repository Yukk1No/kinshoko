import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { useSettingsLens } from "../settings/useSettingsLens";
import { workspaceStatusKey, workspaceStatusMirror } from "../state/library";
import { fakeBackend } from "../test/backend";
import { useBrowseResults } from "./useBrowseResults";
import { useWorkspaceError } from "./useWorkspaceError";

afterEach(cleanup);

const status = (revision: string): WorkspaceStatus => ({ revision, libraries: [] });

async function reconnect() {
  const fake = fakeBackend.typed({ workspace_status: status("r1") });
  const toast = { error: vi.fn(), show: vi.fn(), close: vi.fn(), update: vi.fn() };
  const setReloadKey = vi.fn();
  const view = renderHook(
    (safe: boolean) => {
      const browse = useBrowseResults({
        safe,
        onError: (error) => report(error),
        selected: new Set(),
        viewerOpen: false,
        closeViewer: vi.fn(),
        clearSources: vi.fn(),
        applySelection: vi.fn(),
        setReloadKey,
        setVocabularyKey: vi.fn(),
      });
      const report = useWorkspaceError(toast, browse.invalidate);
      const settings = useSettingsLens(report);
      return { ...browse, settings, report };
    },
    { initialProps: true },
  );
  await waitFor(() => expect(view.result.current.settings.revision).toBe("r1"));
  expect(view.result.current.status?.revision).toBe("r1");
  const pending = Promise.withResolvers<WorkspaceStatus>();
  fake.on("workspace_status", ({ safeMode }) => (safeMode ? pending.promise : status("full")));
  act(() => view.result.current.recheck());
  return { ...view, pending, setReloadKey, toast };
}

it.each(["notification", "page", "lens", "unmount"] as const)("%s 后旧重连失败不报错也不重读", async (event) => {
  const { result, rerender, unmount, pending, setReloadKey, toast } = await reconnect();
  const { pager } = result.current;
  switch (event) {
    case "notification":
      await act(async () => {
        await emit("workspace-changed", status("r2"));
      });
      expect(setReloadKey).toHaveBeenCalledTimes(1);
      break;
    case "page":
      act(() => {
        expect(pager.deliver({ token: pager.begin(), cards: [], status: status("r1") })).toBe(true);
      });
      break;
    case "lens":
      rerender(false);
      break;
    case "unmount":
      unmount();
      break;
  }
  setReloadKey.mockClear();
  await act(async () =>
    pending.reject({ code: event === "notification" || event === "page" ? "cursorExpired" : "io" }),
  );
  expect(toast.error).not.toHaveBeenCalled();
  expect(setReloadKey).not.toHaveBeenCalled();
});

it("重连接受新修订后，即使重读页失败，设置与图片页也已经同步", async () => {
  const { result, pending, setReloadKey, toast } = await reconnect();
  await act(async () => pending.resolve(status("r2")));
  expect(setReloadKey).toHaveBeenCalledTimes(1);
  act(() => {
    result.current.pager.begin();
    result.current.report({ code: "io" });
  });
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(result.current.status?.revision).toBe("r2");
  expect(result.current.settings.revision).toBe("r2");
});

it("当代重连游标过期仍重读一次", async () => {
  const { pending, setReloadKey, toast } = await reconnect();
  await act(async () => pending.reject({ code: "cursorExpired" }));
  expect(setReloadKey).toHaveBeenCalledTimes(1);
  expect(toast.error).not.toHaveBeenCalled();
});

it("通知后迟到的重连成功不回滚共享修订", async () => {
  const { result, pending, setReloadKey } = await reconnect();
  await act(async () => {
    await emit("workspace-changed", status("r2"));
  });
  await act(async () => pending.resolve(status("old")));
  expect(result.current.status?.revision).toBe("r2");
  expect(result.current.settings.revision).toBe("r2");
  expect(setReloadKey).toHaveBeenCalledTimes(1);
});

it("同修订重连只重读一次，不替换镜像快照", async () => {
  const { pending, setReloadKey } = await reconnect();
  const key = workspaceStatusKey(true);
  const before = workspaceStatusMirror.snapshot(key).value;
  await act(async () => pending.resolve(status("r1")));
  expect(setReloadKey).toHaveBeenCalledTimes(1);
  expect(workspaceStatusMirror.snapshot(key).value).toBe(before);
});
