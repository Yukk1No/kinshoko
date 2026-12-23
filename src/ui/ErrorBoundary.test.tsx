import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../i18n/instance";
import { resetRenderErrorLogCountForTest } from "../runLog";
import { fakeBackend } from "../test/backend";
import { ErrorBoundary } from "./ErrorBoundary";

function Boom({ shouldThrow, message = "render boom" }: { shouldThrow: boolean; message?: string }) {
  if (shouldThrow) throw new Error(message);
  return <div>healthy content</div>;
}

describe("ErrorBoundary", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
    resetRenderErrorLogCountForTest();
    cleanup();
  });

  it("整窗边界接住渲染异常：显示重新载入与重试，写脱敏日志，不暴露原始错误信息", async () => {
    const fake = fakeBackend.typed({ log_frontend: null });
    const onReload = vi.fn();
    const { rerender } = render(
      <ErrorBoundary surface="window:main" variant="root" onReload={onReload}>
        <Boom shouldThrow message="TypeError at C:\\Users\\artist\\secret\\file.tsx:42" />
      </ErrorBoundary>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toBeTruthy();
    expect(alert.textContent).not.toContain("TypeError");
    expect(alert.textContent).not.toContain("C:\\Users");

    const reloadBtn = screen.getByRole("button", { name: "重新载入" });
    fireEvent.click(reloadBtn);
    expect(onReload).toHaveBeenCalledTimes(1);

    await Promise.resolve();
    expect(fake.calls("log_frontend").map((call) => call.args)).toEqual([
      { level: "error", message: "render:window:main: TypeError at [path]" },
    ]);

    rerender(
      <ErrorBoundary surface="window:main" variant="root" onReload={onReload}>
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(screen.getByText("healthy content")).toBeTruthy();
  });

  it("局部边界支持 resetKey 自动恢复与关闭按钮", () => {
    fakeBackend.typed({ log_frontend: null });
    const onClose = vi.fn();
    const { rerender } = render(
      <ErrorBoundary surface="library-viewer" variant="viewer" resetKey="card-1" onClose={onClose}>
        <Boom shouldThrow />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();

    rerender(
      <ErrorBoundary surface="library-viewer" variant="viewer" resetKey="card-2" onClose={onClose}>
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText("healthy content")).toBeTruthy();

    rerender(
      <ErrorBoundary surface="library-viewer" variant="viewer" resetKey="card-3" onClose={onClose}>
        <Boom shouldThrow />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("文案分块未加载时退回内置中英文后备文案", () => {
    fakeBackend.typed({ log_frontend: null });
    const existsSpy = vi.spyOn(i18n, "exists").mockReturnValue(false);
    const originalLang = i18n.language;

    try {
      Object.defineProperty(i18n, "language", { configurable: true, value: "en" });
      const { unmount } = render(
        <ErrorBoundary surface="settings-dialog" variant="dialog" onClose={() => {}}>
          <Boom shouldThrow />
        </ErrorBoundary>,
      );
      expect(screen.getByText("This dialog could not load")).toBeTruthy();
      expect(screen.getByText("Your library and search filters are still intact.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
      unmount();

      Object.defineProperty(i18n, "language", { configurable: true, value: "zh-CN" });
      render(
        <ErrorBoundary surface="settings-dialog" variant="dialog" onClose={() => {}}>
          <Boom shouldThrow />
        </ErrorBoundary>,
      );
      expect(screen.getByText("这个窗口未能显示")).toBeTruthy();
      expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
    } finally {
      Object.defineProperty(i18n, "language", { configurable: true, value: originalLang });
      existsSpy.mockRestore();
    }
  });
});
