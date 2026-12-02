import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { tipText } from "../test/tip";
import type { NewSubscription } from "../bindings/NewSubscription";
import { fake, list, place, renderHome, setList, stored } from "./PixivSubscribe.fixtures";
import { inspectWork } from "../test/pixiv";
import { invalidateCollected } from "./collectedLedger";

// 搬移、撤销搬移之后已收账本要重读（#956）：照常重读，另外记下调用。
vi.mock("./collectedLedger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./collectedLedger")>();
  return { ...actual, invalidateCollected: vi.fn(actual.invalidateCollected) };
});

const kobayashi = () => ({
  ...list[0],
  id: "s-77",
  name: "小林",
  target: { kind: "pixivArtist" as const, userId: "77" },
});

const selectionArtists = () =>
  ["A", "B", "C", "D"].map((name) =>
    stored(
      {
        target: { kind: "pixivArtist", userId: name },
        name,
        libraryId: "L",
        includeExplicit: true,
        includeManga: false,
        backlog: { kind: "newOnly" },
      },
      `s-${name}`,
    ),
  );

async function artistCards() {
  fireEvent.click(place("画师"));
  return screen.findByRole("list", { name: "画师" });
}

async function openMore(name: string) {
  fireEvent.click(
    within(await screen.findByRole("list", { name: "画师" })).getByRole("button", { name: `更多操作：${name}` }),
  );
  return screen.findByRole("menu", { name: `更多操作：${name}` });
}

