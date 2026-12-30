import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { fake, list, place, renderHome, setExtraDirectoryArtists, setList, stored } from "./PixivSubscribe.fixtures";

// 并发相同新增：后到回执是 existing 时，本窗不能把别窗新建纳入自己的撤销闭包。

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

describe("统一画师目录的并发写入", () => {
  it("别窗已退订，单人退订收到 unchanged 后不提供撤销", async () => {
    renderHome();
    const cards = await artistCards();
    fireEvent.click(within(cardOf(cards, "山田")).getByRole("button", { name: "更多操作：山田" }));
    setList([]);
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(screen.queryByText("山田")).toBeNull());
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
    expect(screen.queryByText("不再自动收 山田")).toBeNull();
  });

  it("并发相同新增的回执是 existing 时，轻提示不把别窗订阅当作本窗可撤销的新建", async () => {
    setExtraDirectoryArtists([followedRow("88", "白塔")]);
    const subscription = stored(
      {
        target: { kind: "pixivArtist", userId: "88" },
        name: "白塔",
        libraryId: "L",
        includeExplicit: true,
        includeManga: false,
        backlog: { kind: "newOnly" },
      },
      "other-window",
    );
    fake.on("artist_subscriptions_set", (args) => ({
      snapshot: {
        context: { ownerUserId: "1", safeMode: !!args.safeMode },
        revision: 9,
        rows: [{ ...followedRow("88", "白塔"), subscription }],
        sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
      },
      subscriptions: [...list, subscription],
      writes: [{ userId: "88", outcome: "existing" }],
    }));
    renderHome();
    const cards = await artistCards();
    fireEvent.click(within(cardOf(cards, "白塔")).getByRole("button", { name: "订阅 白塔" }));
    await screen.findByText("已订阅「白塔」");
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
  });
});
