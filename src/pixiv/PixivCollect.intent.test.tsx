import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { account, status } from "../subscriptions/subscriptions.fixtures";
import { ToastProvider } from "../ui/Toast";
import { card, confirmSave, db, prepare, renderHome, setup, work } from "./PixivCollect.fixtures";
import { useCollect } from "./useCollect";
import { useFeedback } from "./useFeedback";

beforeEach(prepare);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const destination = { libraryId: "L", folderId: "F" };

async function ready() {
  renderHome();
  await waitFor(() => expect(within(card("作品1，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
  await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
}

function noWrites() {
  const writes = ["remember_pixiv_destination", "subscription_set_bookmark", "subscription_collect"];
  const commands = db.fake.calls().map(({ command }) => command);
  expect(commands.filter((command) => writes.includes(command))).toEqual([]);
}

describe("收图与 pixiv 收藏的决定分开", () => {
  it("记住的是位置。点心形仍说明公开性，取消没有任何写入", async () => {
    setup(destination);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收藏.*“作品2”/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("button", { name: "在 pixiv 公开收藏并收图" })).toBeTruthy();
    expect(dialog.getByText("人体")).toBeTruthy();
    noWrites();
    fireEvent.click(dialog.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    noWrites();
  });

  it("右键菜单里只收藏也先确认公开性，取消没有任何写入", async () => {
    // jsdom 没有 CSS.escape，菜单找起飞的那张卡片要用。
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    setup(destination);
    await ready();
    fireEvent.contextMenu(card("作品1，画师"));
    const menu = within(await screen.findByRole("menu", { name: "作品1，画师" }));
    fireEvent.click(menu.getByRole("menuitem", { name: "在 pixiv 收藏" }));
    const dialog = within(await screen.findByRole("dialog", { name: "在 pixiv 收藏" }));
    expect(dialog.getByRole("button", { name: "在 pixiv 公开收藏" })).toBeTruthy();
    noWrites();
    fireEvent.click(dialog.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    noWrites();
  });

  it("没有收藏也能从卡片只收进上次的图库，不改 pixiv 收藏", async () => {
    setup(destination);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收进图库“作品2”/ }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.destination).toEqual(destination);
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("首次只收图说明不更改收藏，缺页收图也一样", async () => {
    setup(null);
    db.stored.push({ workId: "3", libraryId: "L", pages: [0] });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "补收“作品3”其余 1 页" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/不更改 pixiv 收藏/)).toBeTruthy();
    expect(dialog.getByRole("button", { name: "收进图库" })).toBeTruthy();
    noWrites();
  });

  it("动图只确认 pixiv 非公开收藏，不选位置，不收图", async () => {
    setup(null);
    db.fake.on("subscription_browse", () => ({
      works: [work("1"), work("4", { kind: "animation", explicit: true })],
      next: null,
    }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收藏.*“作品4”/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("combobox")).toBeNull();
    noWrites();
    fireEvent.click(dialog.getByRole("button", { name: "在 pixiv 非公开收藏" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toEqual({ illustId: "4", on: true, private: true });
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(db.fake.calls("remember_pixiv_destination")).toHaveLength(0);
  });

  it("站外成功、本地失败时保留原页范围，不重放收藏", async () => {
    setup(destination);
    db.fake.on("subscription_collect", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收藏.*“作品2”/ }));
    await confirmSave();
    expect(await screen.findByText("已在 pixiv 收藏，未能全部收进图库")).toBeTruthy();
    db.fake.on("subscription_collect", () => ({ collected: 1, already: 0, failed: 0, skipped: false }));
    fireEvent.click(await screen.findByText("重试收图", { selector: "button.k-toast-action" }));
    await confirmSave("收进图库");
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(2));
    expect(db.fake.calls("subscription_collect")[1].args.selection).toEqual({ kind: "all", again: false });
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
  });

  it("旧版多页记录不确定缺页时重试用全部页，仍跳过已证实收好的页", async () => {
    setup(destination);
    db.stored.push({ workId: "3", libraryId: "L", pages: [0], unverified: true });
    db.fake.on("subscription_collect", () => ({ collected: 0, already: 0, failed: 1, skipped: false }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收藏.*“作品3”/ }));
    await confirmSave();
    fireEvent.click(await screen.findByText("重试收图", { selector: "button.k-toast-action" }));
    await confirmSave("收进图库");
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(2));
    expect(db.fake.calls("subscription_collect")[1].args.selection).toEqual({ kind: "all", again: false });
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
  });

  it("本地成功、站外失败时重试仍要确认公开性，不再收图", async () => {
    setup(destination);
    db.fake.on("subscription_set_bookmark", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /收藏.*“作品2”/ }));
    await confirmSave();
    expect(await screen.findByText("已收进图库，未能在 pixiv 收藏")).toBeTruthy();
    db.fake.on("subscription_set_bookmark", () => null);
    fireEvent.click(await screen.findByText("重试 pixiv 收藏", { selector: "button.k-toast-action" }));
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
    await confirmSave("在 pixiv 公开收藏");
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    expect(db.fake.calls("subscription_collect")).toHaveLength(1);
  });

  it.each(["取消", "卸载"])("%s后立即作废确认，即使旧回调在同一轮里迟到也不写入", async (action) => {
    setup(null);
    const { result, unmount } = renderHook(() => useCollect(useFeedback(), status()), {
      wrapper: ({ children }) => <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>,
    });
    act(() => result.current.collect(work("2"), { bookmark: true }));
    expect(result.current.asking).toBeTruthy();
    const { cancel, confirm } = result.current;
    await act(async () => {
      if (action === "取消") cancel();
      else unmount();
      await confirm(destination);
    });
    noWrites();
  });

  it("登录过期后丢掉待确认的请求，旧的确认函数也失效", async () => {
    setup(destination);
    const { result, rerender } = renderHook((current) => useCollect(useFeedback(), current), {
      initialProps: status(),
      wrapper: ({ children }) => <SaveDestinationProvider safe={false}>{children}</SaveDestinationProvider>,
    });
    act(() => result.current.collect(work("2"), { bookmark: true }));
    expect(result.current.asking).toBeTruthy();
    const confirm = result.current.confirm;
    rerender(status({ login: { state: "expired", account } }));
    expect(result.current.asking).toBeNull();
    await act(() => confirm(destination));
    rerender(status());
    expect(result.current.asking).toBeNull();
    noWrites();
  });

  it.each(["成功", "失败"])("确认两项后登录过期，收藏%s时说明收图未开始", async (outcome) => {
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
    act(() => result.current.collect(work("2"), { bookmark: true }));
    expect(result.current.asking?.steps).toMatchObject([{ bookmark: "public", collect: true }]);
    act(() => {
      void result.current.confirm(destination);
    });
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(result.current.busy.has("2")).toBe(true);
    rerender(status({ login: { state: "expired", account } }));
    await act(async () => {
      if (outcome === "成功") pending.resolve(null);
      else pending.reject({ code: "subscriptionSource", reason: { code: "network" } });
    });
    await waitFor(() => expect(result.current.busy.size).toBe(0));
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(screen.queryByText(/已收进图库/)).toBeNull();
    const bookmark = outcome === "成功" ? "已在 pixiv 收藏" : "无法加入 pixiv 收藏：无法连接 pixiv";
    expect(screen.getByText(`${bookmark}，未开始收图`)).toBeTruthy();
    expect(screen.queryByText(/重试/)).toBeNull();
  });

  it.each(["取消", "确认"])("批量把公开、非公开、只收图分开数，%s时按每件作品的决定执行", async (action) => {
    setup(destination);
    db.fake.on("subscription_browse", () => ({
      works: [work("1"), work("2", { explicit: true }), work("3", { bookmarked: true })],
      next: null,
    }));
    await ready();
    fireEvent.keyDown(card("作品1，画师"), { key: "a", ctrlKey: true });
    fireEvent.contextMenu(card("作品1，画师"));
    const menu = within(await screen.findByRole("menu", { name: /^已选/ }));
    fireEvent.click(menu.getByRole("menuitem", { name: /收藏/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/公开收藏 1 件.*非公开收藏 1 件/)).toBeTruthy();
    expect(dialog.getByText(/收进图库 2 件/)).toBeTruthy();
    noWrites();
    if (action === "取消") {
      fireEvent.click(dialog.getByRole("button", { name: "取消" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      noWrites();
      return;
    }
    await confirmSave("在 pixiv 收藏并收图");
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(2));
    expect(db.fake.calls("subscription_set_bookmark").map(({ args }) => args)).toEqual([
      { illustId: "1", on: true, private: false },
      { illustId: "2", on: true, private: true },
    ]);
    expect(db.fake.calls("subscription_collect").map(({ args }) => args)).toMatchObject([
      { work: { id: "2" }, destination },
      { work: { id: "3" }, destination },
    ]);
  });
});
