import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { useSafeMode } from "./useSafeMode";

afterEach(cleanup);

const wrapper = ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider>;

describe("安全模式开关的点击次数", () => {
  it("快速点两下：开关回到原样，次数照记两次；另一处和重新挂载都从头记", async () => {
    fakeBackend({ set_safe_mode: () => new Promise<never>(() => {}) });
    const first = renderHook(() => useSafeMode(), { wrapper });
    const second = renderHook(() => useSafeMode(), { wrapper });
    const before = first.result.current.safe;

    act(() => first.result.current.toggleSafe());
    act(() => first.result.current.toggleSafe());
    expect(first.result.current.safe).toBe(before);
    expect(first.result.current.safeToggles).toBe(2);
    expect(second.result.current.safeToggles).toBe(0);

    first.unmount();
    expect(renderHook(() => useSafeMode(), { wrapper }).result.current.safeToggles).toBe(0);
  });
});

it("关闭失败后的校准跨过两次成功切换才返回，不撤销最新的开启", async () => {
  const old = Promise.withResolvers<boolean>();
  const backend = fakeBackend.typed({ set_safe_mode: () => Promise.reject({ code: "io" }) });
  const { result } = renderHook(() => useSafeMode(), { wrapper });
  await act(async () => {});
  backend.on("safe_mode", () => old.promise);
  await act(async () => result.current.toggleSafe());
  expect(result.current).toMatchObject({ safe: true, lensSafe: true });
  backend.on("set_safe_mode", ({ on }) => on);
  await act(async () => result.current.toggleSafe());
  expect(result.current.lensSafe).toBe(false);
  await act(async () => result.current.toggleSafe());
  await act(async () => old.resolve(false));
  expect(result.current).toMatchObject({ safe: true, lensSafe: true, safeToggles: 3 });
});

it("开启写入和校准都失败时，不沿用之前的关闭", async () => {
  const fail = () => Promise.reject({ code: "io" });
  const backend = fakeBackend.typed({ safe_mode: false, set_safe_mode: fail });
  const { result } = renderHook(() => useSafeMode(), { wrapper });
  await act(async () => {});
  expect(result.current.lensSafe).toBe(false);
  backend.on("safe_mode", fail);
  await act(async () => result.current.toggleSafe());
  expect(result.current).toMatchObject({ safe: true, lensSafe: true });
});
