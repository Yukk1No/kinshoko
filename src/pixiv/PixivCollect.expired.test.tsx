import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { account, status } from "../subscriptions/subscriptions.fixtures";
import { inspectWork } from "../test/pixiv";
import { ToastProvider } from "../ui/Toast";
import { OpenCollectedContext, type OpenCollected } from "./openCollected";
import { forgetPageSizes } from "./pageSizes";
import { card, db, prepare, setup, work } from "./PixivCollect.fixtures";
import { findViewer, queryViewer, viewer, viewerDock, viewerTitle } from "./PixivViewer.fixtures";
import { SubscriptionsMain } from "./SubscriptionsMain";

// 登录过期后的单件与按页收图（1.3 跨入口第 20 片）：
// 单作卡片、托盘页、页多选 Dock、单作/页右键菜单、详情单作/选页及两种查看器统一禁用收图且不伪造 busy；
// “在图库里查看”、浏览与退出选择保持可用；重新登录后恢复且不补做过期时的点击。

vi.mock("./imageSize", () => ({
  loadImageSize: () => Promise.resolve({ width: 800, height: 600 }),
}));

beforeEach(() => {
  prepare();
  forgetPageSizes();
});
afterEach(cleanup);

const WRITES = ["remember_pixiv_destination", "subscription_set_bookmark", "subscription_collect"];
const writes = () => db.fake.calls().filter(({ command }) => WRITES.includes(command));
const collectedCalls = () => db.fake.calls("subscription_collect");

const button = (root: HTMLElement, name: string | RegExp) =>
  within(root).getByRole<HTMLButtonElement>("button", { name, hidden: true });
const menuItem = (menu: HTMLElement, name: string | RegExp) => within(menu).getByRole("menuitem", { name });

function mountPage(openCollected: OpenCollected = vi.fn()) {
  const page = (state: "loggedIn" | "expired") => (
    <ToastProvider>
      <OpenCollectedContext value={openCollected}>
        <SaveDestinationProvider safe={false}>
          <SubscriptionsMain
            status={status({ login: { state, account } })}
            safe={false}
            onStatus={() => {}}
            onOpenSettings={() => {}}
          />
        </SaveDestinationProvider>
      </OpenCollectedContext>
    </ToastProvider>
  );
  const view = render(page("loggedIn"));
  return {
    openCollected,
    login: (state: "loggedIn" | "expired") => view.rerender(page(state)),
  };
}

async function waitReady() {
  await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
  await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
  await waitFor(() => expect(db.fake.calls("save_memory").length).toBeGreaterThan(0));
}

async function openMoreMenu(panel: HTMLElement) {
  fireEvent.click(button(panel, "更多操作"));
  return screen.findByRole("menu", { name: "更多操作" });
}

