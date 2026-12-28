import { emit } from "@tauri-apps/api/event";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import type { Received } from "../bindings/Received";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { inspectWork, openPanelMenu } from "../test/pixiv";
import { pushStateChanged } from "../test/stateChanged";
import { tipText } from "../test/tip";
import { ToastProvider } from "../ui/Toast";
import { OpenCollectedContext } from "./openCollected";
import { card, db, prepare, received, setup } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";
import { viewer, viewerDock } from "./PixivViewer.fixtures";

// 订阅页的已收账本（#956）：墙、详情面板、右键菜单与查看器读同一份；库名、旧版多页记录、补收其余页与“在图库里查看”。

beforeEach(prepare);
afterEach(cleanup);

function renderWith(open: ((target: unknown) => void) | null = vi.fn()) {
  render(
    <ToastProvider>
      <SaveDestinationProvider safe={false}>
        <OpenCollectedContext value={open}>
          <PixivHome safe={false} />
        </OpenCollectedContext>
      </SaveDestinationProvider>
    </ToastProvider>,
  );
  return open;
}

/** 等记住的保存目标能用（资料库列表读到）。 */
async function destinationReady() {
  await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
  await new Promise((r) => setTimeout(r, 0));
}

const menuLabels = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent);

const initial: SubscriptionStatus = {
  enabled: true,
  login: { state: "loggedIn", account: { userId: "1", name: "me", explicitAllowed: true, avatar: "" } },
  checking: false,
  newCount: 0,
  signingIn: false,
  backoffUntil: null,
};

