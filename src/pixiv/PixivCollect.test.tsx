import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { Received } from "../bindings/Received";
import type { HandReport } from "../bindings/HandReport";
import type { PixivWork } from "../bindings/PixivWork";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { inspectWork, openPanelMenu, panelAction } from "../test/pixiv";
import { chooseOption } from "../test/select";
import type { WorkPages } from "../bindings/WorkPages";
import { ToastProvider } from "../ui/Toast";
import { invalidateCollected } from "./collectedLedger";
import { useCollect } from "./useCollect";
import { card, db, prepare, received, renderHome, setup, work } from "./PixivCollect.fixtures";
import { viewer, viewerDock, viewerTitle } from "./PixivViewer.fixtures";

// 应用内浏览的收图（#461 第 3 步）：已收标记、单击就收、第一次先选保存目标、看全图时只收这一页。

beforeEach(prepare);
afterEach(cleanup);

describe("应用内浏览的收图", () => {
  it("已收的作品带标记；收齐了的与动图只在 pixiv 收藏，不走收图", async () => {
    setup(null);
    renderHome();
    await screen.findByRole("option", { name: "作品1，画师" });
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    // 已收只是收进了图库，不等于 pixiv 收藏：心形与“收藏”按钮分开（#730）。
    expect(within(card("作品1，画师")).queryByRole("img", { name: "已在 pixiv 收藏" })).toBeNull();
    expect(screen.getByRole("button", { name: "在 pixiv 收藏“作品1”" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "收藏“作品2”" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "收藏“作品4”" })).toBeNull();
    expect(screen.getByRole("button", { name: "在 pixiv 收藏“作品4”" })).toBeTruthy();
  });

  it("在榜单里收了，回到新作时同一个作品也标成已收（几面墙共用一份已收标记）", async () => {
    setup({ libraryId: "L", folderId: "F" });
    renderHome();
    await screen.findByRole("button", { name: "收藏“作品2”" });
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "榜单" }));
    await screen.findByRole("option", { name: "作品2，画师" });
    fireEvent.click(screen.getByRole("button", { name: "收藏“作品2”" }));
    await waitFor(() => expect(within(card("作品2，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "新作" }));
    expect(within(card("作品2，画师")).getByRole("img", { name: "已收" })).toBeTruthy();
  });

  it("记得这个入口上次选的保存目标时，点一次就收进去", async () => {
    setup({ libraryId: "L", folderId: "F" });
    renderHome();
    const collect = await screen.findByRole("button", { name: "收藏“作品2”" });
    await waitFor(() => expect(db.fake.calls("save_memory").length).toBeGreaterThan(0));
    // 等资料库列表读进来，记住的目标才能用。
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(collect);
    await waitFor(() => expect(within(card("作品2，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    const call = db.fake.calls("subscription_collect")[0].args;
    expect(call.destination).toEqual({ libraryId: "L", folderId: "F" });
    expect(call.selection).toEqual({ kind: "all", again: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("第一次收图时先选保存目标，之后记住它", async () => {
    setup(null);
    renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "收藏“作品2”" }));
    const dialog = await screen.findByRole("dialog", { name: "收进哪里" });
    await chooseOption(within(dialog).getByRole("combobox", { name: "图库" }), /参考库/);
    fireEvent.click(within(dialog).getByRole("button", { name: "收进图库" }));
    await waitFor(() => expect(within(card("作品2，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    expect(db.remembered).toEqual({ libraryId: "L", folderId: null });
    expect(db.fake.calls("remember_pixiv_destination")).toHaveLength(1);
  });

  it("收到别处时已收的页也再收一次，好放进新选的位置", async () => {
    setup({ libraryId: "L", folderId: null });
    renderHome();
    const band = await inspectWork("作品1，画师");
    await waitFor(() => expect(within(band).getByText("已收")).toBeTruthy());
    const more = await openPanelMenu(band);
    expect(within(more).getByRole("menuitem", { name: "再收一次" })).toBeTruthy();
    fireEvent.click(within(more).getByRole("menuitem", { name: "收到别处…" }));
    const dialog = await screen.findByRole("dialog", { name: "收进哪里" });
    await chooseOption(within(dialog).getByRole("combobox", { name: "文件夹" }), /人体/);
    fireEvent.click(within(dialog).getByRole("button", { name: "收进图库" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    const call = db.fake.calls("subscription_collect")[0].args;
    expect(call.selection).toEqual({ kind: "all", again: true });
    expect(call.destination).toEqual({ libraryId: "L", folderId: "F" });
  });

  it("查看器的 Dock 上可以只收这一页，收好后这一格是勾形，查看器不关", async () => {
    setup({ libraryId: "L", folderId: null });
    renderHome();
    const panel = await inspectWork("作品3，画师");
    fireEvent.click(within(panel).getByRole("button", { name: "看全图" }));
    expect(viewerTitle()).toBe("作品3，第 1 页");
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品3，第 2 页");
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    // 两格分治：作品一格是唯一的实底“收藏”，这一页一格是安静的“只收这一页”。
    const dock = viewerDock();
    expect(within(dock).getByRole("button", { name: "收藏" }).className).toContain("is-primary");
    expect(within(dock).getByRole("button", { name: "只收这一页" }).className).not.toContain("is-primary");
    expect(dock.querySelectorAll(".is-primary")).toHaveLength(1);
    fireEvent.click(within(dock).getByRole("button", { name: "只收这一页" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.selection).toEqual({
      kind: "pages",
      pages: [1],
      again: false,
    });
    expect(db.fake.calls("subscription_collect")[0].args.bookmark).toBeFalsy();
    await waitFor(() => expect(within(viewerDock()).getByRole("button", { name: "这一页已收" })).toBeTruthy());
    expect(viewerTitle()).toBe("作品3，第 2 页");
  });

  it("收不进时说明原因", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_collect", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    renderHome();
    const collect = await screen.findByRole("button", { name: "收藏“作品2”" });
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(collect);
    expect(await screen.findByText(/无法收进图库/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
    expect(document.querySelector(".pw-status")).toBeNull();
  });

  it("“收藏”一次就写 pixiv 收藏并收进图库；R-18 作品收成非公开", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_browse", (args: { feed?: unknown }) =>
      (args.feed as { kind: string }).kind === "following"
        ? { works: [work("2"), work("5", { explicit: true })], next: null }
        : { works: [], next: null },
    );
    renderHome();
    await screen.findByRole("button", { name: "收藏“作品2”" });
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByRole("button", { name: "收藏“作品2”" }));
    await waitFor(() => expect(within(card("作品2，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "收藏“作品5”" }));
    await waitFor(() => expect(within(card("作品5，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    expect(db.fake.calls("subscription_set_bookmark").map((c) => c.args)).toEqual([
      { illustId: "2", on: true, private: false },
      { illustId: "5", on: true, private: true },
    ]);
    expect(db.fake.calls("subscription_collect").map((c) => (c.args.work as PixivWork).id)).toEqual(["2", "5"]);
  });

  it("第一次收藏时在保存目标对话框里取消，pixiv 收藏也不写", async () => {
    setup(null);
    renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "收藏“作品2”" }));
    const dialog = await screen.findByRole("dialog", { name: "收进哪里" });
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
  });

  it("取消 pixiv 收藏不动图库里的图；写失败时改回来并说明", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_browse", (args: { feed?: unknown }) =>
      (args.feed as { kind: string }).kind === "following"
        ? { works: [work("1", { bookmarked: true })], next: null }
        : { works: [], next: null },
    );
    renderHome();
    const band = await inspectWork("作品1，画师");
    await waitFor(() => expect(within(band).getByText("已收藏")).toBeTruthy());
    await panelAction(band, "取消 pixiv 收藏");
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toEqual({ illustId: "1", on: false, private: false });
    // 没收藏了，又能在 pixiv 收藏；图库里那张还在（已收、再收一次）。
    expect(within(band).getByRole("button", { name: "在 pixiv 收藏" })).toBeTruthy();
    expect(within(band).getByText("已收")).toBeTruthy();
    expect(within(band).getByText("未收藏")).toBeTruthy();

    db.fake.on("subscription_set_bookmark", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    fireEvent.click(within(band).getByRole("button", { name: "在 pixiv 收藏" }));
    expect(await screen.findByText(/无法加入 pixiv 收藏/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
    expect(document.querySelector(".pw-status")).toBeNull();
    await waitFor(() => expect(within(band).getByText("未收藏")).toBeTruthy());
    expect(within(band).getByRole("button", { name: "在 pixiv 收藏" })).toHaveProperty("disabled", false);
  });

  it("取消 pixiv 收藏还在写时，“在 pixiv 收藏”不能点", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_browse", (args: { feed?: unknown }) =>
      (args.feed as { kind: string }).kind === "following"
        ? { works: [work("1", { bookmarked: true })], next: null }
        : { works: [], next: null },
    );
    db.fake.on("subscription_set_bookmark", () => new Promise(() => {}));
    renderHome();
    const band = await inspectWork("作品1，画师");
    await waitFor(() => expect(within(band).getByText("已收藏")).toBeTruthy());
    await panelAction(band, "取消 pixiv 收藏");
    expect(within(band).getByRole("button", { name: "在 pixiv 收藏" })).toHaveProperty("disabled", true);
  });

  it("同一作品同步连续点击收藏不并发重复收图；乱序的旧读取不覆写最新已收标记（#716）", async () => {
    setup({ libraryId: "L", folderId: "F" });
    let finishCollect: () => void = () => {};
    db.fake.on(
      "subscription_collect",
      () =>
        new Promise<HandReport>((resolve) => {
          finishCollect = () => resolve({ collected: 1, already: 0, failed: 0, skipped: false });
        }),
    );
    // 账本的每次读取都先挂着，按测试给的顺序回来。
    const collectedReplies: Array<(rows: Received[]) => void> = [];
    db.fake.on(
      "subscription_collected",
      () =>
        new Promise<Received[]>((resolve) => {
          collectedReplies.push(resolve);
        }),
    );
    const { result } = renderHook(() => useCollect(null), {
      wrapper: ({ children }) => <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>,
    });
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));

    const w2 = work("2");
    act(() => {
      result.current.track([[w2]]);
    });
    await waitFor(() => expect(collectedReplies).toHaveLength(1));
    act(() => {
      result.current.collect(w2);
      result.current.collect(w2);
    });
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    // 收图完成：含这件作品的那一页重读（第 2 次读取）；第 1 次读取还没回来。
    await act(async () => {
      finishCollect();
      await Promise.resolve();
    });
    await waitFor(() => expect(collectedReplies).toHaveLength(2));
    expect(result.current.busy.has("2")).toBe(true);
    // 先让后发的（含已收）返回，再让先发的（未收空列表）迟到返回。
    await act(async () => {
      collectedReplies[1]([
        {
          workId: "2",
          libraries: [{ libraryId: "L", name: "参考库", pages: [0] }],
          coverage: { kind: "known", missing: [] },
        },
      ]);
      await Promise.resolve();
    });
    await act(async () => {
      collectedReplies[0]([]);
      await Promise.resolve();
    });
    expect(result.current.collected.get("2")?.pages.has(0)).toBe(true);
    // 重读落定了才放下“正在收”。
    await waitFor(() => expect(result.current.busy.has("2")).toBe(false));
  });

  it("组件卸载后收图收尾不再补发已收查询（#716）", async () => {
    setup({ libraryId: "L", folderId: "F" });
    let finishCollect: () => void = () => {};
    db.fake.on(
      "subscription_collect",
      () =>
        new Promise<HandReport>((resolve) => {
          finishCollect = () => resolve({ collected: 1, already: 0, failed: 0, skipped: false });
        }),
    );
    const { result, unmount } = renderHook(() => useCollect(null), {
      wrapper: ({ children }) => <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>,
    });
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));

    act(() => {
      result.current.track([[work("2")]]);
    });
    await waitFor(() => expect(db.fake.calls("subscription_collected")).toHaveLength(1));
    act(() => {
      result.current.collect(work("2"));
    });
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    const before = db.fake.calls("subscription_collected").length;
    unmount();
    await act(async () => {
      finishCollect();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(db.fake.calls("subscription_collected")).toHaveLength(before);
  });

  it("读不成时说一次；墙读到新的一页时再试，读成了就显示，之后再失败再说", async () => {
    setup({ libraryId: "L", folderId: "F" });
    let failing = true;
    db.fake.on("subscription_collected", (args: Record<string, unknown>) => {
      if (failing) throw { code: "io" };
      return received(args.works as WorkPages[], db.stored);
    });
    const { result } = renderHook(() => useCollect(null), {
      wrapper: ({ children }) => (
        <ToastProvider>
          <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>
        </ToastProvider>
      ),
    });
    act(() => {
      result.current.track([[work("1")]]);
    });
    await waitFor(() => expect(result.current.lookup.unreadable.has("1")).toBe(true));
    const errors = () => [...document.querySelectorAll('.k-toast[data-tone="error"]')].map((el) => el.textContent);
    await waitFor(() => expect(errors()).toHaveLength(1));
    expect(errors()[0]).toMatch(/^无法读取已收标记：/);
    // 仍读不成：同一段失败不再说。
    act(() => {
      result.current.track([[work("2")]]);
    });
    await waitFor(() => expect(result.current.lookup.unreadable.has("2")).toBe(true));
    expect(db.fake.calls("subscription_collected").length).toBe(3);
    expect(errors()).toHaveLength(1);
    // 恢复以后，下一页到来时之前没读成的页也读成了。
    failing = false;
    act(() => {
      result.current.track([[work("3")]]);
    });
    await waitFor(() => expect(result.current.lookup.resolved.has("1")).toBe(true));
    expect(result.current.collected.get("1")?.names).toEqual(["参考库"]);
    expect(result.current.lookup.unreadable.size).toBe(0);
  });

  it("改收进的库、撤销搬移以后（invalidateCollected）墙上的各页全部重读", async () => {
    setup({ libraryId: "L", folderId: "F" });
    const { result } = renderHook(() => useCollect(null), {
      wrapper: ({ children }) => <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>,
    });
    act(() => {
      result.current.track([[work("1")], [work("2")]]);
    });
    await waitFor(() => expect(result.current.lookup.resolved.size).toBe(2));
    expect(db.fake.calls("subscription_collected")).toHaveLength(2);
    db.stored = [{ workId: "2", libraryId: "B", pages: [0] }];
    act(() => invalidateCollected());
    await waitFor(() => expect(result.current.collected.get("2")?.names).toEqual(["草稿库"]));
    expect(result.current.collected.has("1")).toBe(false);
    expect(db.fake.calls("subscription_collected")).toHaveLength(4);
  });

  it("两面墙交进同一页只读一份；一面墙交还后另一面仍持有，不重读", async () => {
    setup({ libraryId: "L", folderId: "F" });
    const { result } = renderHook(() => useCollect(null), {
      wrapper: ({ children }) => <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>,
    });
    let releaseA: () => void = () => {};
    act(() => {
      releaseA = result.current.track([[work("1"), work("2")]]);
      result.current.track([[work("1"), work("2")]]);
    });
    await waitFor(() => expect(result.current.lookup.resolved.has("2")).toBe(true));
    expect(db.fake.calls("subscription_collected")).toHaveLength(1);
    expect(result.current.collected.get("1")?.names).toEqual(["参考库"]);
    act(() => releaseA());
    await new Promise((r) => setTimeout(r, 0));
    expect(db.fake.calls("subscription_collected")).toHaveLength(1);
    expect(result.current.lookup.resolved.has("1")).toBe(true);
  });
});
