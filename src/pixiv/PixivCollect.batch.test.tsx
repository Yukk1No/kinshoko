import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { ArtistJump } from "../subscriptions/artistJump";
import { account, status } from "../subscriptions/subscriptions.fixtures";
import { ToastProvider } from "../ui/Toast";
import { PixivHome } from "./PixivHome";
import { SubscriptionsMain } from "./SubscriptionsMain";
import type { PixivWork } from "../bindings/PixivWork";
import { inspectWork } from "../test/pixiv";
import { card, confirmSave, db, prepare, renderHome, setup, work } from "./PixivCollect.fixtures";
import { useCollect } from "./useCollect";
import { useFeedback } from "./useFeedback";

// 订阅页的双轨状态与多选批量处理（#733）：已收与 pixiv 收藏分开显示；批量按顺序做，说明做成、跳过与没做成的。

beforeEach(prepare);
afterEach(cleanup);

describe("应用内浏览的批量收藏与收图", () => {
  it("自动订阅收进图库、没写 pixiv 收藏的作品：卡片与详情只显示已收，不显示成已收藏", async () => {
    setup({ libraryId: "L", folderId: null });
    renderHome();
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    const panel = await inspectWork("作品1，画师");
    expect(within(panel).getByText("已收")).toBeTruthy();
    expect(within(panel).queryByText("未收藏")).toBeNull();
    // 图已收齐：心形动作只在 pixiv 收藏（#736）。
    expect(within(panel).getByRole("button", { name: "在 pixiv 收藏" })).toBeTruthy();
    expect(within(card("作品1，画师")).queryByRole("img", { name: "已在 pixiv 收藏" })).toBeNull();
  });

  /** 等已收标记与记住的保存目标都读到，再 Ctrl+A 选中墙上的作品，在右键菜单里点 `action`。 */
  async function batch(names: string[] | "all", action: "收藏 + 收图" | "收进图库") {
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    if (names === "all") fireEvent.keyDown(card("作品1，画师"), { key: "a", ctrlKey: true });
    else names.forEach((name, i) => fireEvent.click(card(name), { ctrlKey: i > 0 }));
    const last = names === "all" ? "作品1，画师" : names[names.length - 1];
    fireEvent.contextMenu(card(last));
    const menu = await screen.findByRole("menu", { name: /^已选/ });
    fireEvent.click(within(menu).getByRole("menuitem", { name: action }));
    if (action !== "收进图库" && db.remembered) await confirmSave();
  }

  it("多选“收藏”一件接一件写 pixiv 收藏并收图；说明做成几件、哪几件没做成，不重试", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_set_bookmark", (args) => {
      if (args.illustId === "3") throw { code: "subscriptionSource", reason: { code: "network" } };
      return null;
    });
    renderHome();
    await batch("all", "收藏 + 收图");
    expect(await screen.findByText("无法收藏 1 件：无法连接 pixiv")).toBeTruthy();
    expect(screen.getByText(/“作品3”/)).toBeTruthy();
    expect(screen.getByText(/已收藏 3 件/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
    // 按墙上的顺序一件件写；作品 1 已收，只写 pixiv 收藏；动图只写 pixiv 收藏；作品 3 收藏没写成，图照收。
    expect(db.fake.calls("subscription_set_bookmark").map((c) => c.args.illustId)).toEqual(["1", "2", "3", "4"]);
    expect(db.fake.calls("subscription_collect").map((c) => (c.args.work as PixivWork).id)).toEqual(["2", "3"]);
  });

  it("多选几件都没做成时，单件写入静默，只发一条汇总轻提示", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_set_bookmark", (args) => {
      if (args.illustId === "2" || args.illustId === "3")
        throw { code: "subscriptionSource", reason: { code: "network" } };
      return null;
    });
    renderHome();
    await batch("all", "收藏 + 收图");
    expect(await screen.findByText("无法收藏 2 件：无法连接 pixiv")).toBeTruthy();
    expect(screen.getByText(/“作品2”、“作品3”/)).toBeTruthy();
    expect(screen.getByText(/已收藏 2 件/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
  });

  it("多选“收进图库”只收图、不写 pixiv 收藏；已收的跳过", async () => {
    setup({ libraryId: "L", folderId: null });
    renderHome();
    await batch(["作品1，画师", "作品2，画师"], "收进图库");
    expect(await screen.findByText("已收进图库 1 件，跳过 1 件")).toBeTruthy();
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
    expect(db.fake.calls("subscription_collect").map((c) => (c.args.work as PixivWork).id)).toEqual(["2"]);
  });

  it("一次批量处理没做完时，第二次批量处理不能开始", async () => {
    setup({ libraryId: "L", folderId: null });
    let finish: () => void = () => {};
    db.fake.on("subscription_set_bookmark", () => new Promise<null>((resolve) => (finish = () => resolve(null))));
    renderHome();
    await batch(["作品2，画师", "作品3，画师"], "收藏 + 收图");
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.contextMenu(card("作品3，画师"));
    const menu = await screen.findByRole("menu", { name: /^已选/ });
    expect(within(menu).getByRole("menuitem", { name: "收藏 + 收图" }).getAttribute("aria-disabled")).toBe("true");
    expect(within(menu).getByRole("menuitem", { name: "收进图库" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await act(async () => finish());
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    await act(async () => finish());
    expect(await screen.findByText("已收藏 2 件")).toBeTruthy();
  });

  it("首件收藏期间登录过期，收藏成功也不算全部做完，后续作品跳过", async () => {
    const destination = { libraryId: "L", folderId: null };
    setup(destination);
    const pending = Promise.withResolvers<null>();
    db.fake.on("subscription_set_bookmark", () => pending.promise);
    const { result, rerender } = renderHook(
      (current) => useCollect(useFeedback(null, current.login.state === "expired"), current),
      {
        initialProps: status(),
        wrapper: ({ children }) => (
          <ToastProvider>
            <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>
          </ToastProvider>
        ),
      },
    );
    act(() => result.current.collectMany([work("2"), work("3")], "favorite"));
    expect(result.current.asking?.steps).toMatchObject([
      { bookmark: "public", collect: true },
      { bookmark: "public", collect: true },
    ]);
    await act(() => result.current.confirm(destination));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(result.current.batching).toBe(true);
    rerender(status({ login: { state: "expired", account } }));
    await act(async () => pending.resolve(null));
    await waitFor(() => expect(result.current.batching).toBe(false));
    expect(result.current.busy.size).toBe(0);
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
    expect(screen.queryByText(/已收藏 1 件/)).toBeNull();
    expect(screen.getByText(/已在 pixiv 收藏，未开始收图/)).toBeTruthy();
    expect(screen.getByText(/跳过 1 件/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
  });

  it("批量处理中途离开订阅页：剩下的照做完，用轻提示说明结果", async () => {
    setup({ libraryId: "L", folderId: null });
    let finish: () => void = () => {};
    db.fake.on("subscription_set_bookmark", () => new Promise<null>((resolve) => (finish = () => resolve(null))));
    function Page() {
      const [on, setOn] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOn(false)}>
            离开
          </button>
          {on && <PixivHome safe={false} />}
        </>
      );
    }
    render(
      <ToastProvider>
        <SaveDestinationProvider safe={false}>
          <Page />
        </SaveDestinationProvider>
      </ToastProvider>,
    );
    await batch(["作品2，画师", "作品3，画师"], "收藏 + 收图");
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "离开" }));
    expect(screen.queryByRole("option", { name: "作品2，画师" })).toBeNull();
    await act(async () => finish());
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    await act(async () => finish());
    expect(await screen.findByText("已收藏 2 件")).toBeTruthy();
    expect(db.fake.calls("subscription_collect").map((c) => (c.args.work as PixivWork).id)).toEqual(["2", "3"]);
  });

  it("多选“收藏”时先定保存目标；在对话框里取消，什么也不写", async () => {
    setup(null);
    renderHome();
    await batch(["作品2，画师", "作品3，画师"], "收藏 + 收图");
    const dialog = await screen.findByRole("dialog", { name: "收进哪里" });
    expect(within(dialog).getByText("2 件作品")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
  });
});

