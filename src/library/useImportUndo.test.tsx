import { emit } from "@tauri-apps/api/event";
import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, renderHook, screen, waitFor } from "@testing-library/react";
import type { ImportUndoResult } from "../bindings/ImportUndoResult";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { useImportUndo } from "./useImportUndo";

const dismiss = vi.fn();
beforeEach(() => {
  localStorage.clear();
  dismiss.mockReset();
});

const undo = (reply: Parameters<typeof fakeBackend.typed>[0]) => {
  const backend = fakeBackend.typed(reply);
  const { result } = renderHook(() => useImportUndo(dismiss), { wrapper: ToastProvider });
  act(() => result.current.undo("L1", "T1"));
  return backend;
};
const result = (undoneCount: number, skippedCount = 0, privateSummary = false): ImportUndoResult => ({
  undoneCount,
  skippedCount,
  privateSummary,
});

it("全部撤销：说一声，并收起这份回执", async () => {
  const backend = undo({ undo_import_batch: result(3) });
  expect(await screen.findByText("已撤销导入")).toBeTruthy();
  expect(backend.calls("undo_import_batch").map((call) => call.args)).toEqual([{ libraryId: "L1", taskId: "T1" }]);
  expect(dismiss).toHaveBeenCalledWith("T1");
});

it.each([
  { name: "导入后改过的", reply: result(2, 1), title: "已撤销导入", kept: "1 张导入后有改动，没有撤销" },
  { name: "有封印项，不给数量", reply: result(2, 1, true), title: "已撤销导入", kept: "部分图片没有撤销" },
  { name: "一张也没撤销", reply: result(0, 2), title: "没有撤销图片", kept: "2 张导入后有改动，没有撤销" },
])("留下了图时说明，回执也留着：$name", async ({ reply, title, kept }) => {
  undo({ undo_import_batch: reply });
  expect(await screen.findByText(title)).toBeTruthy();
  expect(screen.getByText(kept)).toBeTruthy();
  expect(dismiss).not.toHaveBeenCalled();
});

it("轻提示和结果卡同时撤销同一批只提交一次，零张撤销也已用掉批次", async () => {
  const reply = Promise.withResolvers<ImportUndoResult>();
  const backend = fakeBackend.typed({ undo_import_batch: () => reply.promise });
  const { result: hook } = renderHook(() => useImportUndo(dismiss), { wrapper: ToastProvider });
  act(() => {
    hook.current.undo("L1", "T1");
    hook.current.undo("L1", "T1");
  });
  await act(async () => reply.resolve(result(0)));
  act(() => hook.current.undo("L1", "T1"));
  expect(backend.calls("undo_import_batch")).toHaveLength(1);
});

it("撤销失败写明原因，可以重试", async () => {
  let failing = true;
  const backend = undo({
    undo_import_batch: () => (failing ? Promise.reject({ code: "staleLibrary" }) : result(1)),
  });
  expect(await screen.findByText(/^无法撤销导入：/)).toBeTruthy();
  failing = false;
  fireEvent.click(screen.getByRole("button", { name: "重试", hidden: true }));
  expect(await screen.findByText("已撤销导入")).toBeTruthy();
  await waitFor(() => expect(backend.calls("undo_import_batch")).toHaveLength(2));
});

it("开启安全模式时收起旧视角的撤销数量", async () => {
  undo({ undo_import_batch: result(2, 1) });
  const count = await screen.findByText("1 张导入后有改动，没有撤销");
  await act(() => emit("safe-mode-setting", true));
  await waitFor(() => expect(count.isConnected).toBe(false), { timeout: 1000 });
});

it("切换工作区后不显示旧视角迟到的撤销结果", async () => {
  const reply = Promise.withResolvers<ImportUndoResult>();
  const backend = undo({ undo_import_batch: () => reply.promise });
  await waitFor(() => expect(backend.calls("undo_import_batch")).toHaveLength(1));
  await act(() => emit("workspace-changed", { revision: "after", libraries: [] }));
  await act(async () => reply.resolve(result(2, 1)));
  expect(screen.queryByText("1 张导入后有改动，没有撤销")).toBeNull();
});
