import { afterEach, expect, it } from "vitest";
import { logFailure, logRenderError, type RenderSurface, recordUncaughtErrors, resetErrorLogForTest } from "./runLog";
import runLogSource from "./runLog.ts?raw";
import { CommandFailure } from "./ipc/commandError";
import { fakeBackend } from "./test/backend";

let stop: (() => void) | null = null;

afterEach(() => {
  stop?.();
  stop = null;
  resetErrorLogForTest();
});

it("运行日志通过 IPC 模块发送，不直接调用 Tauri", () => {
  expect(runLogSource.match(/@tauri-apps\/api\/core/g) ?? []).toEqual([]);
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
    { level: "error", message: "uncaught" },
    { level: "error", message: "rejection" },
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

function unreadable(): never {
  throw new Error("private.png");
}

it.each([
  ["没有原型", () => Object.create(null)],
  ["toString 抛错", () => ({ toString: unreadable })],
  ["message 读取失败", () => Object.defineProperty(new Error(), "message", { get: unreadable })],
  ["原型读取失败", () => new Proxy({}, { getPrototypeOf: unreadable })],
  [
    "命令错误代码不是字符串",
    () => Object.assign(new CommandFailure({ code: "pinClosed" }), { code: Object.create(null) }),
  ],
] as const)("警告原因%s 时只记一条固定警告，不打断调用方", (_, makeReason) => {
  const calls = backend();
  const reason = makeReason();
  expect(() => logFailure("listen", reason)).not.toThrow();
  expect(calls()).toEqual([{ level: "warn", message: "listen: unknown error" }]);
});

it("警告脱敏时不把自定义错误名或路径发给后端", () => {
  const calls = backend();
  const error = Object.assign(new Error("open /home/artist/sketch.png"), { name: "private.png" });
  logFailure("listen", error);
  expect(calls()).toEqual([{ level: "warn", message: "listen: Error [redacted]" }]);
});

it("警告保留首行、React 编号和长度上限", () => {
  const calls = backend();
  logFailure("listen", "  plugin   gone\nmore");
  logFailure("listen", new Error("Minified React error #418; visit https://react.dev/errors/418"));
  logFailure("listen", "x".repeat(241));
  expect(calls()).toEqual([
    { level: "warn", message: "listen: plugin gone" },
    { level: "warn", message: "listen: Minified React error #418" },
    { level: "warn", message: `listen: ${"x".repeat(240)}...` },
  ]);
});

it("渲染日志只接受已有区域，未知值每次都降级为固定事件", () => {
  const calls = backend();
  const surfaces = [
    "window:main",
    "window:capture",
    "window:desktop-menu",
    "window:guide",
    "window:fidelity-gate",
    "desktop-menu",
    "library-workspace",
    "library-viewer",
    "subscriptions",
    "empty-workspace",
    "create-library-dialog",
    "settings-dialog",
    "legacy-name-wizard",
    "guide",
  ] as const;
  for (const surface of surfaces) logRenderError(surface);
  const unknownSurfaces: unknown[] = [
    "__proto__",
    "window:main ",
    "settings-dialog: libraryNotOpen",
    { command: "synthetic", level: "warn", message: "private" },
    Object.create(null),
  ];
  for (const value of unknownSurfaces) {
    logRenderError(value as RenderSurface);
  }
  expect(calls()).toEqual([
    ...surfaces.map((surface) => ({ level: "error", message: `render:${surface}` })),
    ...unknownSurfaces.map(() => ({ level: "error", message: "render" })),
  ]);
});

it("错误原文里带路径、网址或文件名时整句不记，只留错误类型；带空格的名字也不留下半截", async () => {
  const calls = backend();
  stop = recordUncaughtErrors(window);
  const samples = [
    "读取 C:\\虚构画师\\秘密 角色 草图.png 失败",
    'Failed to load "秘密 角色 草图.png"',
    "无法读取 秘密 角色 草图.png，请重试",
    "open 秘密 图库\\角色.png",
    "无法读取 秘密 角色 草图.procreate",
    "无法读取 秘密 角色.7z",
    "无法打开 秘密 素材.library",
    "open /home/虚构 画师/秘密 角色",
    "fetch http://thumb.localhost/L1/秘密 角色",
  ];
  samples.forEach((text) => {
    logFailure("listen", new TypeError(text));
    window.dispatchEvent(
      new ErrorEvent("error", { message: `Uncaught TypeError: ${text}`, error: new TypeError(text) }),
    );
  });
  const rejection = new Event("unhandledrejection") as PromiseRejectionEvent;
  Object.defineProperty(rejection, "reason", { value: samples[1] });
  window.dispatchEvent(rejection);
  await Promise.resolve();

  const messages = calls().map((args) => String(args.message));
  expect(messages).toHaveLength(samples.length * 2 + 1);
  for (const message of messages) expect(message).not.toMatch(/虚构|画师|秘密|角色|草图|图库|thumb/);
  expect(messages.slice(0, 2)).toEqual(["listen: TypeError [redacted]", "uncaught"]);
  expect(messages.at(-1)).toBe("rejection");
});

it("渲染错误与没接住的错误合起来最多 100 条", async () => {
  const calls = backend();
  stop = recordUncaughtErrors(window);
  for (let i = 0; i < 98; i++) window.dispatchEvent(new ErrorEvent("error"));
  logRenderError("window:main");
  logRenderError("window:main");
  logRenderError("library-viewer");
  window.dispatchEvent(new ErrorEvent("error"));
  await Promise.resolve();

  expect(calls()).toHaveLength(100);
  expect(calls().slice(-2)).toEqual([
    { level: "error", message: "render:window:main" },
    { level: "error", message: "render:window:main" },
  ]);
});

it("无扩展名的姓名、标签、自定义错误名与长扩展名都不进入未捕获错误日志", async () => {
  const calls = backend();
  stop = recordUncaughtErrors(window);
  const message = "用户名 小林 标签 委托 私稿.kinshoko-settings";
  const error = Object.assign(new Error(message), { name: "画师小林-项目A" });
  window.dispatchEvent(new ErrorEvent("error", { message, error }));
  await Promise.resolve();
  expect(calls()).toEqual([{ level: "error", message: "uncaught" }]);
});