describe("登录过期后的批量收图", () => {
  const NAMES = ["收藏 + 收图", "收进图库", "收到别处…"];
  const WRITES = ["remember_pixiv_destination", "subscription_set_bookmark", "subscription_collect"];
  const writes = () => db.fake.calls().filter(({ command }) => WRITES.includes(command));
  const collected = () => db.fake.calls("subscription_collect").map((c) => (c.args.work as PixivWork).id);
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
  const dock = () => screen.getByRole("toolbar", { name: "已选 2 件" });
  const panel = () => screen.getByRole("complementary", { name: "详情" });
  const openMenu = async () => {
    fireEvent.contextMenu(card("作品3，画师"));
    return screen.findByRole("menu", { name: "已选 2 件" });
  };
  const button = (root: HTMLElement, name: string) =>
    within(root).getByRole<HTMLButtonElement>("button", { name, hidden: true });
  const item = (menu: HTMLElement, name: string) => within(menu).getByRole("menuitem", { name });

  /** 登录有效时打开详情面板，选中作品 2 和 3；返回改登录状态的函数。 */
  async function selectTwo() {
    setup({ libraryId: "L", folderId: null });
    const view = render(page("loggedIn"));
    await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    await inspectWork("作品2，画师");
    fireEvent.click(card("作品3，画师"), { ctrlKey: true });
    await waitFor(() => expect(button(dock(), "收进图库").disabled).toBe(false));
    return (state: "loggedIn" | "expired") => view.rerender(page(state));
  }

  it("Dock、详情与右键菜单里的收图都不能点，不弹确认也不写入；仍能退出选择", async () => {
    const login = await selectTwo();
    login("expired");

    for (const name of NAMES) expect.soft(button(dock(), name).disabled, `Dock ${name}`).toBe(true);
    for (const name of NAMES.slice(1)) expect.soft(button(panel(), name).disabled, `详情 ${name}`).toBe(true);
    for (const name of NAMES) fireEvent.click(button(dock(), name));
    for (const name of NAMES.slice(1)) fireEvent.click(button(panel(), name));
    const menu = await openMenu();
    for (const name of NAMES) {
      expect.soft(item(menu, name).getAttribute("aria-disabled"), `菜单 ${name}`).toBe("true");
      fireEvent.click(item(menu, name));
    }
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(writes()).toEqual([]);

    // 过期只停收图：作品还在墙上，选择也还能放下。
    expect(button(dock(), "退出选择").disabled).toBe(false);
    fireEvent.click(button(dock(), "退出选择"));
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "已选 2 件" })).toBeNull());
    expect(card("作品2，画师").getAttribute("aria-selected")).toBe("false");
  });

  it("右键菜单开着时登录过期，菜单里的收图当场不能点", async () => {
    const login = await selectTwo();
    const menu = await openMenu();
    for (const name of NAMES) expect(item(menu, name).getAttribute("aria-disabled")).not.toBe("true");
    login("expired");
    for (const name of NAMES) expect(item(menu, name).getAttribute("aria-disabled"), name).toBe("true");
  });

  it.each([
    ["Dock", async () => button(dock(), "收进图库")],
    ["详情", async () => button(panel(), "收进图库")],
    ["右键菜单", async () => item(await openMenu(), "收进图库")],
  ] as const)("重新登录后%s里的收图恢复，过期时点过的不补做，点一次只收一次", async (_place, find) => {
    const login = await selectTwo();
    login("expired");
    fireEvent.click(button(dock(), "收进图库"));
    login("loggedIn");
    expect(writes()).toEqual([]);

    const action = await find();
    expect(action.matches(":disabled, [aria-disabled='true']")).toBe(false);
    fireEvent.click(action);
    expect(await screen.findByText("已收进图库 2 件")).toBeTruthy();
    expect(collected()).toEqual(["2", "3"]);
    expect(writes()).toHaveLength(2);
  });
});

