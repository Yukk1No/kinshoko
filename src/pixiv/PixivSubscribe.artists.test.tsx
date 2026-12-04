import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import {
  fake,
  list,
  place,
  renderHome,
  setDirectoryFollow,
  setExtraDirectoryArtists,
  setList,
  stored,
} from "./PixivSubscribe.fixtures";
import { chooseOption } from "../test/select";

// 统一画师目录（M3）：卡片与列表都读 `artist_directory_read`，订阅写入都走 `artist_subscriptions_set`。

const followedRow = (userId: string, name: string) => ({
  userId,
  name,
  avatar: null,
  follow: "public",
  followSeenAt: Date.now(),
  subscription: null,
  received: 0,
  lastReceivedAt: null,
  previewWorks: [],
});

async function artistCards() {
  fireEvent.click(place("画师"));
  return screen.findByRole("listbox", { name: "画师" });
}

const cardOf = (cards: HTMLElement, name: string) =>
  within(cards).getByText(name).closest("[data-user-id]") as HTMLElement;

describe("统一画师目录", () => {
  it("已订阅画师是带图库与 ⋯ 的卡片，未关注用中性胶囊标出", async () => {
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    expect(within(card).getByText("未关注")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "改收进的库，现在收进「参考库」" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "更多操作：山田" })).toBeTruthy();
    expect(card.closest(".is-subscribed")).toBeTruthy();
  });

  it("方向键在已渲染的卡片间直接移动焦点", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    const cards = await artistCards();
    const items = [...cards.querySelectorAll<HTMLElement>("[data-user-id]")];
    items[0].focus();
    fireEvent.keyDown(items[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(items[1]);
  });

  it("目录晚到时，虚拟窗口仍按挂上的名录元素测量", async () => {
    let release = () => {};
    fake.on(
      "artist_directory_read",
      (args) =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              context: { ownerUserId: "1", safeMode: !!args.safeMode },
              revision: 1,
              rows: [followedRow("88", "白塔")],
              sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
            });
        }),
    );
    renderHome();
    fireEvent.click(place("画师"));
    await waitFor(() => expect(fake.calls("artist_directory_read")).toHaveLength(1));
    await act(async () => release());
    const cards = await screen.findByRole("listbox", { name: "画师" });
    await waitFor(() => expect(Number(cards.style.getPropertyValue("--pw-dir-columns"))).toBeGreaterThan(1));
  });

  it("未订阅的pixiv关注也列在目录里；单卡订阅走统一批量写入口", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "白塔");
    expect(card.closest(".is-quiet")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "订阅" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; expected: unknown; subscription: { name: string; libraryId: string } | null }[];
    };
    expect(desired).toHaveLength(1);
    expect(desired[0].userId).toBe("88");
    expect(desired[0].expected).toBeNull();
    expect(desired[0].subscription).toMatchObject({ name: "白塔", libraryId: "L" });
    expect(fake.calls("subscription_add")).toHaveLength(0);
  });

  it("上次检查没完成时，卡片先说这件事", async () => {
    setList([{ ...list[0], lastError: { code: "network" } }]);
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    expect(within(card).getByText("上次检查未完成")).toBeTruthy();
    expect(within(card).queryByText("订阅后还没有新图")).toBeNull();
  });

  it("订阅几个月都没有新图时，说出订阅了多久", async () => {
    setList([{ ...list[0], createdAt: Date.now() - 150 * 86_400_000 }]);
    renderHome();
    const cards = await artistCards();
    expect(within(cardOf(cards, "山田")).getByText("订阅 5 个月，还没有新图")).toBeTruthy();
  });

  it("⋯ 里在 pixiv 上取消关注不动订阅，轻提示里能撤销", async () => {
    setDirectoryFollow("2", "public");
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(card).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "在 pixiv 上取消关注" }));
    await waitFor(() => expect(fake.calls("subscription_set_follow")).toHaveLength(1));
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "2", on: false });
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(0);
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("subscription_set_follow")).toHaveLength(2));
    expect(fake.calls("subscription_set_follow")[1].args).toEqual({ userId: "2", on: true });
  });

  it("⋯ 里取消订阅也走统一写入口，不动 pixiv 上的关注", async () => {
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(card).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; expected: { id: string } | null; subscription: unknown }[];
    };
    expect(desired[0]).toMatchObject({ userId: "2", subscription: null });
    expect(desired[0].expected).toMatchObject({ id: "s-2" });
    expect(fake.calls("subscription_remove")).toHaveLength(0);
    expect(fake.calls("subscription_set_follow")).toHaveLength(0);
  });

  it("目录读不到且统一写入发现登录失效时，单画师页退订仍删掉本地订阅", async () => {
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    fake.on("artist_directory_read", () => {
      throw expired;
    });
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    fake.on("subscription_find_artist", () => ({ userId: "2", name: "山田" }));
    renderHome();
    fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: /^搜索/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    const box = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.change(box, { target: { value: "2" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByRole("heading", { name: "山田" });
    fireEvent.click(screen.getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(1);
    expect(fake.calls("subscription_remove")[0].args).toEqual({ id: "s-2" });
  });

  it("登录失效且没有目录快照时，本地订阅仍在目录里并能退订", async () => {
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    fake.on("artist_directory_read", () => {
      throw expired;
    });
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(card).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    expect(fake.calls("subscription_remove")[0].args).toEqual({ id: "s-2" });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull());
  });

  it("登录失效时并行的两笔本地退订都留在目录快照里", async () => {
    setList([
      stored(
        {
          target: { kind: "pixivArtist", userId: "2" },
          name: "山田",
          libraryId: "L",
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        "s-2",
      ),
      stored(
        {
          target: { kind: "pixivArtist", userId: "3" },
          name: "白石",
          libraryId: "L",
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        "s-3",
      ),
    ]);
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    const releases: (() => void)[] = [];
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    fake.on(
      "subscription_remove",
      (args) =>
        new Promise((resolve) => {
          releases.push(() => {
            setList(list.filter((subscription) => subscription.id !== args.id));
            resolve(null);
          });
        }),
    );
    renderHome();
    const cards = await artistCards();
    for (const name of ["山田", "白石"]) {
      fireEvent.click(within(cardOf(cards, name)).getByRole("button", { name: `更多操作：${name}` }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    }
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(2));
    await act(async () => releases[0]());
    await waitFor(() => expect(within(cardOf(cards, "山田")).queryByRole("button", { name: "订阅" })).toBeTruthy());
    await act(async () => releases[1]());
    await waitFor(() => {
      expect(within(cardOf(cards, "山田")).queryByRole("button", { name: "订阅" })).toBeTruthy();
      expect(within(cardOf(cards, "白石")).queryByRole("button", { name: "订阅" })).toBeTruthy();
    });
  });

  it("登录失效的批量退订中途失败时，已经退掉的画师也离开订阅态", async () => {
    const make = (userId: string, name: string, id: string) =>
      stored(
        {
          target: { kind: "pixivArtist", userId },
          name,
          libraryId: "L",
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        id,
      );
    setList([make("2", "A 画师", "s-2"), make("3", "B 画师", "s-3")]);
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    fake.on("subscription_remove", (args) => {
      if (args.id === "s-3") throw new Error("already gone");
      setList(list.filter((subscription) => subscription.id !== args.id));
      return null;
    });
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 2 位" });
    fireEvent.click(within(dock).getByRole("button", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(2));
    await waitFor(() => expect(within(cardOf(cards, "A 画师")).queryByRole("button", { name: "订阅" })).toBeTruthy());
    expect(within(cardOf(cards, "B 画师")).queryByRole("button", { name: "订阅" })).toBeNull();
  });

  it("目录快照在手里时改库，卡片也按本机订阅名单换成新图库", async () => {
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(card).getByRole("button", { name: "改收进的库，现在收进「参考库」" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "pixiv" }));
    await waitFor(() =>
      expect(within(card).queryByRole("button", { name: "改收进的库，现在收进「pixiv」" })).toBeTruthy(),
    );
  });

  it("改库后旧图还没移完时，⋯ 里保留“移过来”", async () => {
    fake.on("subscription_old_images", () => [{ subscriptionId: "s-2", libraryId: "P", movable: 2, kept: 0 }]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(within(cardOf(cards, "山田")).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "把 山田 已收的 2 张移到「参考库」" }));
    await waitFor(() => expect(fake.calls("subscription_move_old")).toHaveLength(1));
    expect(fake.calls("subscription_move_old")[0].args).toEqual({ ids: ["s-2"] });
  });

  it("还没收到图的新订阅不算已经安静了一个月", async () => {
    setList([
      {
        ...stored(
          {
            target: { kind: "pixivArtist", userId: "2" },
            name: "山田",
            libraryId: "L",
            includeExplicit: true,
            includeManga: false,
            backlog: { kind: "newOnly" },
          },
          "s-2",
        ),
        createdAt: Date.now() - 15 * 86_400_000,
      },
    ]);
    renderHome();
    await artistCards();
    await chooseOption(screen.getByRole("combobox", { name: "按新图筛选" }), "1 个月以上没有新图");
    expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull();
    expect(screen.getByText("没有符合筛选的画师")).toBeTruthy();
  });

  it("看未订阅匹配时，同时清掉只描述订阅的图库与新图筛选", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    await artistCards();
    await chooseOption(screen.getByRole("combobox", { name: "按图库筛选" }), "参考库");
    await chooseOption(screen.getByRole("combobox", { name: "按新图筛选" }), "1 个月以上没有新图");
    fireEvent.change(screen.getByRole("searchbox", { name: "按名字筛选画师" }), { target: { value: "白" } });
    fireEvent.click(await screen.findByRole("button", { name: "看未订阅的 1 位" }));
    const again = await screen.findByRole("listbox", { name: "画师" });
    expect(cardOf(again, "白塔")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "按图库筛选" }).dataset.value).toBe("");
    expect(screen.getByRole("combobox", { name: "按新图筛选" }).dataset.value).toBe("0");
  });

  it("多选能混在一起：批量订阅只写未订阅的，已订阅的留着改库或退订", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔"), followedRow("99", "青柳")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cards, { key: "A", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("toolbar", { name: /已选/ })).toBeNull();
    fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
    const dock = await screen.findByRole("toolbar", { name: "已选 3 位" });
    fireEvent.click(within(dock).getByRole("button", { name: "订阅到图库" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "pixiv" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; subscription: unknown }[];
    };
    expect(desired.map((row) => row.userId).sort()).toEqual(["88", "99"]);
  });

  it("本地订阅名单还没读到时，目录卡上的订阅先不点亮", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    let release = () => {};
    fake.on(
      "subscriptions",
      () =>
        new Promise<unknown>((resolve) => {
          release = () => resolve(list);
        }),
    );
    renderHome();
    const cards = await artistCards();
    const button = within(cardOf(cards, "白塔")).getByRole("button", { name: "订阅" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(0);
    await waitFor(() => expect(fake.calls("subscriptions")).toHaveLength(1));
    await act(async () => release());
    await waitFor(() =>
      expect((within(cardOf(cards, "白塔")).getByRole("button", { name: "订阅" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
  });

  it("选择态按 Ctrl+Space 会累加选择，不会清掉之前选中的画师", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔"), followedRow("99", "青柳")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.keyDown(cardOf(cards, "白塔"), { key: " ", ctrlKey: true });
    expect(await screen.findByRole("toolbar", { name: "已选 1 位" })).toBeTruthy();
    fireEvent.keyDown(cardOf(cards, "青柳"), { key: " ", ctrlKey: true });
    expect(await screen.findByRole("toolbar", { name: "已选 2 位" })).toBeTruthy();
  });

  it("筛选为空再恢复时，重新挂上的目录回到顶部窗口", async () => {
    setExtraDirectoryArtists(Array.from({ length: 160 }, (_, index) => followedRow(`u${index}`, `画师${index}`)));
    renderHome();
    const cards = await artistCards();
    await waitFor(() => expect(cards.querySelectorAll("[data-user-id]").length).toBeGreaterThan(0));
    cards.scrollTop = 5000;
    fireEvent.scroll(cards);
    await waitFor(() => {
      const first = cards.querySelector<HTMLElement>(".pw-dir-row");
      expect(first?.style.transform).not.toBe("translateY(0px)");
    });
    const search = screen.getByRole("searchbox", { name: "按名字筛选画师" });
    fireEvent.change(search, { target: { value: "没有这位画师" } });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull());
    fireEvent.change(search, { target: { value: "" } });
    const again = await screen.findByRole("listbox", { name: "画师" });
    await waitFor(() => {
      const first = again.querySelector<HTMLElement>(".pw-dir-row");
      expect(first?.style.transform).toBe("translateY(0px)");
    });
  });

  it("目录窗口化渲染：上百位画师不同时挂进文档", async () => {
    setExtraDirectoryArtists(Array.from({ length: 160 }, (_, index) => followedRow(`u${index}`, `画师${index}`)));
    renderHome();
    const cards = await artistCards();
    await waitFor(() => expect(cards.querySelectorAll("[data-user-id]").length).toBeGreaterThan(0));
    expect(cards.querySelectorAll("[data-user-id]").length).toBeLessThan(160);
  });
});
