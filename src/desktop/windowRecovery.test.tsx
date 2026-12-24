// 截图框选与钉图菜单窗口都置顶、盖着整台显示器：界面出错时必须能离开，下一次还能用。
import { emit } from "@tauri-apps/api/event";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetErrorLogForTest } from "../runLog";
import { fakeBackend } from "../test/backend";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { CaptureRecovery } from "./CaptureRecovery";
import { DesktopMenuWindow } from "./DesktopMenuWindow";
import * as pinMenu from "./PinMenu";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetErrorLogForTest();
});

it("框选界面出错：Esc 取消这次框选，取消之后才重新挂载", async () => {
  const cancelled = Promise.withResolvers<null>();
  const backend = fakeBackend.typed({
    log_frontend: null,
    frozen_screen: { image: "screen/T1", width: 800, height: 600 },
    cancel_capture: () => cancelled.promise,
  });
  let broken = true;
  function Overlay() {
    if (broken) throw new Error("overlay crash");
    return <div>框选</div>;
  }
  render(
    <ErrorBoundary surface="window:capture" fallback={({ retry }) => <CaptureRecovery retry={retry} />}>
      <Overlay />
    </ErrorBoundary>,
  );
  const dialog = await screen.findByRole("dialog", { name: "无法显示内容" });
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  broken = false;
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(backend.calls("cancel_capture").map((call) => call.args)).toEqual([{ token: "T1" }]));
  expect(screen.queryByText("框选")).toBeNull();
  await act(async () => cancelled.resolve(null));
  expect(await screen.findByText("框选")).toBeTruthy();
});

it("钉图菜单出错：收起这一次，不留东西挡住桌面；下一次右键照常", async () => {
  const open = (generation: number) => ({ generation }) as never;
  const backend = fakeBackend.typed({ log_frontend: null, desktop_menu: open(1), close_desktop_menu: null });
  let broken = true;
  vi.spyOn(pinMenu, "DesktopMenuView").mockImplementation(() => {
    if (broken) throw new Error("menu crash");
    return <div>菜单</div>;
  });
  const { container } = render(<DesktopMenuWindow />);
  await waitFor(() => expect(backend.calls("close_desktop_menu").map((c) => c.args)).toEqual([{ generation: 1 }]));
  expect(container.childElementCount).toBe(0);
  broken = false;
  await act(() => emit("desktop-menu", open(2)));
  expect(await screen.findByText("菜单")).toBeTruthy();
});