describe("画师页", () => {
  it("卡片上是收过的图、名字、多久没有新图、收进哪个库", async () => {
    const day = 24 * 60 * 60 * 1000;
    fake.on("subscription_previews", () => [
      {
        subscriptionId: "s-2",
        received: 12,
        lastReceivedAt: Date.now() - 3 * day,
        images: [{ libraryId: "L", imageId: "i1", explicit: false }],
      },
    ]);
    renderHome();
    const cards = await artistCards();
    const card = within(cards).getByText("山田").closest("li") as HTMLElement;
    await within(card).findByText("3 天前有新图");
    expect(card.querySelector(".pw-artist-library")?.textContent).toBe("新作收进参考库");
    await waitFor(() => expect(card.querySelectorAll("img")).toHaveLength(1));
    // 点缩略图看这位画师的作品。
    fireEvent.click(within(card).getByRole("button", { name: "看 山田 的作品" }));
    expect(await screen.findByRole("button", { name: "全部画师" })).toBeTruthy();
    // 作品页上也看得到订阅着、收进哪个库。
    expect(screen.getByRole("button", { name: "改收进的库，现在收进「参考库」" })).toBeTruthy();
  });

  it("后台检查结束后重读名单：上次检查没完成的画师卡片上写出来，原因在悬停提示里", async () => {
    renderHome();
    const cards = await artistCards();
    const card = () => within(cards).getByText("山田").closest("li") as HTMLElement;
    expect(within(card()).queryByText("上次检查未完成")).toBeNull();
    setList(list.map((s) => ({ ...s, lastError: { code: "rateLimited" }, lastFailedAt: Date.now() })));
    const status = { enabled: true, login: { state: "loggedIn", account: { userId: "1", name: "me" } }, newCount: 0 };
    await act(() => emit("subscription-status", { ...status, checking: true }));
    await act(() => emit("subscription-status", { ...status, checking: false }));
    const warn = await within(card()).findByText("上次检查未完成");
    expect(await tipText(warn)).toBe("上次检查未完成：pixiv 限制了请求次数");
  });

  it("⋯ 里“在 pixiv 上取消关注”取消关注并退订；撤销重新关注，照原来的库与收取范围", async () => {
    setList([{ ...list[0], includeManga: true, includeExplicit: false }]);
    renderHome();
    await artistCards();
    fireEvent.click(within(await openMore("山田")).getByRole("menuitem", { name: "在 pixiv 上取消关注，不再自动收" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "2", on: false });
    expect(await screen.findByText("还没有订阅画师")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_add")).toHaveLength(1));
    expect(fake.calls("subscription_set_follow")[1].args).toEqual({ userId: "2", on: true });
    const [back] = fake.calls("subscription_add")[0].args.subscriptions as NewSubscription[];
    expect(back).toMatchObject({ libraryId: "L", includeManga: true, includeExplicit: false });
    expect(within(await screen.findByRole("list", { name: "画师" })).getByText("山田")).toBeTruthy();
    // 订回来了，不再算“已取消订阅的”。
    expect(screen.queryByText("山田 已取消订阅")).toBeNull();
  });

  it("⋯ 里取消订阅只退订，不动 pixiv 上的关注；退订的能在“已取消订阅的”里找回", async () => {
    setList([...list, kobayashi()]);
    renderHome();
    await artistCards();
    fireEvent.click(within(await openMore("山田")).getByRole("menuitem", { name: "取消订阅（pixiv 上仍关注）" }));
    await screen.findByText("不再自动收 山田，pixiv 上仍关注");
    expect(fake.calls("subscription_remove")[0].args).toEqual({ id: "s-2" });
    expect(fake.calls("subscription_set_follow")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "已取消订阅 1 位" }));
    const gone = await screen.findByRole("list", { name: "画师" });
    expect(within(gone).queryByText("小林")).toBeNull();
    fireEvent.click(within(gone).getByRole("button", { name: "重新订阅" }));
    await waitFor(() => expect(fake.calls("subscription_add")).toHaveLength(1));
    const [back] = fake.calls("subscription_add")[0].args.subscriptions as NewSubscription[];
    expect(back).toMatchObject({
      target: { kind: "pixivArtist", userId: "2" },
      libraryId: "L",
      backlog: { kind: "newOnly" },
    });
    await screen.findByText("已重新订阅 山田，只收之后的新作");
    // 最后一位也订回来了：回到全部画师。
    expect(within(await screen.findByRole("list", { name: "画师" })).getByText("山田")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "已取消订阅 1 位" })).toBeNull();
  });

  it("搜索时，名字对得上的已取消订阅的画师列在下面，能重新订阅", async () => {
    setList([...list, kobayashi()]);
    renderHome();
    await artistCards();
    fireEvent.click(within(await openMore("山田")).getByRole("menuitem", { name: "取消订阅（pixiv 上仍关注）" }));
    await screen.findByText("不再自动收 山田，pixiv 上仍关注");
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索" }), { target: { value: "山" } });
    const matches = await screen.findByRole("list", { name: "已取消订阅的画师" });
    expect(within(matches).getByText("山田 已取消订阅")).toBeTruthy();
    fireEvent.click(within(matches).getByRole("button", { name: "重新订阅" }));
    await waitFor(() => expect(fake.calls("subscription_add")).toHaveLength(1));
  });

  it("选择、全选后一起改收进的库；提示说已收的图留在原处，撤销改回原来的库", async () => {
    setList([...list, { ...kobayashi(), libraryId: "P" }]);
    renderHome();
    await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.click(screen.getByRole("button", { name: "全选这 2 位" }));
    const bar = screen.getByRole("toolbar", { name: "已选 2 位" });
    fireEvent.click(within(bar).getByRole("button", { name: "改收进的库" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "pixiv" }));
    // 已经收进 pixiv 的小林不用改。
    await waitFor(() => expect(fake.calls("subscription_set_library")).toHaveLength(1));
    expect(fake.calls("subscription_set_library")[0].args).toEqual({ ids: ["s-2"], libraryId: "P" });
    await screen.findByText("山田 以后收进「pixiv」，已收的图留在「参考库」");
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_set_library")).toHaveLength(2));
    expect(fake.calls("subscription_set_library")[1].args).toEqual({ ids: ["s-2"], libraryId: "L" });
  });

  it("批量选择的单击、Ctrl 与 Shift 规则和图片墙一致", async () => {
    setList(selectionArtists());
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    const cover = (name: string) => within(cards).getByRole("button", { name: `选择 ${name}` });
    const box = (name: string) => within(cards).getByRole("checkbox", { name: `选择 ${name}` });

    fireEvent.click(cover("B"));
    expect(box("B")).toHaveProperty("checked", true);
    fireEvent.click(cover("D"));
    expect(box("B")).toHaveProperty("checked", false);
    expect(box("D")).toHaveProperty("checked", true);

    fireEvent.click(cover("B"), { ctrlKey: true });
    expect(box("B")).toHaveProperty("checked", true);
    expect(box("D")).toHaveProperty("checked", true);

    fireEvent.click(cover("A"), { shiftKey: true });
    expect(box("A")).toHaveProperty("checked", true);
    expect(box("B")).toHaveProperty("checked", true);
    expect(box("C")).toHaveProperty("checked", false);
    expect(box("D")).toHaveProperty("checked", false);

    fireEvent.click(cover("C"), { shiftKey: true });
    expect(box("A")).toHaveProperty("checked", false);
    expect(box("B")).toHaveProperty("checked", true);
    expect(box("C")).toHaveProperty("checked", true);
    expect(box("D")).toHaveProperty("checked", false);
  });

  it("批量模式 Ctrl+A 全选当前筛出的画师", async () => {
    setList(selectionArtists());
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(within(cards).getByRole("checkbox", { name: "选择 A" }), { key: "a", ctrlKey: true });

    for (const name of ["A", "B", "C", "D"]) {
      expect(within(cards).getByRole("checkbox", { name: `选择 ${name}` })).toHaveProperty("checked", true);
    }
    expect(screen.getByRole("toolbar", { name: "已选 4 位" })).toBeTruthy();
  });

  it("改收进的库时已收的图默认一起移过去；提示上“留在「旧库」”把图移回去", async () => {
    const works = [
      {
        subscriptionId: "s-2",
        source: "pixiv",
        workId: "9",
        fromLibraryId: "L",
        toLibraryId: "P",
        pages: [{ page: 0, fromImageId: "a", toImageId: "b", created: true }],
      },
    ];
    fake.on("subscription_move_old", () => ({ moved: 3, kept: 1, works }));
    vi.mocked(invalidateCollected).mockClear();
    renderHome();
    await artistCards();
    const menu = await openMore("山田");
    fireEvent.click(within(menu).getByRole("menuitem", { name: /改收进的库/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "pixiv" }));
    await waitFor(() => expect(fake.calls("subscription_move_old")).toHaveLength(1));
    expect(fake.calls("subscription_move_old")[0].args).toEqual({ ids: ["s-2"] });
    await screen.findByText("山田 以后收进「pixiv」，已收的 3 张也移过去了");
    expect(invalidateCollected).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole("button", { name: "留在「参考库」" }));
    await waitFor(() => expect(fake.calls("subscription_undo_move")).toHaveLength(1));
    await waitFor(() => expect(invalidateCollected).toHaveBeenCalledTimes(2));
    expect(fake.calls("subscription_undo_move")[0].args).toEqual({ works });
    // 只把图移回去，以后还是收进 pixiv。
    expect(fake.calls("subscription_set_library")).toHaveLength(1);
  });

  it("还有图留在旧库时卡片上写着在哪、有几张；“移过来”移完能撤销", async () => {
    setList([{ ...list[0], libraryId: "P" }]);
    fake.on("subscription_old_images", () => [{ subscriptionId: "s-2", libraryId: "L", movable: 2, kept: 0 }]);
    fake.on("subscription_move_old", () => ({ moved: 2, kept: 0, works: [] }));
    renderHome();
    const cards = await artistCards();
    const card = within(cards).getByText("山田").closest("li") as HTMLElement;
    await waitFor(() => expect(card.querySelector(".pw-artist-old")?.textContent).toBe("已收的 2 张还在参考库移过来"));
    fake.on("subscription_old_images", () => []);
    fireEvent.click(within(card).getByRole("button", { name: "把 山田 已收的 2 张移到「pixiv」" }));
    await screen.findByText("已把 2 张移到「pixiv」");
    await waitFor(() => expect(card.querySelector(".pw-artist-old")).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_undo_move")).toHaveLength(1));
  });

  it("订阅改收进的资料库后重读旧库图", async () => {
    renderHome();
    const cards = await artistCards();
    const card = () => within(cards).getByText("山田").closest("li") as HTMLElement;
    await waitFor(() => expect(fake.calls("subscription_old_images").length).toBeGreaterThan(0));
    const before = fake.calls("subscription_old_images").length;

    setList(list.map((s) => ({ ...s, libraryId: "P" })));
    const status = { enabled: true, login: { state: "loggedIn", account: { userId: "1", name: "me" } }, newCount: 0 };
    await act(() => emit("subscription-status", { ...status, checking: false }));
    await waitFor(() => expect(card().querySelector(".pw-artist-library")?.textContent).toBe("新作收进pixiv"));
    await waitFor(() => expect(fake.calls("subscription_old_images").length).toBeGreaterThan(before));
    expect(fake.calls("subscription_old_images").at(-1)?.args).toEqual({ ids: ["s-2"] });
  });

  it("移图后重读收图概况", async () => {
    setList([{ ...list[0], libraryId: "P" }]);
    fake.on("subscription_old_images", () => [{ subscriptionId: "s-2", libraryId: "L", movable: 2, kept: 0 }]);
    fake.on("subscription_move_old", () => ({ moved: 2, kept: 0, works: [] }));
    renderHome();
    const cards = await artistCards();
    const card = within(cards).getByText("山田").closest("li") as HTMLElement;
    await within(card).findByRole("button", { name: "把 山田 已收的 2 张移到「pixiv」" });
    await waitFor(() => expect(fake.calls("subscription_previews").length).toBeGreaterThan(0));
    const before = fake.calls("subscription_previews").length;

    fireEvent.click(within(card).getByRole("button", { name: "把 山田 已收的 2 张移到「pixiv」" }));
    await waitFor(() => expect(fake.calls("subscription_move_old")).toHaveLength(1));
    await waitFor(() => expect(fake.calls("subscription_previews").length).toBeGreaterThan(before));
  });

  it("一起改到新建的图库", async () => {
    setList([...list, kobayashi()]);
    renderHome();
    await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 山田" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 小林" }));
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "已选 2 位" })).getByRole("button", { name: "改收进的库" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建图库…" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("选几位一起取消订阅：一条提示，撤销一起订回来", async () => {
    setList([...list, kobayashi()]);
    renderHome();
    await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.click(screen.getByRole("button", { name: "全选这 2 位" }));
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "已选 2 位" })).getByRole("button", { name: "取消订阅" }),
    );
    await screen.findByText("已取消订阅 2 位画师，pixiv 上仍关注");
    expect(fake.calls("subscription_remove")).toHaveLength(2);
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_add")).toHaveLength(1));
    expect(fake.calls("subscription_add")[0].args.subscriptions).toHaveLength(2);
  });

  it("墙上正在关注一位画师时，他的卡片上不能退订", async () => {
    setList([...list, kobayashi()]);
    fake.on("subscription_set_follow", () => new Promise(() => {}));
    renderHome();
    const band = await inspectWork("作品1，小林");
    const follow = within(band).getByRole("button", { name: "关注" });
    await waitFor(() => expect(follow).toHaveProperty("disabled", false));
    fireEvent.click(follow);
    await artistCards();
    const menu = await openMore("小林");
    expect(
      within(menu).getByRole("menuitem", { name: "取消订阅（pixiv 上仍关注）" }).hasAttribute("data-disabled"),
    ).toBe(true);
  });

  it("墙上正在关注一位画师时，选中他就不能批量改库或退订", async () => {
    setList([...list, kobayashi()]);
    fake.on("subscription_set_follow", () => new Promise(() => {}));
    renderHome();
    const band = await inspectWork("作品1，小林");
    const follow = within(band).getByRole("button", { name: "关注" });
    await waitFor(() => expect(follow).toHaveProperty("disabled", false));
    fireEvent.click(follow);
    await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 小林" }));
    const bar = screen.getByRole("toolbar", { name: "已选 1 位" });
    expect(within(bar).getByRole("button", { name: "取消订阅" })).toHaveProperty("disabled", true);
    expect(within(bar).getByRole("button", { name: "改收进的库" })).toHaveProperty("disabled", true);
  });

  it("画师页正在退订一位画师时，墙上不能关注他", async () => {
    setList([...list, kobayashi()]);
    fake.on("subscription_remove", () => new Promise(() => {}));
    renderHome();
    await artistCards();
    fireEvent.click(within(await openMore("小林")).getByRole("menuitem", { name: "取消订阅（pixiv 上仍关注）" }));
    fireEvent.click(place("新作"));
    const band = await inspectWork("作品1，小林");
    expect(within(band).getByRole("button", { name: "关注" })).toHaveProperty("disabled", true);
  });

  it("画师页能订阅画师、从关注导入", async () => {
    renderHome();
    await artistCards();
    const add = await screen.findByRole("button", { name: "订阅画师" });
    await waitFor(() => expect(add).toHaveProperty("disabled", false));
    fireEvent.click(add);
    expect(await screen.findByRole("dialog", { name: "订阅画师" })).toBeTruthy();
  });
});
