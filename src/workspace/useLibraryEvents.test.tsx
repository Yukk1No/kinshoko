import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { onLibraryEvent, onOrganizeWaiting } from "../ipc";
import { stateTopics } from "../ipc/stateEvents";
import { useLibraryEvents } from "./useLibraryEvents";

vi.mock("../ipc", () => ({
  onLibraryEvent: vi.fn(async () => () => {}),
  onOrganizeWaiting: vi.fn(async () => () => {}),
}));

function mount() {
  const toast = { show: vi.fn(), error: vi.fn(), update: vi.fn(), close: vi.fn() };
  const invalidate = vi.fn();
  const safeChanged = { current: vi.fn() };
  const keepSelectionOnSafeRef = { current: true };
  const hook = renderHook(() => useLibraryEvents({ toast, invalidate, safeChanged, keepSelectionOnSafeRef }));
  return { ...hook, toast, invalidate, safeChanged, keepSelectionOnSafeRef };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("多个库确认同一次安全切换只处理一次，词表主题与失效事件各交付一次", () => {
  const { result, invalidate, safeChanged, keepSelectionOnSafeRef } = mount();
  const [send] = vi.mocked(onLibraryEvent).mock.calls[0];
  for (const on of [true, false]) {
    keepSelectionOnSafeRef.current = on;
    for (const libraryId of ["a", "b"]) send({ kind: "safeModeChanged", libraryId, on });
  }
  send({ kind: "vocabularyChanged", libraryId: "a", revision: 1 });
  send({ kind: "imagesChanged", libraryId: "b", imageIds: ["1"] });
  send({ kind: "listStale", libraryId: "a" });
  act(() => stateTopics.publishLocal(["vocabulary", "vocabulary:a"]));
  expect(result.current).toBe(1);
  expect(safeChanged.current.mock.calls).toEqual([[true], [false]]);
  expect(invalidate.mock.calls).toEqual([
    [{ kind: "safeConfirmed", on: true, keepSelection: true }],
    [{ kind: "safeConfirmed", on: false, keepSelection: false }],
    [{ kind: "vocabularyInvalidated" }],
    [{ kind: "vocabularyInvalidated" }],
    [{ kind: "listInvalidated" }],
  ]);
});

it("整理提示挂接被拒后不再交付，不影响资料库事件", async () => {
  vi.mocked(onOrganizeWaiting).mockRejectedValueOnce(new Error("listen failed"));
  const { toast, invalidate } = mount();
  await act(async () => {});
  vi.mocked(onOrganizeWaiting).mock.calls[0][0]({ libraryId: "a", finishing: ["b"] });
  vi.mocked(onLibraryEvent).mock.calls[0][0]({ kind: "listStale", libraryId: "a" });
  expect(toast.show).not.toHaveBeenCalled();
  expect(invalidate).toHaveBeenCalledTimes(1);
});

it("卸载后晚到的两份退订各执行一次，重挂后同一事件只处理一次", async () => {
  const library = Promise.withResolvers<() => void>();
  const waiting = Promise.withResolvers<() => void>();
  vi.mocked(onLibraryEvent).mockReturnValueOnce(library.promise);
  vi.mocked(onOrganizeWaiting).mockReturnValueOnce(waiting.promise);
  const first = mount();
  first.unmount();
  const second = mount();
  for (const [send] of vi.mocked(onLibraryEvent).mock.calls) send({ kind: "listStale", libraryId: "a" });
  for (const [send] of vi.mocked(onOrganizeWaiting).mock.calls) send({ libraryId: "a", finishing: ["b"] });
  const stopLibrary = vi.fn();
  const stopWaiting = vi.fn();
  library.resolve(stopLibrary);
  waiting.resolve(stopWaiting);
  await Promise.all([library.promise, waiting.promise]);
  expect(stopLibrary).toHaveBeenCalledTimes(1);
  expect(stopWaiting).toHaveBeenCalledTimes(1);
  expect(first.invalidate).not.toHaveBeenCalled();
  expect(first.toast.show).not.toHaveBeenCalled();
  expect(second.invalidate).toHaveBeenCalledTimes(1);
  expect(second.toast.show).toHaveBeenCalledTimes(1);
});
