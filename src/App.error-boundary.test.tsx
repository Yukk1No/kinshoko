import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend, calls, doubleClick, library } from "./App.fixtures";
import { mount } from "./entries/bootstrap";
import { resetRenderErrorLogCountForTest } from "./runLog";
import * as mainSettingsModule from "./shell/MainSettingsDialog";
import * as subscriptionModule from "./subscriptions/SubscriptionSection";
import { fakeBackend } from "./test/backend";
import * as viewerModule from "./viewer/Viewer";

describe("两层错误边界集成", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
    vi.restoreAllMocks();
    resetRenderErrorLogCountForTest();
    cleanup();
  });

  it("Viewer 渲染异常被查看器边界隔离：图片墙留在后面，关闭后回到图片墙并写日志", async () => {
    backend(library);
    const viewerSpy = vi.spyOn(viewerModule, "Viewer").mockImplementation(() => {
      throw new Error("viewer crash at /Users/test/viewer.tsx:12");
    });

    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector('[data-id="a"]')!);

    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-error-surface")).toBe("library-viewer");
    expect(within(alert).getByRole("button", { name: "重试" })).toBeTruthy();
    expect(within(alert).getByRole("button", { name: "关闭" })).toBeTruthy();
    expect(screen.getByRole("listbox", { name: "图片墙" })).toBeTruthy();

    fireEvent.click(within(alert).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("listbox", { name: "图片墙" })).toBeTruthy();

    const logs = calls().filter((c) => c.command === "log_frontend");
    expect(
      logs.some((c) => String((c.args as { message?: string }).message).startsWith("render:library-viewer:")),
    ).toBe(true);
    viewerSpy.mockRestore();
  });

  it("MainSettingsDialog 渲染异常被隔离：左栏与图库仍可用，关闭后自动复位", async () => {
    backend(library);
    let failSettings = true;
    const settingsSpy = vi.spyOn(mainSettingsModule, "MainSettingsDialog").mockImplementation((props) => {
      if (props.open && failSettings) throw new Error("settings render failed");
      return props.open ? <div role="dialog">settings ok</div> : <></>;
    });

    render(<App />);
    await screen.findAllByRole("img");

    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.getAttribute("data-error-surface")).toBe("settings-dialog");
    expect(screen.getByRole("listbox", { name: "图片墙" })).toBeTruthy();

    failSettings = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(await screen.findByText("settings ok")).toBeTruthy();
    settingsSpy.mockRestore();
  });

  it("SubscriptionSection 渲染异常被隔离：左栏与图片墙仍可用", async () => {
    backend(library);
    const subSpy = vi.spyOn(subscriptionModule, "SubscriptionSection").mockImplementation(() => {
      throw new Error("subscriptions render failed");
    });

    render(<App />);
    await screen.findAllByRole("img");

    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-error-surface")).toBe("subscriptions");
    expect(screen.getByRole("button", { name: "设置" })).toBeTruthy();
    expect(screen.getByRole("listbox", { name: "图片墙" })).toBeTruthy();
    subSpy.mockRestore();
  });

  it("bootstrap.mount() 的顶层边界接住整窗崩溃，显示重新载入卡片而非白屏", async () => {
    const fake = fakeBackend.typed({ log_frontend: null });
    const host = document.createElement("div");
    host.id = "root";
    document.body.appendChild(host);

    function BrokenWindow(): never {
      throw new Error("top-level crash");
    }

    try {
      await act(async () => {
        mount(<BrokenWindow />);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      const alert = await waitFor(() => {
        const node = host.querySelector('[role="alert"]');
        expect(node).not.toBeNull();
        return node as HTMLElement;
      });
      expect(alert.getAttribute("data-error-surface")).toMatch(/^window:/);
      expect(alert.textContent).not.toContain("top-level crash");
      expect(host.querySelector("button.is-primary")).not.toBeNull();
      expect(
        fake
          .calls("log_frontend")
          .some((call) => String((call.args as { message?: string }).message).includes("top-level crash")),
      ).toBe(true);
    } finally {
      host.remove();
    }
  });
});
