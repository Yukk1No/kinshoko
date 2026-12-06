import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { ToastProvider } from "../ui/Toast";
import { fakeBackend } from "../test/backend";
import { account, list, NOW, status } from "../subscriptions/subscriptions.fixtures";
import { compassAccount } from "./AccountPanel";
import { CompassDock } from "./compass/CompassDock";
import { dockProps } from "./compass/compass.fixtures";
import type { Subscriptions } from "./useSubscriptions";

// 罗盘 Dock 的账号格面板（订阅页补充件 §5.3）：检查新作、新订阅收进、订阅设置；右下角放不下图片大小时多一组图片大小。

let fake: ReturnType<typeof fakeBackend.typed>;
let mainWidth = 1000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  mainWidth = 1000;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => mainWidth });
  mockConvertFileSrc("windows");
  fake = fakeBackend.typed({
    subscriptions: list,
    subscription_check_now: null,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function show(s: SubscriptionStatus, extra: { onOpenSettings?: () => void } = {}) {
  const density = { value: 240, onCommit: vi.fn() };
  const host = {
    status: s,
    onStatus: vi.fn(),
    onOpenSettings: extra.onOpenSettings ?? vi.fn(),
    subscriptions: { list } as unknown as Subscriptions,
  };
  render(
    <ToastProvider>
      <SaveDestinationProvider safe={false}>
        <main className="pw-main">
          <CompassDock {...dockProps()} account={compassAccount(host, density)} density={density} />
        </main>
      </SaveDestinationProvider>
    </ToastProvider>,
  );
  const expired = s.login.state === "expired";
  const cell = screen.getByRole("button", { name: `pixiv 账号 yuki_sub${expired ? "，登录已失效" : ""}` });
  const panel = () => screen.getByRole("dialog", { name: "pixiv 账号 yuki_sub" });
  return { cell, panel };
}

describe("账号格面板", () => {
  it("点开是一张面板：同步时间、新订阅收进、订阅设置与账号名；不放退出登录", async () => {
    const { cell, panel } = show(status());
    // 头像地址为空时用名字的首字。
    expect(within(cell).getByText("y")).toBeTruthy();
    fireEvent.click(cell);
    expect(await within(panel()).findByText("同步于 10 分钟前")).toBeTruthy();
    expect(within(panel()).getByRole("button", { name: "订阅设置" })).toBeTruthy();
    expect(within(panel()).getByText("yuki_sub")).toBeTruthy();
    // 右下角放得下图片大小时，面板里不重复。
    expect(within(panel()).queryByRole("slider", { name: "图片大小" })).toBeNull();
    // 退出登录在设置 › 订阅里，面板里不放。
    expect(within(panel()).queryByRole("button", { name: "退出登录" })).toBeNull();
  });

  it("主区窄到右下角放不下图片大小时，面板里多一组图片大小", async () => {
    mainWidth = 440;
    const { cell, panel } = show(status());
    expect(document.querySelector(".pw-density")).toBeNull();
    fireEvent.click(cell);
    expect(await within(panel()).findByRole("slider", { name: "图片大小" })).toBeTruthy();
  });

  it("检查新作时面板不收，好看到正在检查；订阅设置收起面板再打开设置", async () => {
    const onOpenSettings = vi.fn();
    const { cell, panel } = show(status(), { onOpenSettings });
    fireEvent.click(cell);
    fireEvent.click(await within(panel()).findByRole("button", { name: /检查新作/ }));
    await waitFor(() => expect(fake.calls("subscription_check_now")).toHaveLength(1));
    expect(cell.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(within(panel()).getByRole("button", { name: "订阅设置" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("Esc 收起面板，焦点回到账号格", async () => {
    const { cell, panel } = show(status());
    fireEvent.click(cell);
    await within(panel()).findByText("同步于 10 分钟前");
    fireEvent.keyDown(panel(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(cell));
  });

  it("登录失效时账号格说明失效并挂角标，面板第一行是重新登录", async () => {
    const { cell, panel } = show(status({ login: { state: "expired", account } }));
    expect(cell.querySelector(".pw-warn-badge")).not.toBeNull();
    fireEvent.click(cell);
    await screen.findByRole("dialog");
    const items = within(panel()).getAllByRole("button");
    expect(items[0].textContent).toBe("重新登录");
    expect(within(panel()).getByText("登录已失效")).toBeTruthy();
  });

  it("有头像时显示头像；头像加载失败时回到首字", () => {
    const withAvatar = { ...account, avatar: "https://i.pximg.net/user-profile/img/a_170.jpg" };
    const { cell } = show(status({ login: { state: "loggedIn", account: withAvatar } }));
    const img = cell.querySelector("img");
    expect(img?.getAttribute("src")).toContain("user-profile/img/a_170.jpg");
    fireEvent.error(img!);
    expect(cell.querySelector("img")).toBeNull();
    expect(within(cell).getByText("y")).toBeTruthy();
  });

  it("没登录时没有账号格", () => {
    const host = {
      status: status({ login: { state: "loggedOut" } }),
      onStatus: vi.fn(),
      onOpenSettings: vi.fn(),
      subscriptions: { list } as unknown as Subscriptions,
    };
    expect(compassAccount(host, null)).toBeNull();
  });
});
