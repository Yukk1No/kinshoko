import { describe, expect, it } from "vitest";
import type { ArtistDirectorySnapshot } from "../bindings/ArtistDirectorySnapshot";
import type { Subscription } from "../bindings/Subscription";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { pushStateChanged } from "../test/stateChanged";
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

// 统一画师目录的并发与边界回归：添加就绪、撤销捕获、登录失效、旧画师 ID 与虚拟滚动焦点。

const followedRow = (userId: string, name: string) => ({
  userId,
  name,
  avatar: null,
  follow: "public" as const,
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

describe("统一画师目录的写入与焦点回归", () => {
  it("添加框等目录与本机名单就绪，统一添加始终按新订阅写", async () => {
    let releaseSubscriptions = () => {};
    let releaseDirectory = () => {};
    fake.on(
      "subscriptions",
      () =>
        new Promise<Subscription[]>((resolve) => {
          releaseSubscriptions = () => resolve(list);
        }),
    );
    fake.on(
      "artist_directory_read",
      (args) =>
        new Promise<ArtistDirectorySnapshot>((resolve) => {
          releaseDirectory = () =>
            resolve({
              context: { ownerUserId: "1", safeMode: !!args.safeMode },
              revision: 1,
              rows: [],
              sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
            });
        }),
    );
    fake.on("subscription_find_artist", () => ({ userId: "88", name: "白塔" }));
    renderHome();
    fireEvent.click(place("画师"));
    fireEvent.click(screen.getByRole("button", { name: "订阅画师" }));
    expect(screen.queryByRole("dialog", { name: "订阅画师" })).toBeNull();
    await waitFor(() => expect(fake.calls("subscriptions")).toHaveLength(1));
    await waitFor(() => expect(fake.calls("artist_directory_read")).toHaveLength(1));
    await act(async () => releaseSubscriptions());
    expect(screen.queryByRole("dialog", { name: "订阅画师" })).toBeNull();
    await act(async () => releaseDirectory());

    const dialog = await screen.findByRole("dialog", { name: "订阅画师" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "画师主页链接或 ID" }), { target: { value: "88" } });
    expect(await within(dialog).findByText("白塔")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "订阅" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; expected: unknown; subscription: { libraryId: string } | null }[];
    };
    expect(desired).toHaveLength(1);
    expect(desired[0].userId).toBe("88");
    expect(desired[0].expected).toBeNull();
    expect(desired[0].subscription).toMatchObject({ libraryId: "L" });
    expect(fake.calls("subscription_add")).toHaveLength(0);
  });

  it("批量订阅后的撤销用写入返回的那条订阅，不认退订重订后的新记录", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    renderHome();
    const cards = await artistCards();
    fireEvent.click(within(cardOf(cards, "白塔")).getByRole("button", { name: "订阅 白塔" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    // 另一个窗口退订又用另一条记录订回来；本机名单重读后，目录行看到的是新记录。
    setList(
      list.map((subscription) => (subscription.id === "new-88" ? { ...subscription, id: "other-88" } : subscription)),
    );
    const readsBefore = fake.calls("subscriptions").length;
    await act(async () => {
      await pushStateChanged(["subscription"]);
      await emit("subscription-status", {
        enabled: true,
        login: { state: "loggedIn", account: { userId: "1", name: "me", explicit: true } },
        checking: false,
        newCount: 0,
      });
    });
    await waitFor(() => expect(fake.calls("subscriptions").length).toBeGreaterThan(readsBefore));
    fake.on("artist_subscriptions_set", () => {
      throw { code: "subscriptionUnknown" };
    });
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(2));
    const { desired } = fake.calls("artist_subscriptions_set")[1].args as {
      desired: { userId: string; expected: { id: string } | null; subscription: unknown }[];
    };
    expect(desired).toHaveLength(1);
    expect(desired[0].userId).toBe("88");
    expect(desired[0].expected).toMatchObject({ id: "new-88" });
  });

  it("登录失效退订后，仍关注的画师留成未订阅行", async () => {
    setDirectoryFollow("2", "public");
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    renderHome();
    const cards = await artistCards();
    const card = cardOf(cards, "山田");
    fireEvent.click(within(card).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    await waitFor(() => expect(within(cardOf(cards, "山田")).getByRole("button", { name: "订阅 山田" })).toBeTruthy());
  });

  it("旧名单里的 010 与画师页的 10 是同一位订阅", async () => {
    setList([
      stored(
        {
          target: { kind: "pixivArtist", userId: "010" },
          name: "山田",
          libraryId: "L",
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        "s-010",
      ),
    ]);
    fake.on("subscription_find_artist", () => ({ userId: "10", name: "山田" }));
    renderHome();
    fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: /^搜索/ }));
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    const box = screen.getByRole("searchbox", { name: "搜索" });
    fireEvent.change(box, { target: { value: "10" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByRole("heading", { name: "山田" });

    expect(screen.queryByRole("button", { name: "订阅" })).toBeNull();
    expect(screen.getByRole("button", { name: /改收进的库/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("artist_subscriptions_set")).toHaveLength(1));
    const { desired } = fake.calls("artist_subscriptions_set")[0].args as {
      desired: { userId: string; expected: { id: string } | null }[];
    };
    expect(desired[0].userId).toBe("10");
    expect(desired[0].expected).toMatchObject({ id: "s-010" });
  });

  it("虚拟滚动卸载聚焦卡后，方向键仍从这张卡继续并恢复焦点", async () => {
    setExtraDirectoryArtists(Array.from({ length: 160 }, (_, index) => followedRow(`u${index}`, `画师${index}`)));
    renderHome();
    const cards = await artistCards();
    await waitFor(() => expect(cards.querySelectorAll("[data-user-id]").length).toBeGreaterThan(0));
    const first = cards.querySelector<HTMLElement>("[data-user-id]")!;
    const columns = Number(cards.style.getPropertyValue("--pw-dir-columns"));
    const targetId = cards.querySelectorAll<HTMLElement>("[data-user-id]")[columns]?.dataset.userId;
    expect(targetId).toBeTruthy();
    first.focus();
    expect(document.activeElement).toBe(first);
    cards.scrollTop = 5000;
    fireEvent.scroll(cards);
    await waitFor(() => expect(cards.contains(first)).toBe(false));
    expect(cards.querySelector(`[data-user-id="${targetId}"]`)).toBeNull();

    fireEvent.keyDown(cards, { key: "ArrowDown" });
    fireEvent.scroll(cards);
    await waitFor(() => {
      const active = document.activeElement as HTMLElement | null;
      expect(active?.dataset.userId).toBe(targetId);
    });
  });
});
