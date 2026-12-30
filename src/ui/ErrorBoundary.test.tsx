import { useRef } from "react";
import { emit } from "@tauri-apps/api/event";
import { CaptureOverlay } from "../desktop/CaptureOverlay";
import * as ipc from "../ipc";
import { useViewerViewport } from "../viewer/useViewerViewport";
import * as tauri from "@tauri-apps/api/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommandFailure } from "../ipc/commandError";
import { i18n } from "../i18n/instance";
import { recordUncaughtErrors, type RenderSurface, resetErrorLogForTest } from "../runLog";
import { fakeBackend } from "../test/backend";
import { ErrorBoundary } from "./ErrorBoundary";
import { RecoveryDialog, RecoveryNotice } from "./Recovery";
import { recoveryText } from "./recoveryText";

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return { ...core, invoke: vi.fn(core.invoke) };
});

let consoleError: ReturnType<typeof vi.spyOn>;
let stop: () => void;

beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  stop = recordUncaughtErrors(window);
});
afterEach(() => {
  cleanup();
  stop();
  consoleError.mockRestore();
  resetErrorLogForTest();
});

function Boom({ error }: { error: unknown }) {
  if (error !== null) throw error;
  return <div>healthy content</div>;
}
const boundary = (error: unknown, resetKey?: unknown, onCatch?: () => void, surface: RenderSurface = "window:main") => (
  <ErrorBoundary
    surface={surface}
    resetKey={resetKey}
    onCatch={onCatch}
    fallback={({ retry }) => <RecoveryNotice title="无法显示" actions={[{ label: "重试", onClick: retry }]} />}
  >
    <Boom error={typeof error === "string" ? new Error(error) : error} />
  </ErrorBoundary>
);

it("正常渲染不记日志也不触发恢复", () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const onCatch = vi.fn();
  render(boundary(null, 1, onCatch));
  expect(screen.getByText("healthy content")).toBeTruthy();
  expect(onCatch).not.toHaveBeenCalled();
  expect(fake.calls()).toEqual([]);
});

it.each([
  ["settings-dialog", new CommandFailure({ code: "libraryNotOpen" }), "render:settings-dialog"],
  ["window:main", new Error("synthetic private label\nstack"), "render:window:main"],
  [
    "library-viewer",
    Object.assign(new Error("private.png"), { name: "SyntheticPrivateName" }),
    "render:library-viewer",
  ],
  ["window:main: private" as RenderSurface, new Error("boom"), "render"],
] as const)("渲染失败只发送固定事件和已知区域 %s", (surface, error, message) => {
  const fake = fakeBackend.typed({ log_frontend: null });
  render(boundary(error, 1, undefined, surface));
  expect(fake.calls()).toEqual([{ command: "log_frontend", args: { level: "error", message } }]);
});

it("无法转成字符串的异常也能通知调用方并重试", () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const onCatch = vi.fn();
  // React 开发版的报错输出不参与异常转换。
  const { rerender } = render(boundary(Object.create(null), 1, onCatch), { onCaughtError: () => {} });
  expect(onCatch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(fake.calls()).toEqual([{ command: "log_frontend", args: { level: "error", message: "render:window:main" } }]);
  rerender(boundary(null, 1, onCatch));
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(screen.getByText("healthy content")).toBeTruthy();
});

