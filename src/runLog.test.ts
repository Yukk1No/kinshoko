import { afterEach, expect, it } from "vitest";
import { logFailure, logRenderError, recordUncaughtErrors, resetErrorLogForTest } from "./runLog";
import { CommandFailure } from "./ipc/commandError";
import { fakeBackend } from "./test/backend";

let stop: (() => void) | null = null;

afterEach(() => {
  stop?.();
  stop = null;
  resetErrorLogForTest();
});

/** 记进运行日志的每一条。 */
function backend() {
  const fake = fakeBackend.typed({ log_frontend: null });
  return () => fake.calls("log_frontend").map((call) => call.args);
}

it("界面里没有接住的错误与被拒绝的 Promise 记进运行日志", async () => {
  const calls = backend();
  stop = recordUncaughtErrors(window);

  window.dispatchEvent(
    new ErrorEvent("error", { message: "TypeError: x is undefined", error: new TypeError("x is undefined") }),
  );
  const rejection = new Event("unhandledrejection") as PromiseRejectionEvent;
  Object.defineProperty(rejection, "reason", { value: new Error("读取失败") });
  window.dispatchEvent(rejection);
  await Promise.resolve();

  expect(calls()).toEqual([
    { level: "error", message: "TypeError: x is undefined" },
    { level: "error", message: "Unhandled promise rejection: 读取失败" },
  ]);
});

it("出错循环时每次加载最多记 100 条", async () => {
  const calls = backend();
  stop = recordUncaughtErrors(window);

  for (let i = 0; i < 150; i++) window.dispatchEvent(new ErrorEvent("error", { message: `第 ${i} 次` }));
  await Promise.resolve();

  expect(calls()).toHaveLength(100);
});

it("界面无从提示的失败记一条警告：命令失败只记错误代码（#529）", async () => {
  const calls = backend();
  logFailure("window control", new CommandFailure({ code: "pinClosed" }));
  logFailure("listen", new Error("event plugin gone"));
  await Promise.resolve();

  expect(calls()).toEqual([
    { level: "warn", message: "window control: pinClosed" },
    { level: "warn", message: "listen: event plugin gone" },
  ]);
});

it("渲染错误记录区域名与脱敏后的单行说明，并遵守 100 条上限", async () => {
  const calls = backend();
  logRenderError(
    "library-viewer",
    new Error("Cannot read C:\\Users\\artist\\work.png\nat Viewer (/src/viewer.tsx:10)"),
  );
  logRenderError("settings-dialog", new CommandFailure({ code: "libraryNotOpen" }));
  await Promise.resolve();

  expect(calls()).toEqual([
    { level: "error", message: "render:library-viewer: Cannot read [path]" },
    { level: "error", message: "render:settings-dialog: libraryNotOpen" },
  ]);

  for (let i = 0; i < 120; i++) logRenderError("window:main", new Error(`loop ${i}`));
  await Promise.resolve();

  expect(calls()).toHaveLength(100);
});

it("渲染错误与没接住的错误合起来最多 100 条", async () => {
  const calls = backend();
  stop = recordUncaughtErrors(window);
  for (let i = 0; i < 60; i++) {
    logRenderError("window:main", new Error(`loop ${i}`));
    window.dispatchEvent(new ErrorEvent("error", { message: `第 ${i} 次` }));
  }
  await Promise.resolve();

  expect(calls()).toHaveLength(100);
});
