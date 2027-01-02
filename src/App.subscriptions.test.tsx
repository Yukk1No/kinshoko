import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { SubscriptionStatus } from "./bindings/SubscriptionStatus";
import type { WorkPages } from "./bindings/WorkPages";
import { App } from "./App";
import { backend, densitySlider, library } from "./App.fixtures";
import * as sheets from "./shell/WindowSheets";
import { status } from "./subscriptions/subscriptions.fixtures";
import "./test/subscriptionsPage";
import { work as pixivWork, received } from "./pixiv/PixivCollect.fixtures";

afterEach(() => vi.restoreAllMocks());

const { SlidingMain } = sheets;
const entry = () => screen.queryByRole("button", { name: "订阅" });
const push = (next: SubscriptionStatus) => act(() => emit("subscription-status", next));

/** 订阅功能（#368）：`subscription_status` 回什么，主窗口就按什么显示；订阅记录打不开时命令 reject。 */
let openRequest: unknown = null;

function withSubscriptions(initial: SubscriptionStatus | Promise<SubscriptionStatus> | "unavailable") {
  openRequest = null;
  backend(library, undefined, {
    take_open_request: () => {
      const next = openRequest;
      openRequest = null;
      return next;
    },
    subscription_status: () => (initial === "unavailable" ? Promise.reject("unavailable") : initial),
    subscriptions: [],
    subscription_browse: { works: [], next: null },
  });
}

describe("订阅入口", () => {
  it("托盘冷启动时等订阅状态读完再打开订阅页", async () => {
    const first = Promise.withResolvers<SubscriptionStatus>();
    withSubscriptions(first.promise);
    openRequest = { kind: "subscriptions" };
    render(<App />);
    await waitFor(() => expect(openRequest).toBeNull());
    await act(async () => first.resolve(status()));
    expect(await screen.findByRole("main", { name: "订阅" })).toBeTruthy();
  });

  it("主窗口开着时接住托盘的订阅请求", async () => {
    withSubscriptions(status());
    render(<App />);
    await waitFor(() => expect(entry()).toBeTruthy());
    openRequest = { kind: "subscriptions" };
    await act(() => emit("open-in-kinshoko"));
    expect(await screen.findByRole("main", { name: "订阅" })).toBeTruthy();
  });

  it("关闭订阅时丢弃托盘请求，重新启用也不跳页", async () => {
    withSubscriptions(status({ enabled: false }));
    render(<App />);
    await screen.findByRole("button", { name: "参考组" });
    openRequest = { kind: "subscriptions" };
    await act(() => emit("open-in-kinshoko"));
    expect(openRequest).toBeNull();
    await push(status());
    expect(screen.queryByRole("main", { name: "订阅" })).toBeNull();
  });

  it("订阅记录打不开时图标轨不显示入口，Ctrl+4 也不打开", async () => {
    withSubscriptions("unavailable");
    render(<App />);
    await screen.findByRole("button", { name: "参考组" });
    expect(entry()).toBeNull();
    fireEvent.keyDown(window, { key: "4", ctrlKey: true });
    expect(screen.queryByRole("main", { name: "订阅" })).toBeNull();
  });

  it("开着时显示入口与新图数，超过 99 写 99+", async () => {
    withSubscriptions(status({ newCount: 12 }));
    render(<App />);
    await waitFor(() => expect(entry()?.querySelector(".k-badge")?.textContent).toBe("12"));
    await push(status({ newCount: 120 }));
    expect(entry()?.querySelector(".k-badge")?.textContent).toBe("99+");
    await push(status({ newCount: 0 }));
    expect(entry()?.querySelector(".k-badge")).toBeNull();
  });

  it("关掉订阅功能后入口隐藏，开着的订阅页回到图片与文件夹", async () => {
    withSubscriptions(status());
    render(<App />);
    await waitFor(() => expect(entry()).toBeTruthy());
    fireEvent.click(entry()!);
    expect(await screen.findByRole("main", { name: "订阅" })).toBeTruthy();
    await push(status({ enabled: false }));
    expect(entry()).toBeNull();
    expect(screen.queryByRole("main", { name: "订阅" })).toBeNull();
    expect(screen.getByRole("button", { name: "图片与文件夹" }).getAttribute("aria-current")).toBe("page");
    fireEvent.keyDown(window, { key: "4", ctrlKey: true });
    expect(screen.queryByRole("main", { name: "订阅" })).toBeNull();
    await push(status());
    fireEvent.keyDown(window, { key: "4", ctrlKey: true });
    expect(await screen.findByRole("main", { name: "订阅" })).toBeTruthy();
  });

  it("开着订阅页时从钉图“在 Kinshoko 中打开”参考图，回到图片与文件夹", async () => {
    withSubscriptions(status());
    render(<App />);
    await waitFor(() => expect(entry()).toBeTruthy());
    fireEvent.click(entry()!);
    expect(await screen.findByRole("main", { name: "订阅" })).toBeTruthy();
    openRequest = { kind: "reference", libraryId: "L1", imageId: "a" };
    await act(() => emit("open-in-kinshoko"));
    await waitFor(() => expect(screen.queryByRole("main", { name: "订阅" })).toBeNull());
    expect(screen.getByRole("button", { name: "图片与文件夹" }).getAttribute("aria-current")).toBe("page");
  });
});

