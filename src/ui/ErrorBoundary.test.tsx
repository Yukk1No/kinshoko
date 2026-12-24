import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "../i18n/instance";
import { recordUncaughtErrors, resetErrorLogForTest } from "../runLog";
import { fakeBackend } from "../test/backend";
import { ErrorBoundary } from "./ErrorBoundary";
import { RecoveryDialog, RecoveryNotice } from "./Recovery";
import { recoveryText } from "./recoveryText";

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

function Boom({ message }: { message: string | null }) {
  if (message !== null) throw new Error(message);
  return <div>healthy content</div>;
}
const boundary = (message: string | null, resetKey?: unknown, onCatch?: () => void) => (
  <ErrorBoundary
    surface="window:main"
    resetKey={resetKey}
    onCatch={onCatch}
    fallback={({ retry }) => <RecoveryNotice title="无法显示" actions={[{ label: "重试", onClick: retry }]} />}
  >
    <Boom message={message} />
  </ErrorBoundary>
);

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

it("同一个错误只报一次：没接住的错误那一路不重复，重试与换页后再出错也不重复；换了错误才再记", async () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const { rerender } = render(boundary("boom at C:\\Users\\artist\\file.tsx", 1));
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "重试" }));
  rerender(boundary("boom at C:\\Users\\artist\\file.tsx", 2));
  await Promise.resolve();
  expect(fake.calls("log_frontend").map((call) => call.args)).toEqual([
    { level: "error", message: "render:window:main: Error [redacted]" },
  ]);
  rerender(boundary("another", 3));
  await Promise.resolve();
  expect(fake.calls("log_frontend")).toHaveLength(2);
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