it.each([
  ["结构化", { code: "system", detail: "synthetic transport detail" }],
  ["字符串", "synthetic transport failure"],
] as const)("日志传输收到%s拒绝时只发送一次，不影响恢复和复位", async (_, reason) => {
  const fake = fakeBackend.typed({ log_frontend: () => Promise.reject(reason) });
  const onCatch = vi.fn();
  const { rerender } = render(boundary("boom", 1, onCatch));
  await act(async () => {});
  expect(onCatch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert")).toBeTruthy();
  rerender(boundary(null, 2));
  expect(screen.getByText("healthy content")).toBeTruthy();
  expect(fake.calls()).toEqual([{ command: "log_frontend", args: { level: "error", message: "render:window:main" } }]);
});

it("日志传输同步抛错也只发送一次，恢复和复位照常", async () => {
  const send = vi
    .mocked(tauri.invoke)
    .mockClear()
    .mockImplementationOnce(() => {
      throw new Error("synthetic transport failure");
    });
  try {
    const onCatch = vi.fn();
    const { rerender } = render(boundary("boom", 1, onCatch));
    expect(onCatch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toBeTruthy();
    rerender(boundary(null, 2));
    expect(screen.getByText("healthy content")).toBeTruthy();
    await act(async () => {});
    expect(send.mock.calls).toEqual([["log_frontend", { level: "error", message: "render:window:main" }]]);
  } finally {
    send.mockRestore();
  }
});

it("恢复回调自身失败仍由外层接住", () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  render(
    <ErrorBoundary surface="window:main" fallback={() => <div>outer recovery</div>}>
      {boundary(
        "boom",
        1,
        () => {
          throw new Error("synthetic recovery failure");
        },
        "library-workspace",
      )}
    </ErrorBoundary>,
  );
  expect(screen.getByText("outer recovery")).toBeTruthy();
  expect(fake.calls("log_frontend").map((call) => call.args)).toEqual([
    { level: "error", message: "render:library-workspace" },
    { level: "error", message: "render:window:main" },
  ]);
});

it("接住渲染错误：换成恢复界面、告诉调用方，界面上没有错误原文；修好后重试恢复", () => {
  fakeBackend.typed({ log_frontend: null });
  const onCatch = vi.fn();
  const { rerender } = render(boundary("TypeError at C:\\Users\\artist\\file.tsx:42", 1, onCatch));
  const card = screen.getByRole("alert", { name: "无法显示" });
  expect(card.textContent).toBe("无法显示重试");
  expect(onCatch).toHaveBeenCalledTimes(1);

  rerender(boundary(null, 1, onCatch));
  expect(screen.queryByText("healthy content")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(screen.getByText("healthy content")).toBeTruthy();
});

it("resetKey 变了就自动重试", () => {
  fakeBackend.typed({ log_frontend: null });
  const { rerender } = render(boundary("boom", 1));
  expect(screen.getByRole("alert")).toBeTruthy();
  rerender(boundary(null, 2));
  expect(screen.getByText("healthy content")).toBeTruthy();
});

it.each(["开启", "清除"])("%s日志后不回放旧故障，恢复后同区新故障仍会记录", (action) => {
  let enabled = action === "清除";
  const retained: string[] = [];
  const fake = fakeBackend.typed({
    log_frontend: ({ message }) => {
      if (enabled) retained.push(message);
      return null;
    },
  });
  const onCatch = vi.fn();
  const settings = (error: string | null) => boundary(error, 1, onCatch, "settings-dialog");
  const event = { command: "log_frontend", args: { level: "error", message: "render:settings-dialog" } };
  const { rerender } = render(settings("first"));
  expect(fake.calls()).toEqual([event]);
  expect(retained).toEqual(enabled ? ["render:settings-dialog"] : []);

  if (action === "开启") enabled = true;
  else retained.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(onCatch).toHaveBeenCalledTimes(2);
  expect(fake.calls()).toEqual([event]);
  expect(retained).toEqual([]);

  rerender(settings(null));
  expect(screen.getByRole("alert")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(screen.getByText("healthy content")).toBeTruthy();
  expect(fake.calls()).toEqual([event]);
  expect(retained).toEqual([]);

  rerender(settings("second"));
  expect(onCatch).toHaveBeenCalledTimes(3);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect({ sent: fake.calls(), retained }).toEqual({ sent: [event, event], retained: ["render:settings-dialog"] });
});

it("持续失败时手动重试和自动复位都通知调用方，日志只记一次", () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const onCatch = vi.fn();
  const { rerender } = render(boundary("boom", 1, onCatch));
  rerender(boundary("boom", 1, onCatch));
  expect(onCatch).toHaveBeenCalledTimes(1);

  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(onCatch).toHaveBeenCalledTimes(4);
  rerender(boundary("another", 2, onCatch));
  expect(onCatch).toHaveBeenCalledTimes(5);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(fake.calls()).toEqual([{ command: "log_frontend", args: { level: "error", message: "render:window:main" } }]);
});

it.each(["手动重试", "自动复位"])("%s成功后再抛同一异常也算新故障", (action) => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const failure = new Error("synthetic failure");
  const event = { command: "log_frontend", args: { level: "error", message: "render:window:main" } };
  const { rerender } = render(boundary(failure, 1));
  const next = action === "自动复位" ? 2 : 1;
  rerender(boundary(null, next));
  if (action === "手动重试") fireEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(screen.getByText("healthy content")).toBeTruthy();
  expect(fake.calls()).toEqual([event]);
  rerender(boundary(failure, next));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(fake.calls()).toEqual([event, event]);
});

it("从正常页面切换到出错的页面只报一次", () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const { rerender } = render(boundary(null, 1));
  rerender(boundary("boom", 2));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(fake.calls()).toEqual([{ command: "log_frontend", args: { level: "error", message: "render:window:main" } }]);
});

it("同名区域的独立实例和重新挂载各自报告", () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const { unmount } = render(
    <>
      {boundary("boom")}
      {boundary("boom")}
    </>,
  );
  expect(screen.getAllByRole("alert")).toHaveLength(2);
  expect(fake.calls("log_frontend")).toHaveLength(2);
  unmount();
  render(boundary("boom"));
  expect(fake.calls("log_frontend")).toHaveLength(3);
});

