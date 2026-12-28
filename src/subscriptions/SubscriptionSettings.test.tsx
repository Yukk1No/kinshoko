import { describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { SubscriptionSettings, useSubscriptionList } from "./SubscriptionSettings";
import { account, list, status, subscription } from "./subscriptions.fixtures";
import { ToastProvider } from "../ui/Toast";
import { fakeBackend } from "../test/backend";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { chooseOption } from "../test/select";
import { pushStateChanged } from "../test/stateChanged";
import { emit } from "@tauri-apps/api/event";

let backend: ReturnType<typeof fakeBackend.typed>;

function serve() {
  backend = fakeBackend.typed({
    set_subscriptions_enabled: (args) => status({ enabled: (args as { on: boolean }).on }),
    subscription_logout: status({ login: { state: "loggedOut" } }),
    subscription_login: null,
  });
}

const settings = (s: SubscriptionStatus, onStatus = vi.fn()) =>
  render(<SubscriptionSettings status={s} onStatus={onStatus} error={null} onError={vi.fn()} />);
const rows = () => screen.getAllByRole("listitem").map((row) => row.querySelector(".k-list-title")?.textContent);

describe("设置 › 订阅", () => {
  it("退出或登录失效时清空已读到的订阅名单", async () => {
    fakeBackend.typed({ subscriptions: list });
    const { result, rerender } = renderHook(({ signedIn }) => useSubscriptionList(signedIn), {
      initialProps: { signedIn: true },
    });
    await waitFor(() => expect(result.current).toHaveLength(list.length));
    rerender({ signedIn: false });
    expect(result.current).toEqual([]);
  });

  it("开着时：订阅功能、pixiv 账号与风险说明，标题旁标明非官方", () => {
    serve();
    settings(status());
    expect(screen.getByRole("heading", { name: "订阅" }).parentElement!.textContent).toContain("非官方");
    expect(rows()).toEqual(["订阅功能", "pixiv 账号", "风险说明"]);
    expect(screen.getByText("yuki_sub")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "订阅功能" }).getAttribute("aria-checked")).toBe("true");
  });

  it("关掉开关交给后端，新状态交回主窗口（入口跟着消失）", async () => {
    serve();
    const onStatus = vi.fn();
    settings(status(), onStatus);
    fireEvent.click(screen.getByRole("switch", { name: "订阅功能" }));
    await waitFor(() => expect(onStatus).toHaveBeenCalledWith(expect.objectContaining({ enabled: false })));
    expect(backend.calls("set_subscriptions_enabled")[0]?.args).toEqual({ on: false });
  });

  it("关着时只留开关；已登录的账号仍可退出", () => {
    serve();
    settings(status({ enabled: false, login: { state: "loggedOut" } }));
    expect(rows()).toEqual(["订阅功能"]);
    expect(screen.getByRole("switch", { name: "订阅功能" }).getAttribute("aria-checked")).toBe("false");
    cleanup();
    settings(status({ enabled: false, login: { state: "loggedIn", account } }));
    expect(rows()).toEqual(["订阅功能", "pixiv 账号"]);
    expect(screen.getByRole("button", { name: "退出登录" })).toBeTruthy();
  });

  it("没登录时可以登录；风险说明打开首次使用说明", async () => {
    serve();
    settings(status({ login: { state: "loggedOut" } }));
    expect(screen.getByText("未登录")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await waitFor(() => expect(backend.calls("subscription_login")[0]?.args).toEqual({ title: "登录 pixiv" }));
    fireEvent.click(screen.getByRole("button", { name: "查看" }));
    expect(await screen.findByRole("dialog", { name: /订阅 pixiv 新作/ })).toBeTruthy();
  });

  it("接上应用内浏览后多一行“新订阅收进”：没选过时是“和同类订阅放一起”，改了记下来", async () => {
    const libraries = [
      { library: { id: "L", name: "参考库", root: "C:/l" }, unavailable: null },
      { library: { id: "P", name: "pixiv", root: "C:/p" }, unavailable: null },
    ];
    backend = fakeBackend.typed({
      workspace_directories: {
        status: { revision: "test", libraries },
        registrationOrder: [],
        providers: libraries.map((registration) => ({
          registration,
          sidebar: { all: 0, trash: 0, folders: [] },
          unassigned: 0,
          descendants: {},
        })),
      },
      save_memory: {
        importDestination: null,
        newLibraryParent: null,
        pixivDestination: { libraryId: "P", folderId: null },
        subscriptionDestination: null,
        captureDestination: null,
      },
      remember_subscription_destination: null,
    });
    render(
      <SaveDestinationProvider safe={false}>
        <SubscriptionSettings status={status()} onStatus={vi.fn()} error={null} onError={vi.fn()} />
      </SaveDestinationProvider>,
    );
    const library = await screen.findByRole("combobox", { name: "新订阅收进" });
    expect(rows()).toEqual(["订阅功能", "pixiv 账号", "新订阅收进", "风险说明"]);
    expect(library.textContent).toContain("和同类订阅放一起");
    await chooseOption(library, "参考库");
    await waitFor(() =>
      expect(backend.calls("remember_subscription_destination")[0]?.args).toEqual({
        destination: { libraryId: "L", folderId: null },
      }),
    );
    expect(library.getAttribute("data-value")).toBe("L");
  });

  it("以前订阅的 R-18 榜单列在这里，能取消订阅、撤销；安全模式开着时不列", async () => {
    const r18 = subscription("r1", "R-18 日榜 前 50", {
      target: { kind: "pixivRanking", period: "day", top: 50, explicit: true },
    });
    backend = fakeBackend.typed({
      subscriptions: [subscription("s1", "Mika"), r18],
      subscription_remove: null,
      subscription_add: [r18],
    });
    const ui = render(
      <ToastProvider>
        <SubscriptionSettings status={status()} onStatus={vi.fn()} error={null} onError={vi.fn()} />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "取消订阅" }));
    await waitFor(() => expect(backend.calls("subscription_remove")[0]?.args).toMatchObject({ id: "r1" }));
    expect(screen.queryByText("R-18 日榜 前 50")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() =>
      expect(backend.calls("subscription_add")[0]?.args).toEqual({
        subscriptions: [
          {
            target: r18.target,
            name: r18.name,
            libraryId: "L1",
            includeExplicit: true,
            includeManga: false,
            backlog: { kind: "newOnly" },
          },
        ],
      }),
    );
    expect(await screen.findByRole("button", { name: "取消订阅" })).toBeTruthy();
    ui.rerender(
      <ToastProvider>
        <SubscriptionSettings status={status()} onStatus={vi.fn()} error={null} onError={vi.fn()} safe />
      </ToastProvider>,
    );
    expect(screen.queryByRole("button", { name: "取消订阅" })).toBeNull();
  });

  it("重读先发出、退订先完成时，旧名单后返回也不把 R-18 榜单放回来", async () => {
    const r18 = subscription("r1", "R-18 日榜 前 50", {
      target: { kind: "pixivRanking", period: "day", top: 50, explicit: true },
    });
    let stored = [subscription("s1", "Mika"), r18];
    let reads = 0;
    let releaseOldRead: (() => void) | null = null;
    backend = fakeBackend.typed({
      subscriptions: () => {
        reads++;
        if (reads === 2) {
          const old = stored;
          return new Promise((resolve) => {
            releaseOldRead = () => resolve(old);
          });
        }
        return stored;
      },
      subscription_remove: (args) => {
        stored = stored.filter((sub) => sub.id !== args.id);
        return null;
      },
    });
    render(<SubscriptionSettings status={status()} onStatus={vi.fn()} error={null} onError={vi.fn()} />);
    expect(await screen.findByText("R-18 日榜 前 50")).toBeTruthy();

    await act(async () => {
      await pushStateChanged(["subscription"]);
      await emit("subscription-status", status({ checking: true }));
    });
    await waitFor(() => expect(backend.calls("subscriptions")).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "取消订阅" }));
    await waitFor(() => expect(backend.calls("subscription_remove")).toHaveLength(1));
    expect(screen.queryByText("R-18 日榜 前 50")).toBeNull();

    await act(async () => releaseOldRead!());
    expect(screen.queryByText("R-18 日榜 前 50")).toBeNull();
  });
});
