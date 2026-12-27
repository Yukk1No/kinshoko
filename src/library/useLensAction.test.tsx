import { beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { fakeBackend } from "../test/backend";
import { useLensAction } from "./useLensAction";

beforeEach(() => {
  fakeBackend.typed({});
});

async function start() {
  const onLensChange = vi.fn();
  const accept = vi.fn();
  const hook = renderHook(() => useLensAction(onLensChange));
  await act(async () => {});
  const begin = () => {
    const reply = Promise.withResolvers<string>();
    act(() => void hook.result.current.run(() => reply.promise, accept));
    return reply;
  };
  return { hook, onLensChange, accept, begin };
}

it("安全模式切换后，迟到的结果与失败都作废，并让调用方清掉旧视角", async () => {
  const { hook, onLensChange, accept, begin } = await start();
  for (const settle of ["resolve", "reject"] as const) {
    const reply = begin();
    expect(hook.result.current.busy).toBe(true);
    await act(() => emit("safe-mode-setting", true));
    expect(hook.result.current.busy).toBe(false);
    await act(async () => reply[settle]("旧视角"));
    expect(hook.result.current.error).toBeNull();
  }
  expect(accept).not.toHaveBeenCalled();
  expect(onLensChange).toHaveBeenCalledTimes(2);
});

it("连着做两次只认后一次；先一次的失败不盖掉它，也不提前结束忙碌", async () => {
  const { hook, accept, begin } = await start();
  const first = begin();
  const second = begin();
  await act(async () => first.reject({ code: "system", detail: "先" }));
  expect(hook.result.current).toMatchObject({ busy: true, error: null });
  await act(async () => second.resolve("后"));
  expect(accept.mock.calls).toEqual([["后"]]);
  expect(hook.result.current.busy).toBe(false);
});

it("失败时写明原因，下一次开始时清掉；卸下后的结果不再接受", async () => {
  const { hook, accept, begin } = await start();
  await act(async () => begin().reject({ code: "message", message: "被占用" }));
  expect(hook.result.current.error).toContain("被占用");
  const last = begin();
  expect(hook.result.current.error).toBeNull();
  hook.unmount();
  await act(async () => last.resolve("晚了"));
  expect(accept).not.toHaveBeenCalled();
});