describe("已收账本", () => {
  it("检查中途才打开墙，第一条推送就是结束且数量没变，也要重读", async () => {
    setup(null);
    db.fake.on("subscription_status", { ...initial, checking: true });
    renderWith();
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    const before = db.fake.calls("subscription_collected").length;
    db.stored = [];
    await act(() => emit("subscription-status", initial));
    expect(db.fake.calls("subscription_collected")).toHaveLength(before + 1);
    expect(within(card("作品1，画师")).queryByRole("img", { name: "已收" })).toBeNull();
  });

  it("后台检查时手动补收马上更新，自动收图在检查结束时更新角标", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_status", initial);
    db.stored = [{ workId: "3", libraryId: "B", pages: [0] }];
    renderWith();
    await waitFor(() => expect(within(card("作品3，画师")).getByText("1/2")).toBeTruthy());
    await destinationReady();
    const status = (checking: boolean, newCount: number) =>
      act(() => emit("subscription-status", { ...initial, checking, newCount }));
    await status(true, 0);
    const panel = await inspectWork("作品3，画师");
    fireEvent.click(within(panel).getByRole("button", { name: "补收其余 1 页" }));
    await waitFor(() => expect(within(card("作品3，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    db.stored.push({ workId: "2", libraryId: "L", pages: [0] });
    await status(true, 1);
    expect(within(card("作品2，画师")).queryByRole("img", { name: "已收" })).toBeNull();
    await status(false, 1);
    expect(within(card("作品2，画师")).getByRole("img", { name: "已收" })).toBeTruthy();
  });

  it("收在几个库里：详情写各库的名字，已移除的只写个数；卡片角标悬停写同样的库", async () => {
    setup({ libraryId: "L", folderId: null });
    db.stored = [
      { workId: "1", libraryId: "L", pages: [0] },
      { workId: "1", libraryId: "B", pages: [0] },
      { workId: "1", libraryId: "X", pages: [0] },
      { workId: "2", libraryId: "X", pages: [0] },
    ];
    renderWith();
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    expect(await tipText(within(card("作品1，画师")).getByRole("img", { name: "已收" }))).toBe(
      "已收进「参考库」「草稿库」，另有 1 个已移除的图库",
    );
    const panel = await inspectWork("作品1，画师");
    expect(within(panel).getByLabelText("所在图库")).toBeTruthy();
    expect(within(panel).getByText("「参考库」「草稿库」，另有 1 个已移除的图库")).toBeTruthy();
    // 只收在已移除的库里：不借保存目标的名字冒充。
    fireEvent.click(screen.getByRole("option", { name: "作品2，画师" }));
    await waitFor(() => expect(within(panel).getByText("1 个已移除的图库")).toBeTruthy());
    expect(within(panel).queryByText(/参考库/)).toBeNull();
  });

  it("收了几页、跨库：详情与卡片箭头只补收缺的页，收齐后换成勾", async () => {
    setup({ libraryId: "L", folderId: null });
    db.stored = [{ workId: "3", libraryId: "B", pages: [0] }];
    renderWith();
    await waitFor(() => expect(within(card("作品3，画师")).getByText("1/2")).toBeTruthy());
    await destinationReady();
    const panel = await inspectWork("作品3，画师");
    const add = within(panel).getByRole("button", { name: "补收其余 1 页" });
    expect(within(panel).getByText("已收 1 / 2 页")).toBeTruthy();
    expect(within(panel).getByText("「草稿库」")).toBeTruthy();
    fireEvent.click(add);
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.selection).toEqual({ kind: "missing" });
    await waitFor(() => expect(within(card("作品3，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    expect(within(panel).getByText("「草稿库」「参考库」")).toBeTruthy();
    expect(within(panel).getByText("已收").closest("button")).toBeNull();
    expect(add.isConnected).toBe(false);
  });

  it("旧版多页记录：只给作品级已收，不补收其余页、不按页跳转；全收与再收一次照旧", async () => {
    setup({ libraryId: "L", folderId: null });
    db.stored = [{ workId: "3", libraryId: "L", pages: [0], unverified: true }];
    const open = renderWith();
    await waitFor(() => expect(within(card("作品3，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    // 作品级的勾不带页数，也不画成收齐了的圆勾。
    expect(within(card("作品3，画师")).queryByText("1/2")).toBeNull();
    expect(card("作品3，画师").querySelector(".pw-collected.is-all")).toBeNull();
    await destinationReady();
    const panel = await inspectWork("作品3，画师");
    expect(within(panel).getByText("已收")).toBeTruthy();
    const more = await openPanelMenu(panel);
    expect(menuLabels(more)).toEqual(["在图库里查看", "再收一次", "收到别处…"]);
    fireEvent.click(within(more).getByRole("menuitem", { name: "在图库里查看" }));
    expect(open).toHaveBeenCalledWith({ workId: "3", pageCount: 2, page: null });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // 右键菜单同样只有作品级的收图，没有“补收其余 1 页”。
    fireEvent.contextMenu(card("作品3，画师"));
    const menu = await screen.findByRole("menu");
    expect(menuLabels(menu)).toContain("收进图库");
    expect(menuLabels(menu)).not.toContain("补收其余 1 页");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(within(panel).getByRole("button", { name: "收进图库" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.selection).toEqual({ kind: "all", again: false });
  });

  it("收进的库离线了照样写名字", async () => {
    setup({ libraryId: "L", folderId: null });
    db.stored = [{ workId: "1", libraryId: "B", pages: [0] }];
    // 草稿库还登记着、只是打不开：账本照样给名字（名字来自登记表，不看在不在线）。
    db.fake.on("workspace_directories", {
      status: {
        revision: "test",
        libraries: [
          { library: { id: "L", name: "参考库", root: "C:/l" }, unavailable: null },
          { library: { id: "B", name: "草稿库", root: "E:/b" }, unavailable: { code: "notALibrary", path: "E:/b" } },
        ],
      },
      registrationOrder: [],
      providers: [
        {
          registration: { library: { id: "L", name: "参考库", root: "C:/l" }, unavailable: null },
          sidebar: { all: 0, trash: 0, folders: [] },
          unassigned: 0,
          descendants: {},
        },
      ],
    });
    renderWith();
    const panel = await inspectWork("作品1，画师");
    await waitFor(() => expect(within(panel).getByText("「草稿库」")).toBeTruthy());
  });

  it("登记表变了（改名）就重读，详情跟着换名字", async () => {
    setup({ libraryId: "L", folderId: null });
    renderWith();
    const panel = await inspectWork("作品1，画师");
    await waitFor(() => expect(within(panel).getByText("「参考库」")).toBeTruthy());
    db.fake.on("subscription_collected", (args) =>
      received(args.works, db.stored).map(
        (row): Received => ({ ...row, libraries: row.libraries.map((l) => ({ ...l, name: "人体参考" })) }),
      ),
    );
    const before = db.fake.calls("subscription_collected").length;
    await act(() => pushStateChanged(["workspace"]));
    await waitFor(() => expect(within(panel).getByText("「人体参考」")).toBeTruthy());
    expect(db.fake.calls("subscription_collected").length).toBeGreaterThan(before);
  });

  it("三处入口是同一个意图：详情面板、墙的右键菜单与查看器的已收菜单", async () => {
    setup({ libraryId: "L", folderId: null });
    const open = renderWith();
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    const target = { workId: "1", pageCount: 1, page: null };

    const panel = await inspectWork("作品1，画师");
    fireEvent.click(within(await openPanelMenu(panel)).getByRole("menuitem", { name: "在图库里查看" }));
    expect(open).toHaveBeenLastCalledWith(target);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.contextMenu(card("作品1，画师"));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "在图库里查看" }));
    expect(open).toHaveBeenLastCalledWith(target);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.keyDown(card("作品1，画师"), { key: "Enter" });
    expect(viewer()).toBeTruthy();
    fireEvent.click(within(viewerDock()).getByRole("button", { name: "已收进图库" }));
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "在图库里查看" }));
    expect(open).toHaveBeenLastCalledWith(target);
    expect(open).toHaveBeenCalledTimes(3);
  });

  it("没收过的作品、单独渲染的订阅页（没有这个意图）都不给“在图库里查看”", async () => {
    setup({ libraryId: "L", folderId: null });
    renderWith();
    fireEvent.contextMenu(await screen.findByRole("option", { name: "作品2，画师" }));
    expect(menuLabels(await screen.findByRole("menu"))).not.toContain("在图库里查看");
    cleanup();
    renderWith(null);
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    fireEvent.contextMenu(card("作品1，画师"));
    expect(menuLabels(await screen.findByRole("menu"))).not.toContain("在图库里查看");
  });

  it("多选的“收到别处…”先问保存目标，已收的也再收一次", async () => {
    setup({ libraryId: "L", folderId: null });
    renderWith();
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    await destinationReady();
    fireEvent.click(card("作品1，画师"));
    fireEvent.click(card("作品2，画师"), { ctrlKey: true });
    fireEvent.contextMenu(card("作品2，画师"));
    const menu = await screen.findByRole("menu", { name: "已选 2 件" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "收到别处…" }));
    const dialog = await screen.findByRole("dialog", { name: "收进哪里" });
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "收进图库" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(2));
    for (const call of db.fake.calls("subscription_collect")) {
      expect(call.args.selection).toEqual({ kind: "all", again: true });
      expect(call.args.destination).toEqual({ libraryId: "L", folderId: null });
    }
  });
});

it("账本读取失败不声称未收，也不藏起收图入口", async () => {
  setup({ libraryId: "L", folderId: null });
  db.fake.on("subscription_collected", () => Promise.reject({ code: "io" }));
  renderWith();
  fireEvent.click(await screen.findByRole("option", { name: "作品1，画师" }));
  fireEvent.click(screen.getByRole("button", { name: "详情" }));
  const panel = within(await screen.findByRole("complementary", { name: "详情" }));
  expect(await panel.findByText("无法读取收图记录")).toBeTruthy();
  expect(panel.queryByText("未收")).toBeNull();
  expect(panel.getByRole("button", { name: "收进图库" })).toBeTruthy();
});
