import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCaptureRequest } from "./useCaptureRequest";

const ipc = vi.hoisted(() => ({
  onCollectionRequest: vi.fn<(notify: () => void) => Promise<() => void>>(),
  takeCollectionRequest: vi.fn<() => Promise<string | null>>(() => Promise.resolve(null)),
  logFailure: vi.fn(),
}));
vi.mock("../ipc", () => ipc);
vi.mock("../runLog", () => ipc);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function mount() {
  const show = vi.fn();
  const stop = vi.fn();
  ipc.onCollectionRequest.mockResolvedValueOnce(stop);
  const hook = renderHook(() => useCaptureRequest(show));
  await act(async () => {});
  return { ...hook, show, stop, notify: ipc.onCollectionRequest.mock.calls[0][0] };
}

it("连着两次通知取到 X 和空，仍打开 X 的收藏对话框", async () => {
  const { notify, result, show } = await mount();
  ipc.takeCollectionRequest.mockResolvedValueOnce("X");
  await act(async () => {
    notify();
    notify();
  });
  expect(result.current.request).toEqual({ kind: "collect", id: "X", seq: 1 });
  expect(show).toHaveBeenCalledTimes(1);
});

it("启动补取期间的多次通知只补取一次，依次交付 X、Y，处理 X 不清掉 Y", async () => {
  const first = Promise.withResolvers<string | null>();
  const second = Promise.withResolvers<string | null>();
  ipc.takeCollectionRequest.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const { notify, result } = await mount();
  notify();
  notify();
  expect(ipc.takeCollectionRequest).toHaveBeenCalledTimes(1);
  await act(async () => first.resolve("X"));
  expect(result.current.request).toEqual({ kind: "collect", id: "X", seq: 1 });
  await act(async () => second.resolve("Y"));
  expect(ipc.takeCollectionRequest).toHaveBeenCalledTimes(2);
  act(() => result.current.handled(1));
  expect(result.current.request).toEqual({ kind: "collect", id: "Y", seq: 2 });
  act(() => result.current.handled(2));
  expect(result.current.request).toBeNull();
});

it("卸载后忽略迟到的回包和通知，也不再补取", async () => {
  const first = Promise.withResolvers<string | null>();
  ipc.takeCollectionRequest.mockReturnValueOnce(first.promise);
  const { notify, unmount, show, stop } = await mount();
  notify();
  unmount();
  notify();
  await act(async () => first.resolve("X"));
  expect(stop).toHaveBeenCalledOnce();
  expect(show).not.toHaveBeenCalled();
  expect(ipc.takeCollectionRequest).toHaveBeenCalledTimes(1);
});

it("监听挂接失败记日志，不取走请求", async () => {
  const error = new Error("listen failed");
  ipc.onCollectionRequest.mockRejectedValueOnce(error);
  renderHook(() => useCaptureRequest(vi.fn()));
  await act(async () => {});
  expect(ipc.logFailure).toHaveBeenCalledWith(expect.any(String), error);
  expect(ipc.takeCollectionRequest).not.toHaveBeenCalled();
});

it("监听在卸载后才挂好，立即退订且不启动补取", async () => {
  const attached = Promise.withResolvers<() => void>();
  const stop = vi.fn();
  ipc.onCollectionRequest.mockReturnValueOnce(attached.promise);
  const { unmount } = renderHook(() => useCaptureRequest(vi.fn()));
  expect(ipc.takeCollectionRequest).not.toHaveBeenCalled();
  unmount();
  await act(async () => attached.resolve(stop));
  expect(stop).toHaveBeenCalledOnce();
  expect(ipc.takeCollectionRequest).not.toHaveBeenCalled();
});

it("取走失败记日志，期间收到的通知仍会补取", async () => {
  const error = new Error("take failed");
  const { notify, result } = await mount();
  ipc.takeCollectionRequest.mockRejectedValueOnce(error).mockResolvedValueOnce("Y");
  await act(async () => {
    notify();
    notify();
  });
  expect(ipc.logFailure).toHaveBeenCalledWith(expect.any(String), error);
  expect(result.current.request).toEqual({ kind: "collect", id: "Y", seq: 1 });
});
