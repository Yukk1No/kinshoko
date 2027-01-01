import { BookmarkMemory, useBookmarkMemory } from "../subscriptions/bookmarkMemory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { PixivHome } from "./PixivHome";
import { useFeedback } from "./useFeedback";
import { inspectWork } from "../test/pixiv";
import { ToastProvider, useToast } from "../ui/Toast";
import { card, confirmSave, db, prepare, renderHome, setup, work } from "./PixivCollect.fixtures";
import { findViewer, viewerDock } from "./PixivViewer.fixtures";

// 勾形与心形（#736）：勾形只说收进了图库，心形只说 pixiv 收藏或收藏动作。四种组合下卡片与详情面板的状态、
// 按钮名称和点下去写的东西都分开。

beforeEach(prepare);
afterEach(cleanup);

/** 四种组合：作品1 未收未收藏，作品2 已收未收藏（自动订阅收的），作品3 未收已收藏，作品4 已收已收藏。 */
function quadrants() {
  // 没有记住的保存目标：走收图的动作会先问“收进哪里”，只写 pixiv 收藏的不会。
  setup(null);
  db.stored = [
    { workId: "2", libraryId: "L", pages: [0] },
    { workId: "4", libraryId: "L", pages: [0] },
  ];
  db.fake.on("subscription_browse", (args) =>
    args.feed.kind === "following"
      ? {
          works: [work("1"), work("2"), work("3", { bookmarked: true }), work("4", { bookmarked: true })],
          next: null,
        }
      : { works: [], next: null },
  );
  renderHome();
}

/** 已在 pixiv 收藏：右下角的实心心形是取消收藏的按钮（卡片的兄弟元素）。 */
const heartState = (name: string) => screen.queryByRole("button", { name: `取消 pixiv 收藏“${name.split("，")[0]}”` });
const checkState = (name: string) => within(card(name)).queryByRole("img", { name: "已收" });
/** 卡片右下角的心形按钮（卡片的兄弟元素）。 */
const heartButton = (title: string) =>
  screen.queryByRole("button", { name: `在 pixiv 收藏并收图“${title}”` }) ??
  screen.queryByRole("button", { name: `在 pixiv 收藏“${title}”` });

describe("卡片上的勾形与心形", () => {
  it("四种组合各自的状态与心形按钮", async () => {
    quadrants();
    await waitFor(() => expect(checkState("作品2，画师")).toBeTruthy());
    await waitFor(() => expect(checkState("作品4，画师")).toBeTruthy());

    // 未收未收藏：没有勾形和心形状态；心形按钮同时写 pixiv 收藏并收进图库。
    expect(checkState("作品1，画师")).toBeNull();
    expect(heartState("作品1，画师")).toBeNull();
    expect(heartButton("作品1")?.getAttribute("aria-label")).toBe("在 pixiv 收藏并收图“作品1”");

    // 已收未收藏：只有勾形；心形按钮只在 pixiv 收藏，不显示成已收藏。
    expect(heartState("作品2，画师")).toBeNull();
    expect(heartButton("作品2")?.getAttribute("aria-label")).toBe("在 pixiv 收藏“作品2”");

    // 未收已收藏：只有心形状态，没有心形按钮。
    expect(checkState("作品3，画师")).toBeNull();
    expect(heartState("作品3，画师")).toBeTruthy();
    expect(heartButton("作品3")).toBeNull();

    // 已收已收藏：勾形与心形都在，没有按钮。
    expect(heartState("作品4，画师")).toBeTruthy();
    expect(heartButton("作品4")).toBeNull();

    // 卡片上不再有“收藏”文字胶囊：心形按钮只有图标，名称在悬停提示与无障碍名称里。
    expect(heartButton("作品1")?.textContent).toBe("");
    expect(screen.queryByRole("button", { name: "收藏" })).toBeNull();
  });

  it("已收未收藏的心形只写 pixiv 收藏：不收图，也不问收进哪里", async () => {
    quadrants();
    await waitFor(() => expect(heartButton("作品2")?.getAttribute("aria-label")).toBe("在 pixiv 收藏“作品2”"));
    fireEvent.click(heartButton("作品2") as HTMLElement);
    await confirmSave("在 pixiv 公开收藏");
    await waitFor(() => expect(heartState("作品2，画师")).toBeTruthy());
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toEqual({ illustId: "2", on: true, private: false });
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    // 收藏好了，心形成了状态，按钮收起。
    expect(heartButton("作品2")).toBeNull();
  });

  it("未收未收藏的心形是“收藏”：先选收进哪里，再写 pixiv 收藏并收图", async () => {
    quadrants();
    fireEvent.click((await screen.findByRole("button", { name: "在 pixiv 收藏并收图“作品1”" })) as HTMLElement);
    expect(await screen.findByRole("dialog", { name: "收进哪里" })).toBeTruthy();
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
  });
});

