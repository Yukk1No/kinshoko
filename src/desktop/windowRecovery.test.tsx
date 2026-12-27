// 截图框选与钉图菜单窗口都置顶、盖着整台显示器：界面出错时必须能离开，下一次还能用。
import { emit } from "@tauri-apps/api/event";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetErrorLogForTest } from "../runLog";
import { fakeBackend } from "../test/backend";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import * as ipc from "../ipc";
import { CaptureOverlay } from "./CaptureOverlay";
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
    capture_ready: null,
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

/** 框选界面一直出错，换上恢复界面。 */
function crashedCapture() {
  const mounts = { count: 0 };
  function Overlay(): never {
    mounts.count++;
    throw new Error("overlay crash");
  }
  render(
    <ErrorBoundary surface="window:capture" fallback={({ retry }) => <CaptureRecovery retry={retry} />}>
      <Overlay />
    </ErrorBoundary>,
  );
  return mounts;
}
const retryButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "重试" });

it("取消框选失败：留在恢复界面、不重新挂载，记一条日志，可以再取消一次", async () => {
  let fail = true;
  const backend = fakeBackend.typed({
    log_frontend: null,
    frozen_screen: { image: "screen/T1", width: 800, height: 600 },
    capture_ready: null,
    cancel_capture: () => (fail ? Promise.reject(new Error("ipc down")) : null),
  });
  const mounts = crashedCapture();
  await screen.findByRole("dialog", { name: "无法显示内容" });
  const before = mounts.count;
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() =>
    expect(backend.calls("log_frontend").map((c) => c.args.message)).toContain("leaveCapture: ipc down"),
  );
  await act(async () => {});
  expect(mounts.count).toBe(before);
  expect(screen.getByRole("dialog", { name: "无法显示内容" })).toBeTruthy();
  expect(retryButton().disabled).toBe(false);

  fail = false;
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(mounts.count).toBeGreaterThan(before));
  expect(backend.calls("cancel_capture")).toHaveLength(2);
});

it("正在取消时重试不可点，再按 Esc 也不重复取消", async () => {
  const cancelled = Promise.withResolvers<null>();
  const backend = fakeBackend.typed({
    log_frontend: null,
    frozen_screen: { image: "screen/T1", width: 800, height: 600 },
    capture_ready: null,
    cancel_capture: () => cancelled.promise,
  });
  const mounts = crashedCapture();
  const dialog = await screen.findByRole("dialog", { name: "无法显示内容" });
  const before = mounts.count;
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(backend.calls("cancel_capture")).toHaveLength(1));
  expect(retryButton().disabled).toBe(true);
  fireEvent.click(retryButton());
  fireEvent.keyDown(dialog, { key: "Escape" });
  await act(async () => {});
  expect(backend.calls("cancel_capture")).toHaveLength(1);
  expect(mounts.count).toBe(before);
  await act(async () => cancelled.resolve(null));
});

it("冻结的屏幕还没画出来就出错：窗口还藏着，恢复界面让它显示；没有进行中的框选时不显示窗口", async () => {
  let active = true;
  const backend = fakeBackend.typed({
    log_frontend: null,
    frozen_screen: () => (active ? { image: "screen/T1", width: 800, height: 600 } : null),
    capture_ready: null,
  });
  crashedCapture();
  await waitFor(() => expect(backend.calls("capture_ready").map((c) => c.args)).toEqual([{ token: "T1" }]));

  cleanup();
  active = false;
  crashedCapture();
  await waitFor(() => expect(backend.calls("frozen_screen")).toHaveLength(2));
  await act(async () => {});
  expect(backend.calls("capture_ready")).toHaveLength(1);
});

it("框选界面出错后不再自称能接收截图：再按截图键时，原生端据此重建窗口", async () => {
  fakeBackend.typed({
    log_frontend: null,
    frozen_screen: { image: "screen/T1", width: 800, height: 600 },
    capture_ready: null,
  });
  vi.spyOn(ipc, "captureUrl").mockImplementation(() => {
    throw new Error("selection crash");
  });
  render(
    <ErrorBoundary surface="window:capture" fallback={({ retry }) => <CaptureRecovery retry={retry} />}>
      <CaptureOverlay />
    </ErrorBoundary>,
  );
  await screen.findByRole("dialog", { name: "无法显示内容" });
  await act(async () => {});
  expect(document.documentElement.dataset.captureListening).toBeUndefined();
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

const menuRequest = (generation: number) => ({
  generation,
  surface: { x: 30, y: 40, window: { x: 0, y: 0, width: 800, height: 600 } },
  menu: {
    pin: "p",
    capture: true,
    opacity: 100,
    locked: false,
    actualSize: true,
    veiled: false,
    copyBlocked: false,
    canCollect: false,
    confirmReveal: false,
  },
});

it("钉图菜单显示回执断线时收起本次菜单，关闭断线后下一代仍可用", async () => {
  const backend = fakeBackend.typed({
    desktop_menu: menuRequest(11),
    desktop_menu_shown: ({ generation }) => (generation === 11 ? Promise.reject(new Error("ipc down")) : null),
    close_desktop_menu: () => Promise.reject(new Error("ipc down")),
  });
  render(<DesktopMenuWindow />);
  await waitFor(() => expect(backend.calls("close_desktop_menu").map((c) => c.args)).toEqual([{ generation: 11 }]));
  expect(screen.queryByRole("menu")).toBeNull();
  await act(() => emit("desktop-menu", menuRequest(12)));
  expect(await screen.findByRole("menu")).toBeTruthy();
  await waitFor(() => expect(backend.calls("desktop_menu_shown").at(-1)?.args).toEqual({ generation: 12 }));
});

it("旧菜单的显示失败迟到时不能关掉新菜单", async () => {
  const late = Promise.withResolvers<null>();
  const backend = fakeBackend.typed({
    desktop_menu: menuRequest(21),
    desktop_menu_shown: ({ generation }) => (generation === 21 ? late.promise : null),
    close_desktop_menu: null,
  });
  render(<DesktopMenuWindow />);
  await waitFor(() => expect(backend.calls("desktop_menu_shown")).toHaveLength(1));
  await act(() => emit("desktop-menu", menuRequest(22)));
  await waitFor(() => expect(backend.calls("desktop_menu_shown")).toHaveLength(2));
  await act(async () => late.reject(new Error("late")));
  expect(screen.getByRole("menu")).toBeTruthy();
  expect(backend.calls("close_desktop_menu")).toHaveLength(0);
  fireEvent.blur(window);
  expect(backend.calls("close_desktop_menu").map((c) => c.args)).toEqual([{ generation: 22 }]);
});