describe("没登录时订阅页上的打标圆钮（#175）", () => {
  it("只是在加载模型时不放；要下载模型时单独放在右下角，能操作的只有它", async () => {
    withSubscriptions(status({ login: { state: "loggedOut" } }));
    render(<App />);
    await waitFor(() => expect(entry()).toBeTruthy());
    fireEvent.click(entry()!);
    // 第一次打开先弹首次使用说明，主区在对话框下面：按类名找。
    await waitFor(() => expect(document.querySelector("main.pw-main")).not.toBeNull());
    const main = document.querySelector<HTMLElement>("main.pw-main")!;
    expect(main.querySelector(".pw-tagging")).toBeNull();
    await act(() =>
      emit("tagging-status", {
        state: "needsDownload",
        model: "x",
        size: 1_000_000,
        downloaded: 0,
        fallback: null,
        cancelled: false,
      }),
    );
    await waitFor(() => expect(main.querySelector(".pw-tagging .k-tagging-activity")).not.toBeNull());
    expect(document.querySelectorAll(".k-tagging-activity:not([inert])")).toHaveLength(1);
  });
});

describe("图片页与订阅页之间的过渡（上下翻）", () => {
  const library = () =>
    document
      .querySelector<HTMLElement>(".app-workspace:not([data-swap]) .sidebar-slot")
      ?.closest<HTMLElement>(".app-workspace");

  afterEach(() => {
    document.documentElement.style.removeProperty("--t-slow");
  });

  it.each([{ key: "f", ctrlKey: true }, { key: "/" }])("切页首帧和快速折返时，$key 只交给进入页", async (key) => {
    withSubscriptions(status());
    render(<App />);
    await waitFor(() => expect(entry()).toBeTruthy());
    document.documentElement.style.setProperty("--t-slow", "5s");
    fireEvent.click(entry()!);
    await screen.findByRole("main", { name: "订阅" });
    expect(library()!.dataset.swapUnder).toBe("leave");
    expect(fireEvent.keyDown(window, { ...key, isComposing: true })).toBe(true);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    try {
      expect(fireEvent.keyDown(window, key)).toBe(true);
    } finally {
      dialog.remove();
    }
    fireEvent.keyDown(window, key);
    expect(document.activeElement?.matches(".pw-dock-search input")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
    expect(library()!.dataset.swapUnder).toBe("return");
    fireEvent.keyDown(window, key);
    expect(document.activeElement?.matches(".search-field input")).toBe(true);
  });

  it("订阅页已经停稳再返回，退场的 Dock 不抢查找", async () => {
    withSubscriptions(status());
    render(<App />);
    await waitFor(() => expect(entry()).toBeTruthy());
    fireEvent.click(entry()!);
    await screen.findByRole("main", { name: "订阅" });
    await waitFor(() => expect(library()!.hidden).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
    expect(library()!.dataset.swapUnder).toBe("return");
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(document.activeElement?.matches(".search-field input")).toBe(true);
    expect(document.querySelector(".pw-dock-search input")).toBeNull();
  });

  it("去订阅页时图片页不藏、侧栏不收，停在原来那一页往上让；回去时从上面落回", async () => {
    withSubscriptions(status());
    render(<App />);
    await waitFor(() => expect(entry()).toBeTruthy());
    const pane = library()!.querySelector(".sidebar-slot")!;
    const title = () => pane.querySelector(".pane-head")?.textContent;
    const before = title();
    fireEvent.click(entry()!);
    expect(await screen.findByRole("main", { name: "订阅" })).toBeTruthy();
    expect(library()!.hidden).toBe(false);
    expect(library()!.dataset.swapUnder).toBe("leave");
    expect(pane.getAttribute("data-collapsed")).toBe("false");
    expect(title()).toBe(before);
    await waitFor(() => expect(library()!.hidden).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
    await waitFor(() => expect(library()!.dataset.swapUnder).toBe("return"));
    expect(library()!.hidden).toBe(false);
    await waitFor(() => expect(library()!.dataset.swapUnder).toBeUndefined());
  });
});

describe("订阅页“在图库里查看”（#956）", () => {
  const card = { id: "a", width: 100, height: 200, adult: false, libraryId: "L1", imageId: "a", sources: [] };

  /** 订阅页的新作墙上有作品 1（已收进 L1）；解析的回复由 `resolve` 给。 */
  function withCollected(resolve: () => unknown) {
    return backend(library, undefined, {
      take_open_request: () => null,
      subscription_status: status(),
      subscriptions: [],
      subscription_browse: (args: Record<string, unknown>) =>
        (args.feed as { kind: string }).kind === "following"
          ? { works: [pixivWork("1")], next: null }
          : { works: [], next: null },
      subscription_collected: (args: Record<string, unknown>) =>
        received(args.works as WorkPages[], [{ workId: "1", libraryId: "L1", pages: [0] }]),
      subscription_resolve_collected_reference: resolve,
    });
  }

  async function openCollected() {
    await waitFor(() => expect(entry()).toBeTruthy());
    fireEvent.click(entry()!);
    expect(await screen.findByRole("main", { name: "订阅" })).toBeTruthy();
    const option = await screen.findByRole("option", { name: "作品1，画师" });
    await waitFor(() => expect(within(option).getByRole("img", { name: "已收" })).toBeTruthy());
    fireEvent.contextMenu(option);
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "在图库里查看" }));
  }

  const toasts = () => [...document.querySelectorAll(".k-toast")].map((el) => el.textContent ?? "");

  it("切回图片与文件夹，在查看器里直接打开后端按当前安全模式核验过的图", async () => {
    const fake = withCollected(() => ({ kind: "open", card }));
    render(<App />);
    await openCollected();
    await waitFor(() => expect(screen.queryByRole("main", { name: "订阅" })).toBeNull());
    expect(screen.getByRole("button", { name: "图片与文件夹" }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("region", { name: "原图查看器" })).toBeTruthy();
    expect(fake.calls("subscription_resolve_collected_reference")[0].args).toEqual({
      target: { workId: "1", pageCount: 1, page: null },
      safeMode: true,
    });
  });

  /** 图片页的主区按开关出错；`crash()` 打开开关并让图片页重画一次，停在恢复界面。 */
  async function crashLibrary(density = "300") {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    vi.spyOn(sheets, "SlidingMain").mockImplementation((props) => {
      if (broken) throw new Error("main render failed");
      return SlidingMain(props);
    });
    const slider = densitySlider();
    fireEvent.change(slider, { target: { value: density } });
    fireEvent.pointerUp(slider);
    await screen.findByRole("alert", { name: "无法显示这一页" });
    return () => {
      broken = false;
    };
  }

  const retry = async () =>
    fireEvent.click(
      within(await screen.findByRole("alert", { name: "无法显示这一页" })).getByRole("button", { name: "重试" }),
    );

  it("图片页停在恢复界面时：新的查看请求让它自动重来，并打开这张图", async () => {
    withCollected(() => ({ kind: "open", card }));
    render(<App />);
    await screen.findAllByRole("img");
    const fix = await crashLibrary();
    fix();
    await openCollected();
    expect(await screen.findByRole("region", { name: "原图查看器" })).toBeTruthy();
    expect(screen.queryByRole("alert", { name: "无法显示这一页" })).toBeNull();
  });

  it("查看请求到时图片页仍然出错：请求留着，点重试后打开；打开过的不再开第二次", async () => {
    withCollected(() => ({ kind: "open", card }));
    render(<App />);
    await screen.findAllByRole("img");
    const fix = await crashLibrary();
    await openCollected();
    await waitFor(() => expect(screen.queryByRole("main", { name: "订阅" })).toBeNull());
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    fix();
    await retry();
    expect(await screen.findByRole("region", { name: "原图查看器" })).toBeTruthy();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull());
    const fixAgain = await crashLibrary("320");
    fixAgain();
    await retry();
    await screen.findByRole("listbox", { name: "图片墙" });
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
  });

  it("请求留着的时候切换过安全模式，切回来也一样：重试后不再打开", async () => {
    const fake = withCollected(() => ({ kind: "open", card }));
    render(<App />);
    await screen.findAllByRole("img");
    const fix = await crashLibrary();
    await openCollected();
    await waitFor(() => expect(screen.queryByRole("main", { name: "订阅" })).toBeNull());
    for (const times of [1, 2]) {
      fireEvent.keyDown(window, { key: "s", ctrlKey: true, shiftKey: true });
      await waitFor(() => expect(fake.calls("set_safe_mode")).toHaveLength(times));
      await act(async () => {});
    }
    fix();
    await retry();
    await screen.findByRole("listbox", { name: "图片墙" });
    await act(async () => {});
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
  });

  it("打不开时留在订阅页，只给一条不说原因的轻提示", async () => {
    withCollected(() => ({ kind: "unavailable" }));
    render(<App />);
    await openCollected();
    await waitFor(() => expect(toasts()).toContain("无法在图库里查看"));
    expect(screen.getByRole("main", { name: "订阅" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
  });

  it("回复到之前离开了订阅页：不打开查看器，也不提示", async () => {
    let reply: (value: unknown) => void = () => {};
    withCollected(() => new Promise((resolve) => (reply = resolve)));
    render(<App />);
    await openCollected();
    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
    await waitFor(() => expect(screen.queryByRole("main", { name: "订阅" })).toBeNull());
    await act(async () => {
      reply({ kind: "open", card });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it("回复到之前换了安全模式：留在订阅页，不打开也不提示", async () => {
    let reply: (value: unknown) => void = () => {};
    withCollected(() => new Promise((resolve) => (reply = resolve)));
    render(<App />);
    await openCollected();
    fireEvent.keyDown(window, { key: "s", ctrlKey: true, shiftKey: true });
    await act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    await act(async () => {
      reply({ kind: "open", card });
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(screen.getByRole("main", { name: "订阅" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    expect(toasts().filter((t) => t.includes("图库里查看"))).toEqual([]);
  });
});
