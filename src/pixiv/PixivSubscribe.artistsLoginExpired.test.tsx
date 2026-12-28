import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { SubscriptionPreview } from "../bindings/SubscriptionPreview";
import { commandFailure } from "../ipc";
import { isLoginExpiredError } from "./useArtistDirectoryControl";
import { chooseOption } from "../test/select";
import { fake, list, place, pushStatus, renderHome, setList, stored } from "./PixivSubscribe.fixtures";

// 登录失效时的画师退订：统一写入口被拒后，本机回退必须按捕获状态 CAS，部分成功的行也要及时 reconcile。

async function artistCards() {
  fireEvent.click(place("画师"));
  return screen.findByRole("listbox", { name: "画师" });
}

const cardOf = (cards: HTMLElement, name: string) =>
  within(cards).getByText(name).closest("[data-user-id]") as HTMLElement;

const artist = (userId: string, name: string, id: string) =>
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

const expiredLogin = { code: "subscriptionSource", reason: { code: "loginExpired" } };

it("只有明确的登录失效原因才允许回退本机操作", () => {
  for (const error of [expiredLogin, commandFailure(expiredLogin)]) {
    expect(isLoginExpiredError(error)).toBe(true);
  }
  for (const reason of [undefined, null, "loginExpired", { kind: "loginExpired" }, { code: "network" }]) {
    const error = { code: "subscriptionSource", reason };
    expect(isLoginExpiredError(error)).toBe(false);
    expect(isLoginExpiredError(commandFailure(error))).toBe(false);
  }
});

