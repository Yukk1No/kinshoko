import { afterEach, expect, it, vi } from "vitest";
import warmup from "../../src-tauri/src/desktop/capture/warmup.js?raw";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("waits for the splash to leave, then for the main page to be idle", async () => {
  vi.useFakeTimers();
  const invoke = vi.fn();
  const idle = vi.fn();
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  vi.stubGlobal("requestIdleCallback", idle);
  let mark!: (entries: { getEntriesByName: (name: string) => unknown[] }) => void;
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(callback: typeof mark) {
        mark = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const splash = document.createElement("div");
  splash.className = "startup-splash";
  document.body.append(splash);
  window.eval(warmup);
  mark({ getEntriesByName: (name) => (name === "startup-exit-start" ? [{}] : []) });
  vi.advanceTimersByTime(10_000);
  expect(idle).not.toHaveBeenCalled();
  splash.remove();
  await Promise.resolve();
  vi.advanceTimersByTime(3999);
  expect(idle).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(idle).toHaveBeenCalledOnce();
  expect(invoke).not.toHaveBeenCalled();
  idle.mock.calls[0][0]();
  expect(invoke).toHaveBeenCalledWith("plugin:event|emit", { event: "capture-warmup", payload: null });
});