it("对话框的恢复界面没开着时不显示，点右上角关闭交给调用方", () => {
  const onClose = vi.fn();
  const { rerender } = render(<RecoveryDialog open={false} onClose={onClose} retry={() => {}} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(<RecoveryDialog open onClose={onClose} retry={() => {}} />);
  expect(screen.getByRole("dialog", { name: "无法显示内容" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("文案分块没取到时用随界面打包的中英文", () => {
  const exists = vi.spyOn(i18n, "exists").mockReturnValue(false);
  const language = i18n.language;
  try {
    i18n.language = "en";
    expect(recoveryText("renderPage")).toBe("Couldn't show this page");
    i18n.language = "zh-CN";
    expect(recoveryText("renderPage")).toBe("无法显示这一页");
  } finally {
    i18n.language = language;
    exists.mockRestore();
  }
});

function ViewerStage() {
  const stage = useRef<HTMLDivElement>(null);
  useViewerViewport(stage);
  return <div ref={stage} />;
}

it.each([
  ["library-viewer", 3, 0],
  ["window:capture", 2, 0],
  ["library-viewer", 3, 98],
  ["window:capture", 2, 98],
] as const)("%s keeps one report across %i unsuccessful retries after %i events", async (surface, retries, prior) => {
  const fake = fakeBackend.typed({
    log_frontend: null,
    frozen_screen: { image: "screen/T1", width: 800, height: 600 },
  });
  const failure = new Error("persistent failure");
  const fail = (): never => {
    throw failure;
  };
  const viewer = surface === "library-viewer";
  const fault = viewer
    ? vi.spyOn(ResizeObserver.prototype, "observe").mockImplementation(fail)
    : vi.spyOn(ipc, "captureUrl").mockImplementation(fail);
  const reports = () => fake.calls("log_frontend").map((call) => call.args.message);
  try {
    for (let i = 0; i < prior; i++) window.dispatchEvent(new Event("error"));
    const onCatch = vi.fn();
    render(
      <ErrorBoundary
        surface={surface}
        onCatch={onCatch}
        fallback={({ retry }) => (
          <button type="button" onClick={retry}>
            retry
          </button>
        )}
      >
        {viewer ? <ViewerStage /> : <CaptureOverlay />}
      </ErrorBoundary>,
    );
    const counts = [];
    for (let attempt = 0; attempt <= retries; attempt++) {
      const button = await screen.findByRole("button", { name: "retry" });
      expect(onCatch).toHaveBeenCalledTimes(attempt + 1);
      counts.push(reports().length - prior);
      if (attempt < retries) fireEvent.click(button);
    }
    window.dispatchEvent(new Event("unhandledrejection"));
    expect.soft(counts).toEqual(Array(retries + 1).fill(1));
    expect(reports().slice(prior)).toEqual([`render:${surface}`, "rejection"]);
  } finally {
    fault.mockRestore();
  }
});

it("reports a new capture failure after the frozen screen rendered", async () => {
  const fake = fakeBackend.typed({
    log_frontend: null,
    frozen_screen: { image: "screen/T1", width: 800, height: 600 },
  });
  const failure = new Error("capture failure");
  let broken = true;
  const url = vi.spyOn(ipc, "captureUrl").mockImplementation(() => {
    if (broken) throw failure;
    return "capture://localhost/screen/T1";
  });
  try {
    render(
      <ErrorBoundary
        surface="window:capture"
        fallback={({ retry }) => (
          <button type="button" onClick={retry}>
            retry
          </button>
        )}
      >
        <CaptureOverlay />
      </ErrorBoundary>,
    );
    const retry = await screen.findByRole("button", { name: "retry" });
    broken = false;
    fireEvent.click(retry);
    expect(await screen.findByAltText("")).toBeTruthy();
    broken = true;
    await act(() => emit("capture-session"));
    expect(await screen.findByRole("button", { name: "retry" })).toBeTruthy();
    expect(fake.calls("log_frontend")).toHaveLength(2);
  } finally {
    url.mockRestore();
  }
});

it("counts only successful menu generations as recovery", () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const failure = new Error("menu failure");
  const menu = (generation: number | null, broken = true) => (
    <ErrorBoundary surface="desktop-menu" resetKey={generation} fallback={() => null}>
      <Boom error={broken ? failure : null} />
    </ErrorBoundary>
  );
  const { rerender } = render(menu(1));
  rerender(menu(null, false));
  rerender(menu(2));
  expect(fake.calls("log_frontend")).toHaveLength(1);
  rerender(menu(3, false));
  expect(screen.getByText("healthy content")).toBeTruthy();
  rerender(menu(4));
  expect(fake.calls("log_frontend")).toHaveLength(2);
});