describe("登录过期后的单件与按页收图", () => {
  it("单作卡片箭头、单作右键菜单与单作详情均禁用且不伪造 busy；已收作品保留“在图库里查看”，重新登录后恢复", async () => {
    setup({ libraryId: "L", folderId: null });
    const openCollected = vi.fn();
    const { login } = mountPage(openCollected);
    await waitReady();
    const panel = await inspectWork("作品2，画师");

    const arrow = () => screen.getByRole<HTMLButtonElement>("button", { name: "收进图库“作品2”", hidden: true });
    expect(arrow().disabled).toBe(false);
    expect(button(panel, "收进图库").disabled).toBe(false);

    login("expired");

    // 单作卡片收图箭头禁用且不显示“正在收”
    expect(arrow().disabled).toBe(true);
    expect(within(card("作品2，画师")).queryByText("正在收")).toBeNull();
    fireEvent.click(arrow());

    // 单作详情按钮禁用且不转圈，更多操作里的收图项禁用
    const collectBtn = button(panel, "收进图库");
    expect(collectBtn.disabled).toBe(true);
    expect(collectBtn.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(collectBtn);
    let more = await openMoreMenu(panel);
    expect(menuItem(more, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(menuItem(more, "收到别处…"));
    fireEvent.keyDown(more, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "更多操作" })).toBeNull());

    // 单作右键菜单收图项禁用，浏览项照常
    fireEvent.contextMenu(card("作品2，画师"));
    let menu = await screen.findByRole("menu", { name: "作品2，画师" });
    for (const name of ["在 pixiv 收藏并收图", "收进图库", "收到别处…"]) {
      expect.soft(menuItem(menu, name).getAttribute("aria-disabled"), `单作菜单 ${name}`).toBe("true");
      fireEvent.click(menuItem(menu, name));
    }
    expect(menuItem(menu, /^打开/).getAttribute("aria-disabled")).not.toBe("true");
    expect(menuItem(menu, "在 pixiv 打开").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // 已收作品（作品1）：再收一次与收到别处禁用，“在图库里查看”保持可用
    fireEvent.click(card("作品1，画师"));
    more = await openMoreMenu(panel);
    expect(menuItem(more, "再收一次").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(more, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(more, "在图库里查看").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(menuItem(more, "在图库里查看"));
    expect(openCollected).toHaveBeenCalledWith({ workId: "1", pageCount: 1, page: null });

    fireEvent.contextMenu(card("作品1，画师"));
    menu = await screen.findByRole("menu", { name: "作品1，画师" });
    expect(menuItem(menu, "再收一次").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(menu, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(menu, "在图库里查看").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(menuItem(menu, "在图库里查看"));
    expect(openCollected).toHaveBeenCalledTimes(2);
    expect(writes()).toEqual([]);

    // 重新登录后不补做过期时的点击，卡片收图恢复可用且点击只执行一次
    login("loggedIn");
    expect(writes()).toEqual([]);
    expect(arrow().disabled).toBe(false);
    fireEvent.click(arrow());
    await waitFor(() => expect(collectedCalls()).toHaveLength(1));
    expect((collectedCalls()[0].args.work as PixivWork).id).toBe("2");
  });

  it("托盘页箭头、页多选 Dock、页右键菜单与详情选页统一禁用；已收页保留“在图库里查看”与退出选择，重新登录后恢复", async () => {
    setup({ libraryId: "L", folderId: null });
    db.stored.push({ workId: "3", libraryId: "L", pages: [0] });
    const openCollected = vi.fn();
    const { login } = mountPage(openCollected);
    await waitReady();

    // 打开作品 3（2 页，第 1 页已收、第 2 页未收）的托盘并打开详情面板
    fireEvent.click(await screen.findByRole("button", { name: "2 页" }));
    await screen.findByRole("option", { name: "作品3，第 1 页" });
    const panel = await inspectWork("作品3，第 2 页");

    const pageArrow = () => screen.getByRole<HTMLButtonElement>("button", { name: "只收第 2 页", hidden: true });
    const pageDock = () => screen.getByRole("toolbar", { name: "已选 1 页" });
    expect(pageArrow().disabled).toBe(false);
    expect(button(pageDock(), "收进图库").disabled).toBe(false);

    login("expired");

    // 托盘页收图箭头禁用且不显示“正在收”
    expect(pageArrow().disabled).toBe(true);
    expect(within(card("作品3，第 2 页")).queryByText("正在收")).toBeNull();
    fireEvent.click(pageArrow());

    // 页 Dock 收图禁用，退出选择照常
    expect(button(pageDock(), "收进图库").disabled).toBe(true);
    expect(button(pageDock(), "收到别处…").disabled).toBe(true);
    expect(button(pageDock(), "退出选择").disabled).toBe(false);
    fireEvent.click(button(pageDock(), "收进图库"));
    fireEvent.click(button(pageDock(), "收到别处…"));

    // 详情选页按钮禁用且不转圈，更多操作里的收图禁用
    const panelCollect = button(panel, "只收这一页");
    expect(panelCollect.disabled).toBe(true);
    expect(panelCollect.getAttribute("aria-busy")).toBe("false");
    fireEvent.click(panelCollect);
    let more = await openMoreMenu(panel);
    expect(menuItem(more, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(menuItem(more, "收到别处…"));
    fireEvent.keyDown(more, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "更多操作" })).toBeNull());

    // 页右键菜单收图项禁用，打开与在 pixiv 打开可用
    fireEvent.contextMenu(card("作品3，第 2 页"));
    let menu = await screen.findByRole("menu", { name: "作品3，第 2 页" });
    expect(menuItem(menu, "只收这一页").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(menu, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(menu, /^打开/).getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(menuItem(menu, "只收这一页"));
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // 切到已收的第 1 页：再收一次与收到别处禁用，“在图库里查看”可用，退出选择可用
    fireEvent.click(card("作品3，第 1 页"));
    expect(button(pageDock(), "再收一次").disabled).toBe(true);
    expect(button(pageDock(), "收到别处…").disabled).toBe(true);

    more = await openMoreMenu(panel);
    expect(menuItem(more, "再收一次").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(more, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(more, "在图库里查看").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(menuItem(more, "在图库里查看"));
    expect(openCollected).toHaveBeenCalledWith({ workId: "3", pageCount: 2, page: 0 });

    fireEvent.contextMenu(card("作品3，第 1 页"));
    menu = await screen.findByRole("menu", { name: "作品3，第 1 页" });
    expect(menuItem(menu, "再收一次").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(menu, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(menu, "在图库里查看").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(menuItem(menu, "在图库里查看"));
    expect(openCollected).toHaveBeenCalledTimes(2);
    expect(writes()).toEqual([]);

    // 退出选择在过期态下正常工作
    fireEvent.click(button(pageDock(), "退出选择"));
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "已选 1 页" })).toBeNull());

    // 重新登录后按页收图恢复，且点一次只收第 2 页一次
    login("loggedIn");
    expect(writes()).toEqual([]);
    expect(pageArrow().disabled).toBe(false);
    fireEvent.click(pageArrow());
    await waitFor(() => expect(collectedCalls()).toHaveLength(1));
    expect(collectedCalls()[0].args.selection).toEqual({ kind: "pages", pages: [1], again: false });
  });

  it("墙查看器在登录过期后禁用收图，已收作品保留“在图库里查看”与翻页，重新登录后恢复", async () => {
    setup({ libraryId: "L", folderId: null });
    const openCollected = vi.fn();
    const { login } = mountPage(openCollected);
    await waitReady();

    // 从墙上打开未收的作品 2
    fireEvent.keyDown(card("作品2，画师"), { key: "Enter" });
    await findViewer();
    expect(viewerTitle()).toBe("作品2");
    expect(button(viewerDock(), "在 pixiv 收藏并收图").disabled).toBe(false);

    login("expired");

    // Dock 按钮与右键菜单收图禁用，点击不写入
    expect(button(viewerDock(), "在 pixiv 收藏并收图").disabled).toBe(true);
    fireEvent.click(button(viewerDock(), "在 pixiv 收藏并收图"));
    fireEvent.contextMenu(viewer().querySelector(".viewer-stage") as HTMLElement);
    let menu = await screen.findByRole("menu", { name: "查看器菜单" });
    for (const name of ["在 pixiv 收藏并收图", "收进图库", "收到别处…"]) {
      expect.soft(menuItem(menu, name).getAttribute("aria-disabled"), `查看器菜单 ${name}`).toBe("true");
      fireEvent.click(menuItem(menu, name));
    }
    expect(menuItem(menu, "在 pixiv 打开").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // 翻到已收的作品 1：翻页照常，Dock 的“已收进图库”小菜单与右键菜单仍可“在图库里查看”
    fireEvent.keyDown(viewer(), { key: "ArrowLeft" });
    expect(viewerTitle()).toBe("作品1");
    const collectedBtn = button(viewerDock(), "已收进图库");
    expect(collectedBtn.disabled).toBe(false);
    fireEvent.click(collectedBtn);
    const collectedMenu = await screen.findByRole("menu", { name: "已收进图库" });
    expect(menuItem(collectedMenu, "再收一次").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(collectedMenu, "收到别处…").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem(collectedMenu, "在图库里查看").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(menuItem(collectedMenu, "在图库里查看"));
    expect(openCollected).toHaveBeenCalledWith({ workId: "1", pageCount: 1, page: null });
    expect(writes()).toEqual([]);

    // 翻回作品 2 并重新登录：恢复收图且点一次只收一次
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品2");
    login("loggedIn");
    expect(writes()).toEqual([]);
    fireEvent.contextMenu(viewer().querySelector(".viewer-stage") as HTMLElement);
    menu = await screen.findByRole("menu", { name: "查看器菜单" });
    expect(menuItem(menu, "收进图库").getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(menuItem(menu, "收进图库"));
    await waitFor(() => expect(collectedCalls()).toHaveLength(1));
    expect((collectedCalls()[0].args.work as PixivWork).id).toBe("2");
  });

  it("没有“在图库里查看”上下文时，查看器里已收作品的“已收进图库”按钮在登录过期后整体禁用", async () => {
    setup({ libraryId: "L", folderId: null });
    const page = (state: "loggedIn" | "expired") => (
      <ToastProvider>
        <SaveDestinationProvider safe={false}>
          <SubscriptionsMain
            status={status({ login: { state, account } })}
            safe={false}
            onStatus={() => {}}
            onOpenSettings={() => {}}
          />
        </SaveDestinationProvider>
      </ToastProvider>
    );
    const view = render(page("loggedIn"));
    await waitReady();

    fireEvent.keyDown(card("作品1，画师"), { key: "Enter" });
    await findViewer();
    expect(button(viewerDock(), "已收进图库").disabled).toBe(false);

    view.rerender(page("expired"));
    expect(button(viewerDock(), "已收进图库").disabled).toBe(true);

    view.rerender(page("loggedIn"));
    expect(button(viewerDock(), "已收进图库").disabled).toBe(false);
  });

  it("直达作品查看器在登录过期后禁用收图，翻页与关闭照常，重新登录后恢复", async () => {
    setup({ libraryId: "L", folderId: null });
    const page2 = { ...work("99").pages[0], sourcePage: 1, original: "https://i.pximg.net/img-original/99_p1.png" };
    db.fake.on("subscription_work", () =>
      work("99", { artist: { userId: "77", name: "直达画师" }, pages: [work("99").pages[0], page2] }),
    );
    const { login } = mountPage();
    await waitReady();

    // 通过搜索直达打开作品 99（2 页，未收）
    fireEvent.click(await screen.findByRole("button", { name: /^搜索/ }));
    const box = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.change(box, { target: { value: "https://www.pixiv.net/artworks/99" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(viewerTitle()).toBe("作品99，第 1 页"));
    expect(button(viewerDock(), "只收这一页").disabled).toBe(false);

    login("expired");

    // 直达查看器 Dock 与右键菜单均禁用收图
    expect(button(viewerDock(), "在 pixiv 收藏并收图").disabled).toBe(true);
    expect(button(viewerDock(), "只收这一页").disabled).toBe(true);
    fireEvent.click(button(viewerDock(), "只收这一页"));
    fireEvent.contextMenu(viewer().querySelector(".viewer-stage") as HTMLElement);
    const menu = await screen.findByRole("menu", { name: "查看器菜单" });
    for (const name of ["在 pixiv 收藏并收图", "只收这一页", "收进全部页", "收到别处…"]) {
      expect.soft(menuItem(menu, name).getAttribute("aria-disabled"), `直达查看器菜单 ${name}`).toBe("true");
      fireEvent.click(menuItem(menu, name));
    }
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(writes()).toEqual([]);

    // 翻页照常
    fireEvent.keyDown(viewer(), { key: "ArrowRight" });
    expect(viewerTitle()).toBe("作品99，第 2 页");

    // 重新登录后恢复可收，点击只收这一页仅写入第 2 页一次
    login("loggedIn");
    expect(writes()).toEqual([]);
    expect(button(viewerDock(), "只收这一页").disabled).toBe(false);
    fireEvent.click(button(viewerDock(), "只收这一页"));
    await waitFor(() => expect(collectedCalls()).toHaveLength(1));
    expect(collectedCalls()[0].args.selection).toEqual({ kind: "pages", pages: [1], again: false });

    // Esc 正常关闭
    fireEvent.keyDown(viewer(), { key: "Escape" });
    await waitFor(() => expect(queryViewer()).toBeNull());
  });
});
