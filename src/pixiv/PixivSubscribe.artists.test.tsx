import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { fake, place, renderHome, setExtraDirectoryArtists } from "./PixivSubscribe.fixtures";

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

  it("多选能混在一起：批量订阅只写未订阅的，已订阅的留着改库或退订", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔"), followedRow("99", "青柳")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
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

  it("目录窗口化渲染：上百位画师不同时挂进文档", async () => {
    setExtraDirectoryArtists(Array.from({ length: 160 }, (_, index) => followedRow(`u${index}`, `画师${index}`)));
    renderHome();
    const cards = await artistCards();
    await waitFor(() => expect(cards.querySelectorAll("[data-user-id]").length).toBeGreaterThan(0));
    expect(cards.querySelectorAll("[data-user-id]").length).toBeLessThan(160);
  });
});