describe("登录失效时的收图概况", () => {
  it("没有目录快照时读概况，张数与末次时间按它显示，仍能退订", async () => {
    setList([artist("2", "A 画师", "s-2"), artist("3", "B 画师", "s-3")]);
    fake.on("artist_directory_read", () => {
      throw expiredLogin;
    });
    fake.on("artist_subscriptions_set", () => {
      throw expiredLogin;
    });
    fake.on("subscription_previews", [
      { subscriptionId: "s-2", received: 1, lastReceivedAt: Date.now() - 3 * 86_400_000, images: [] },
      { subscriptionId: "s-3", received: 9, lastReceivedAt: Date.now(), images: [] },
    ]);
    renderHome();
    const cards = await artistCards();
    await waitFor(() => expect(cardOf(cards, "B 画师").textContent).toContain("今天有新图"));
    expect(cardOf(cards, "A 画师").textContent).toContain("3 天前有新图");
    expect(fake.calls("subscription_previews")).toHaveLength(1);

    const names = () =>
      within(cards)
        .getAllByText(/^[AB] 画师$/)
        .map((name) => name.textContent);
    expect(names()).toEqual(["A 画师", "B 画师"]);
    const filters = screen.getByRole("button", { name: "筛选" });
    fireEvent.click(filters);
    await chooseOption(screen.getByRole("combobox", { name: "排序" }), "收得多的在前");
    fireEvent.click(filters);
    await waitFor(() => expect(names()).toEqual(["B 画师", "A 画师"]));

    fireEvent.click(within(cardOf(cards, "B 画师")).getByRole("button", { name: "更多操作：B 画师" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    expect(fake.calls("subscription_remove")[0].args).toMatchObject({ id: "s-3" });
    await waitFor(() => expect(within(cards).queryByText("B 画师")).toBeNull());
  });

  it("没有画师订阅时不读概况", async () => {
    setList([
      stored(
        {
          target: { kind: "pixivBookmarks" },
          name: "",
          libraryId: "L",
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        "s-9",
      ),
    ]);
    fake.on("artist_directory_read", () => {
      throw expiredLogin;
    });
    renderHome();
    await waitFor(() => expect(fake.calls("subscription_old_images").length).toBeGreaterThan(0));
    await waitFor(() => expect(fake.calls("artist_directory_read").length).toBeGreaterThan(0));
    await act(async () => {});
    expect(fake.calls("subscription_previews")).toHaveLength(0);
  });

  it("恢复登录后不再读概况，晚到的回复也不改目录里的卡片", async () => {
    let recovered = false;
    let release: ((previews: SubscriptionPreview[]) => void) | null = null;
    fake.on("artist_directory_read", () => {
      if (!recovered) throw expiredLogin;
      return {
        context: { ownerUserId: "1", safeMode: false },
        revision: 50,
        rows: [
          {
            userId: "2",
            name: "山田",
            avatar: null,
            follow: "none",
            followSeenAt: null,
            subscription: list[0],
            received: 4,
            lastReceivedAt: Date.now() - 5 * 86_400_000,
            previewWorks: [],
          },
        ],
        sync: { complete: true, lastFullSyncAt: Date.now(), lastHeadCheckAt: null, running: null, error: null },
      };
    });
    fake.on(
      "subscription_previews",
      () =>
        new Promise<SubscriptionPreview[]>((resolve) => {
          release = resolve;
        }),
    );
    renderHome();
    await artistCards();
    await waitFor(() => expect(release).not.toBeNull());

    recovered = true;
    await act(async () => {
      await emit("artist-directory", { ownerUserId: "1", revision: 50 });
    });
    const cards = screen.getByRole("listbox", { name: "画师" });
    await waitFor(() => expect(cardOf(cards, "山田").textContent).toContain("5 天前有新图"));

    const previewReads = fake.calls("subscription_previews").length;
    const oldReads = fake.calls("subscription_old_images").length;
    await pushStatus(false, 3);
    await waitFor(() => expect(fake.calls("subscription_old_images").length).toBeGreaterThan(oldReads));
    expect(fake.calls("subscription_previews")).toHaveLength(previewReads);

    await act(async () => release!([{ subscriptionId: "s-2", received: 9, lastReceivedAt: Date.now(), images: [] }]));
    expect(cardOf(cards, "山田").textContent).toContain("5 天前有新图");
  });
});

describe("登录失效时的画师退订", () => {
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
    expect(fake.calls("subscription_remove")[0].args).toMatchObject({ id: "s-2" });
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
    expect(fake.calls("subscription_remove")[0].args).toMatchObject({ id: "s-2" });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "画师" })).toBeNull());
  });

  it("登录失效退订的 CAS 被拒时不按 ID 强删，并重新读取本机名单", async () => {
    const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
    fake.on("artist_directory_read", () => {
      throw expired;
    });
    fake.on("artist_subscriptions_set", () => {
      throw expired;
    });
    fake.on("subscription_remove", () => {
      throw { code: "subscriptionUnknown" };
    });
    renderHome();
    const cards = await artistCards();
    const readsBefore = fake.calls("subscriptions").length;
    fireEvent.click(within(cardOf(cards, "山田")).getByRole("button", { name: "更多操作：山田" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消订阅" }));
    await waitFor(() => expect(fake.calls("subscription_remove")).toHaveLength(1));
    expect(fake.calls("subscription_remove")[0].args).toMatchObject({
      id: "s-2",
      expected: { id: "s-2", libraryId: "L", includeExplicit: true, includeManga: false },
    });
    await waitFor(() => expect(fake.calls("subscriptions").length).toBeGreaterThan(readsBefore));
    expect(list.some((subscription) => subscription.id === "s-2")).toBe(true);
    await screen.findByText(/^无法取消订阅/);
  });

  it("登录失效时并行的两笔本地退订都从目录里消失", async () => {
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
    await waitFor(() => expect(screen.queryByText("山田")).toBeNull());
    expect(screen.getByText("白石")).toBeTruthy();
    await act(async () => releases[1]());
    await waitFor(() => expect(screen.queryByText("白石")).toBeNull());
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
    await waitFor(() => expect(screen.queryByText("A 画师")).toBeNull());
    expect(screen.getByText("B 画师")).toBeTruthy();
  });
});