describe("离页后的批量写入", () => {
  const destination = { libraryId: "L", folderId: null };
  function Batch({ favorite }: { favorite: boolean }) {
    const collecting = useCollect(useFeedback(), status());
    return (
      <button
        type="button"
        onClick={() => {
          if (collecting.asking) void collecting.confirm(destination);
          else
            collecting.collectMany([work("2"), work("3", { explicit: true })], favorite ? "favorite" : "collect", {
              choose: true,
            });
        }}
      >
        {collecting.asking ? "确认" : "开始"}
      </button>
    );
  }

  function page(visible: boolean, current = status(), generation = 0, favorite = true) {
    return (
      <ToastProvider>
        <ArtistJump
          section={visible ? "subscriptions" : "browse"}
          generation={generation}
          navigate={() => {}}
          onOpenSettings={() => {}}
          safe={generation === 1}
          status={current}
        >
          <SaveDestinationProvider safe={generation === 1}>
            {visible && <Batch favorite={favorite} />}
          </SaveDestinationProvider>
        </ArtistJump>
      </ToastProvider>
    );
  }

  function start(favorite = true) {
    const view = render(page(true, status(), 0, favorite));
    fireEvent.click(screen.getByText("开始"));
    fireEvent.click(screen.getByText("确认"));
    view.rerender(page(false));
    return view;
  }

  it.each([
    ["换号", status({ login: { state: "loggedIn", account: { ...account, userId: "2" } } }), 0],
    ["退出再登录", status({ login: { state: "loggedOut" } }), 0],
    ["过期再登录", status({ login: { state: "expired", account } }), 0],
    ["安全模式往返", status(), 2],
    ["同账号离页", status(), 0],
  ] as const)("%s：首件收藏回执到达后只继续仍有效的批次", async (name, current, generation) => {
    setup(destination);
    const pending = Promise.withResolvers<null>();
    db.fake.on("subscription_set_bookmark", () => pending.promise);
    const view = start();
    view.rerender(page(false, current, generation));
    view.rerender(page(false, status(), generation));
    await act(async () => pending.resolve(null));
    const valid = name === "同账号离页";
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(valid ? 2 : 1);
    expect(db.fake.calls("subscription_collect")).toHaveLength(valid ? 2 : 0);
    expect(db.fake.calls("subscription_set_bookmark")[0].args.ownerUserId).toBe(account.userId);
  });

  it.each([0, 1, 2])("末件收图延迟失败：安全模式切换 %i 次后仍统计数量，跨代不列标题", async (generation) => {
    setup(destination);
    const pending = Promise.withResolvers<never>();
    db.fake.on("subscription_collect", ({ work }) =>
      work.id === "3" ? pending.promise : { collected: 1, already: 0, failed: 0, skipped: false },
    );
    const view = start(false);
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(2));
    view.rerender(page(false, status(), generation));
    await act(async () => pending.reject({ code: "subscriptionSource", reason: { code: "network" } }));
    expect(screen.getByText(/无法收进图库 1 件/)).toBeTruthy();
    expect(screen.getByText(/已收进图库 1 件/)).toBeTruthy();
    expect(document.body.textContent?.includes("作品3")).toBe(generation === 0);
  });
});
