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