describe("详情面板的按钮层级", () => {
  it("两种去向各有独立图标入口，侧栏不放收藏并收图组合按钮", async () => {
    quadrants();
    await waitFor(() => expect(checkState("作品2，画师")).toBeTruthy());
    const panel = await inspectWork("作品1，画师");
    expect(within(panel).queryByRole("button", { name: "在 pixiv 收藏并收图" })).toBeNull();
    expect(within(panel).getByRole("button", { name: "在 pixiv 收藏" })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "收进图库" })).toBeTruthy();
    // 收图记录读到了才写未收。
    expect(await within(panel).findByText("未收")).toBeTruthy();
    const heart = within(panel).getByRole("button", { name: "在 pixiv 收藏", pressed: false });
    heart.focus();
    expect(document.activeElement).toBe(heart);
    expect(heart.textContent).toBe("");
    expect(heart.querySelector("svg")).toBeTruthy();
    const collect = within(panel).getByRole("button", { name: "收进图库" });
    expect(collect.textContent).toBe("");
    expect(collect.querySelector("svg")).toBeTruthy();
    const open = within(panel).getByRole("link", { name: "在 pixiv 打开" });
    expect(open.classList.contains("k-icon-btn")).toBe(true);
    expect(open.textContent).toBe("");

    fireEvent.click(card("作品2，画师"));
    await waitFor(() => expect(within(panel).getByRole("heading", { name: "作品2" })).toBeTruthy());
    expect(within(panel).getByRole("button", { name: "在 pixiv 收藏" })).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "在 pixiv 收藏并收图" })).toBeNull();
    expect(within(panel).queryByText("未收藏")).toBeNull();

    fireEvent.click(card("作品3，画师"));
    await waitFor(() => expect(within(panel).getByRole("heading", { name: "作品3" })).toBeTruthy());
    expect(within(panel).getByRole("button", { name: "收进图库" })).toBeTruthy();
    const filled = within(panel).getByRole("button", { name: "取消 pixiv 收藏", pressed: true });
    expect(filled.classList.contains("pw-heart-filled")).toBe(true);

    fireEvent.click(card("作品4，画师"));
    await waitFor(() => expect(within(panel).getByRole("heading", { name: "作品4" })).toBeTruthy());
    expect(within(panel).getByRole("button", { name: "取消 pixiv 收藏" })).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "收进图库" })).toBeNull();
    expect(within(panel).getByRole("link", { name: "在 pixiv 打开" })).toBeTruthy();
  });

  it("面板里已收未收藏的“在 pixiv 收藏”不收图，也不问收进哪里", async () => {
    quadrants();
    await waitFor(() => expect(checkState("作品2，画师")).toBeTruthy());
    const panel = await inspectWork("作品2，画师");
    fireEvent.click(within(panel).getByRole("button", { name: "在 pixiv 收藏" }));
    await confirmSave("在 pixiv 公开收藏");
    await waitFor(() => expect(within(panel).getByRole("button", { name: "取消 pixiv 收藏" })).toBeTruthy());
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

it("未收作品在侧栏收藏、取消、从墙上再收藏都只写 pixiv，同一次双击不来回切换", async () => {
  quadrants();
  const panel = within(await inspectWork("作品1，画师"));
  const click = async (name: string, detail = 1) => {
    const button = await panel.findByRole("button", { name });
    await waitFor(() => expect(button).toHaveProperty("disabled", false));
    fireEvent.click(button, { detail });
  };
  await click("在 pixiv 收藏");
  await confirmSave("在 pixiv 公开收藏");
  await click("取消 pixiv 收藏", 2);
  expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
  await click("取消 pixiv 收藏");
  const again = await screen.findByRole("button", { name: "在 pixiv 收藏“作品1”" });
  await waitFor(() => expect(again).toHaveProperty("disabled", false));
  fireEvent.click(again);
  await confirmSave("在 pixiv 公开收藏");
  await panel.findByRole("button", { name: "取消 pixiv 收藏" });
  expect(db.fake.calls("subscription_set_bookmark").map((c) => c.args.on)).toEqual([true, false, true]);
  expect(db.fake.calls("subscription_collect")).toHaveLength(0);
  expect(screen.queryByRole("dialog", { name: "收进哪里" })).toBeNull();
});

it("写入前或写入时发出的刷新不覆盖收藏，较新的刷新同步到所有入口", async () => {
  setup(null);
  const { result } = renderHook(() => useFeedback());
  const item = work("1");
  const stale = result.current.beginBookmarkRead();
  let during!: typeof stale;
  await act(async () => {
    const writing = result.current.setBookmark(item, true);
    during = result.current.beginBookmarkRead();
    await writing;
  });
  act(() => {
    stale([item]);
    during([item]);
  });
  expect(result.current.bookmarked(item)).toBe(true);
  const first = result.current.beginBookmarkRead();
  const second = result.current.beginBookmarkRead();
  act(() => {
    second([item]);
    first([{ ...item, bookmarked: true }]);
  });
  expect(result.current.bookmarked(item)).toBe(false);
  expect(db.fake.calls("subscription_collect")).toHaveLength(0);
});
it("登录过期不写 pixiv，取消失败恢复原状且不影响切换后的作品", async () => {
  setup(null);
  const { result, rerender } = renderHook((expired: boolean) => useFeedback(null, expired), { initialProps: true });
  const saved = work("3", { bookmarked: true });
  await act(async () => {
    await result.current.unbookmark(saved);
  });
  expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
  rerender(false);
  let fail!: () => void;
  db.fake.on(
    "subscription_set_bookmark",
    () =>
      new Promise<null>((_, reject) => {
        fail = () => reject({ code: "subscriptionSource", reason: { code: "network" } });
      }),
  );
  let write!: Promise<boolean>;
  act(() => {
    write = result.current.unbookmark(saved);
  });
  expect(result.current.bookmarkPending(saved.id)).toBe(true);
  expect(result.current.bookmarked(saved)).toBe(false);
  expect(result.current.bookmarked(work("2"))).toBe(false);
  await act(async () => {
    fail();
    expect(await write).toBe(false);
  });
  expect(result.current.bookmarked(saved)).toBe(true);
  expect(result.current.bookmarkPending(saved.id)).toBe(false);
  expect(db.fake.calls("subscription_collect")).toHaveLength(0);
});
it("联动时收藏失败仍保留已收的图库记录，重试只写 pixiv", async () => {
  setup({ libraryId: "L", folderId: null });
  db.fake.on("subscription_set_bookmark", () =>
    Promise.reject({ code: "subscriptionSource", reason: { code: "network" } }),
  );
  renderHome();
  const panel = within(await inspectWork("作品2，画师"));
  await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
  fireEvent.click(screen.getByRole("button", { name: "在 pixiv 收藏并收图“作品2”" }));
  await confirmSave();
  expect(await panel.findByText("已收")).toBeTruthy();
  db.fake.on("subscription_set_bookmark", null);
  fireEvent.click(panel.getByRole("button", { name: "在 pixiv 收藏" }));
  await confirmSave("在 pixiv 公开收藏");
  await panel.findByRole("button", { name: "取消 pixiv 收藏" });
  expect(db.fake.calls("subscription_collect")).toHaveLength(1);
  expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2);
});

describe("取消收藏", () => {
  it("公开收藏翻页只登记新页，撤销按第一页后来写入的非公开恢复", async () => {
    setup(null);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    db.fake.on("subscription_browse", async ({ feed, next }) => {
      if (feed.kind !== "bookmarks") return { works: [], next: null };
      if (!next) return { works: [work("1", { bookmarked: true, explicit: true })], next: "page2" };
      await pending;
      return { works: [work("2", { bookmarked: true })], next: null };
    });
    render(
      <ToastProvider>
        <PixivHome safe={false} />
      </ToastProvider>,
    );
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "我的收藏" }),
    );
    const remove = async () => {
      const button = await screen.findByRole("button", { name: "取消 pixiv 收藏“作品1”" });
      await waitFor(() => expect(button).toHaveProperty("disabled", false));
      fireEvent.click(button);
    };
    await remove();
    const again = await screen.findByRole("button", { name: "在 pixiv 收藏“作品1”" });
    await waitFor(() => expect(again).toHaveProperty("disabled", false));
    fireEvent.click(again);
    await confirmSave("在 pixiv 非公开收藏");
    await waitFor(() => expect(heartState("作品1")).toHaveProperty("disabled", false));
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    finish();
    await screen.findByRole("option", { name: "作品2，画师" });
    await remove();
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(4));
    expect(db.fake.calls("subscription_set_bookmark")[3].args).toEqual({ illustId: "1", on: true, private: true });
  });

  it("写入前和写入时发出的公开收藏页晚到，撤销仍恢复非公开", async () => {
    setup(null);
    const item = work("4", { bookmarked: true });
    const { result } = renderHook(() => useFeedback(), { wrapper: ToastProvider });
    const before = result.current.beginBookmarkRead();
    await act(async () => {
      const writing = result.current.setBookmark(item, true, { private: true });
      const during = result.current.beginBookmarkRead();
      await writing;
      before([item], false);
      during([item], false);
    });
    await act(async () => {
      await result.current.unbookmark(item);
    });
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(3));
    expect(db.fake.calls("subscription_set_bookmark")[2].args.private).toBe(true);
  });

  it.each([false, true])("分栏乱序返回时按较新读取撤销（非公开 %s）", async (isPrivate) => {
    setup(null);
    const item = work("4", { bookmarked: true });
    const { result } = renderHook(() => useFeedback(), { wrapper: ToastProvider });
    const older = result.current.beginBookmarkRead();
    const newer = result.current.beginBookmarkRead();
    await act(async () => {
      newer([item], isPrivate);
      older([item], !isPrivate);
      await result.current.unbookmark(item);
    });
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    expect(db.fake.calls("subscription_set_bookmark")[1].args.private).toBe(isPrivate);
    expect(screen.queryByText("已在 pixiv 非公开收藏")).toBeNull();
  });

  it.each(["墙上右键", "详情面板", "查看器", "查看器右键"])("%s：原可见性未知时撤销为非公开并说明", async (entry) => {
    quadrants();
    const target = await screen.findByRole("option", { name: "作品4，画师" });
    const name = "取消 pixiv 收藏";
    if (entry === "详情面板") {
      fireEvent.click(within(await inspectWork("作品4，画师")).getByRole("button", { name }));
    } else if (entry === "墙上右键") {
      fireEvent.contextMenu(target);
      fireEvent.click(await screen.findByRole("menuitem", { name }));
    } else {
      fireEvent.keyDown(target, { key: "Enter" });
      const viewer = await findViewer();
      if (entry === "查看器右键") {
        fireEvent.contextMenu(viewer.querySelector(".viewer-stage")!);
        fireEvent.click(await screen.findByRole("menuitem", { name }));
      } else fireEvent.click(within(viewerDock()).getByRole("button", { name }));
    }
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    expect(db.fake.calls("subscription_set_bookmark").map((call) => call.args)).toEqual([
      { illustId: "4", on: false, private: false },
      { illustId: "4", on: true, private: true },
    ]);
    await screen.findByText("已在 pixiv 非公开收藏");
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
  });

  it.each([false, true])("按取消前的可见性撤销（非公开 %s），晚到的分栏与重复点击都不改结果", async (isPrivate) => {
    setup(null);
    const item = work("4", { bookmarked: true });
    const { result } = renderHook(() => ({ feedback: useFeedback(), toast: useToast() }), { wrapper: ToastProvider });
    const shown = vi.spyOn(result.current.toast, "show");
    await act(async () => {
      result.current.feedback.beginBookmarkRead()([item], isPrivate);
      const removing = result.current.feedback.unbookmark(item);
      result.current.feedback.beginBookmarkRead()([item], !isPrivate);
      await removing;
    });
    const undo = shown.mock.calls[0][0].action!.onClick;
    await act(async () => undo());
    await act(async () => undo());
    expect(db.fake.calls("subscription_set_bookmark").map((call) => call.args)).toEqual([
      { illustId: "4", on: false, private: false },
      { illustId: "4", on: true, private: isPrivate },
    ]);
    expect(screen.queryByText("已在 pixiv 非公开收藏")).toBeNull();
  });

  it("从卡片取消后又在详情里手动收藏，旧撤销不能覆盖新选择", async () => {
    quadrants();
    const panel = within(await inspectWork("作品4，画师"));
    fireEvent.click(heartState("作品4，画师")!);
    const undo = await screen.findByRole("button", { name: "撤销" });
    fireEvent.click(panel.getByRole("button", { name: "在 pixiv 收藏" }));
    await confirmSave("在 pixiv 公开收藏");
    await waitFor(() =>
      expect(panel.getByRole("button", { name: "取消 pixiv 收藏" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(undo);
    expect(db.fake.calls("subscription_set_bookmark").map((call) => call.args.on)).toEqual([false, true]);
  });

  it("刷新发现重新收藏后，旧撤销失效；再次取消时不沿用上次的公开设置", async () => {
    setup(null);
    const item = work("4", { bookmarked: true });
    const { result } = renderHook(() => useFeedback(), { wrapper: ToastProvider });
    await act(async () => {
      result.current.beginBookmarkRead()([item], false);
      await result.current.unbookmark(item);
    });
    act(() => result.current.beginBookmarkRead()([item]));
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
    await act(async () => {
      await result.current.unbookmark(item);
    });
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(3));
    expect(db.fake.calls("subscription_set_bookmark")[2].args).toEqual({ illustId: "4", on: true, private: true });
  });

  it("取消 pixiv 收藏不动图库里的图；写失败时改回来并说明", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_browse", (args) =>
      args.feed.kind === "following"
        ? { works: [work("1", { bookmarked: true })], next: null }
        : { works: [], next: null },
    );
    renderHome();
    const band = await inspectWork("作品1，画师");
    await waitFor(() => expect(within(band).getByRole("button", { name: "取消 pixiv 收藏" })).toBeTruthy());
    fireEvent.click(within(band).getByRole("button", { name: "取消 pixiv 收藏" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1));
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toEqual({ illustId: "1", on: false, private: false });
    // 没收藏了，又能在 pixiv 收藏；图库里那张还在（已收、再收一次）。
    expect(within(band).getByRole("button", { name: "在 pixiv 收藏" })).toBeTruthy();
    expect(within(band).getByText("已收")).toBeTruthy();
    expect(within(band).queryByRole("button", { name: "取消 pixiv 收藏" })).toBeNull();

    db.fake.on("subscription_set_bookmark", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    fireEvent.click(within(band).getByRole("button", { name: "在 pixiv 收藏" }));
    await confirmSave("在 pixiv 公开收藏");
    expect(await screen.findByText(/无法加入 pixiv 收藏/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
    expect(document.querySelector(".pw-status")).toBeNull();
    await waitFor(() => expect(within(band).queryByRole("button", { name: "取消 pixiv 收藏" })).toBeNull());
    expect(within(band).getByRole("button", { name: "在 pixiv 收藏" })).toHaveProperty("disabled", false);
  });

  it("取消 pixiv 收藏还在写时，“在 pixiv 收藏”不能点", async () => {
    setup({ libraryId: "L", folderId: null });
    db.fake.on("subscription_browse", (args) =>
      args.feed.kind === "following"
        ? { works: [work("1", { bookmarked: true })], next: null }
        : { works: [], next: null },
    );
    db.fake.on("subscription_set_bookmark", () => new Promise(() => {}));
    renderHome();
    const band = await inspectWork("作品1，画师");
    await waitFor(() => expect(within(band).getByRole("button", { name: "取消 pixiv 收藏" })).toBeTruthy());
    fireEvent.click(within(band).getByRole("button", { name: "取消 pixiv 收藏" }));
    expect(within(band).getByRole("button", { name: "在 pixiv 收藏", busy: true })).toHaveProperty("disabled", true);
  });
});

it("serializes duplicate bookmark clicks across sources and unlocks after failure", async () => {
  setup(null);
  const gate = Promise.withResolvers<null>();
  db.fake.on("subscription_set_bookmark", () => gate.promise);
  const { result } = renderHook(() => [useFeedback(), useFeedback()], {
    wrapper: ({ children }) => (
      <BookmarkMemory value={useBookmarkMemory("1", "1", false, 1)}>{children}</BookmarkMemory>
    ),
  });
  const item = work("1");
  await act(async () => {
    const first = result.current[0].setBookmark(item, true);
    const duplicate = result.current[1].setBookmark(item, true);
    gate.reject(new Error("offline"));
    expect(await Promise.all([first, duplicate])).toEqual([false, false]);
  });
  expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
  expect(result.current[0].bookmarked(item)).toBe(false);
  db.fake.on("subscription_set_bookmark", null);
  await act(async () => {
    expect(await result.current[1].setBookmark(item, true)).toBe(true);
  });
});

it("consumes each bookmark read once, including abandoned reads", async () => {
  setup(null);
  const { result } = renderHook(() => useFeedback());
  const item = work("1");
  await act(async () => {
    await result.current.setBookmark(item, true);
  });
  const read = result.current.beginBookmarkRead();
  act(() => {
    read([]);
    read([item]);
  });
  expect(result.current.bookmarked(item)).toBe(true);
  const abandoned = result.current.beginBookmarkRead();
  abandoned.finish();
  act(() => abandoned([item]));
  expect(result.current.bookmarked(item)).toBe(true);
});

describe("图库详情与订阅页共用一次登录里的收藏读写顺序", () => {
  const shared = () =>
    renderHook(() => ({ detail: useFeedback(), page: useFeedback() }), {
      wrapper: ({ children }) => (
        <ToastProvider>
          <BookmarkMemory value={useBookmarkMemory("1", "1", false, 1)}>{children}</BookmarkMemory>
        </ToastProvider>
      ),
    }).result;
  const undoLast = async (count: number) => {
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(count));
    return db.fake.calls("subscription_set_bookmark")[count - 1].args;
  };

  it("另一个入口取消前、取消时发出的公开列表晚到，再次撤销仍是非公开", async () => {
    setup(null);
    const item = work("42", { bookmarked: true });
    const result = shared();
    const before = result.current.page.beginBookmarkRead();
    let during!: typeof before;
    await act(async () => {
      const removing = result.current.detail.unbookmark(item);
      during = result.current.page.beginBookmarkRead();
      await removing;
    });
    expect((await undoLast(2)).private).toBe(true);
    await waitFor(() => expect(result.current.detail.bookmarkPending(item.id)).toBe(false));
    act(() => {
      before([item], false);
      during([item], false);
    });
    await act(async () => {
      await result.current.page.unbookmark(item);
    });
    expect(await undoLast(4)).toMatchObject({ illustId: "42", on: true, private: true });
  });

  it("另一个入口正在取消时返回的公开列表，不清掉撤销，也不改可见性", async () => {
    setup(null);
    const item = work("42", { bookmarked: true });
    const result = shared();
    await act(async () => {
      const read = result.current.page.beginBookmarkRead();
      const removing = result.current.detail.unbookmark(item);
      read([item], false);
      await removing;
    });
    expect(await undoLast(2)).toMatchObject({ illustId: "42", on: true, private: true });
  });

  it("写成之后才发出的公开列表照样算数，撤销恢复成公开", async () => {
    setup(null);
    const item = work("42", { bookmarked: true });
    const result = shared();
    await act(async () => {
      await result.current.detail.setBookmark(item, true, { private: true });
    });
    act(() => result.current.page.beginBookmarkRead()([item], false));
    await act(async () => {
      await result.current.detail.unbookmark(item);
    });
    expect(await undoLast(3)).toMatchObject({ illustId: "42", on: true, private: false });
  });
});
