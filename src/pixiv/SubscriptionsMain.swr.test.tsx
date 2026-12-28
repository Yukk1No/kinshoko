import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ArtistDetail } from "../bindings/ArtistDetail";
import type { WorksPage } from "../bindings/WorksPage";
import { account, status, subscription } from "../subscriptions/subscriptions.fixtures";
import { flatCss } from "../test/flatCss";
import { cssRule } from "../ui/cssRule";
import artistStyles from "./pixiv-artist.css?raw";
import { invalidateCollected } from "./collectedLedger";
import { db, prepare, setup, work } from "./PixivCollect.fixtures";
import { SubscriptionsMain } from "./SubscriptionsMain";

const page = (...ids: string[]): WorksPage => ({
  works: ids.map((id) => work(id, { explicit: id === "2" })),
  next: null,
});
const main = (safe: boolean, userId = "1", state: "loggedIn" | "expired" = "loggedIn") => (
  <SubscriptionsMain
    status={status({ login: { state, account: { ...account, userId } } })}
    safe={safe}
    onStatus={() => {}}
    onOpenSettings={() => {}}
  />
);
const option = (id: string) => screen.queryByRole("option", { name: `作品${id}，画师` });

beforeEach(() => {
  prepare();
  setup(null);
});
afterEach(cleanup);

describe("同账号重新登录", () => {
  const expired = { code: "subscriptionSource", reason: { code: "loginExpired" } };
  const reads = () => db.fake.calls("subscription_browse").filter(({ args }) => !args.cacheOnly);

  it("只续读失败的下一页，保留原卡片、滚动与选择，不补做写入", async () => {
    const cursor = "https://app-api.pixiv.net/v2/illust/follow?offset=30";
    let recovered = false;
    db.fake.on("subscription_browse", (args) => {
      if (args.cacheOnly) return page();
      if (!args.next) return { ...page("3", "4"), next: cursor };
      if (!recovered) throw expired;
      return page("5");
    });
    const view = render(main(false));
    await screen.findByRole("button", { name: "重试" });
    view.rerender(main(false, "1", "expired"));
    const card = option("3")!;
    const wall = card.closest<HTMLElement>(".pw-wall")!;
    fireEvent.click(card);
    wall.scrollTop = 15;
    fireEvent.scroll(wall);
    fireEvent.click(screen.getByRole("button", { name: "收进图库“作品3”", hidden: true }));
    expect(reads()).toHaveLength(2);
    recovered = true;
    view.rerender(main(false));
    await screen.findByRole("option", { name: "作品5，画师" });
    view.rerender(main(false));
    expect(reads().map(({ args }) => args.next)).toEqual([null, cursor, cursor]);
    expect(option("3")).toBe(card);
    expect(card.getAttribute("aria-selected")).toBe("true");
    expect(wall.scrollTop).toBe(15);
    for (const command of [
      "subscription_collect",
      "subscription_set_bookmark",
      "subscription_set_follow",
      "remember_pixiv_destination",
    ] as const) {
      expect(db.fake.calls(command)).toHaveLength(0);
    }
  });

  it("两面墙都过期时只重读活动墙一次，再失败仍能手动重试", async () => {
    db.fake.on("subscription_browse", (args) => {
      if (args.cacheOnly) return page();
      throw expired;
    });
    const view = render(main(false, "1", "expired"));
    const go = (name: string) =>
      fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name }));
    await screen.findByRole("button", { name: "重试" });
    go("推荐");
    await screen.findByRole("button", { name: "重试" });
    view.rerender(main(false));
    await waitFor(() => expect(reads()).toHaveLength(3));
    await screen.findByRole("button", { name: "重试" });
    view.rerender(main(false));
    go("新作");
    const retry = await screen.findByRole("button", { name: "重试" });
    expect(reads().map(({ args }) => args.feed)).toEqual([
      { kind: "following" },
      { kind: "recommended" },
      { kind: "recommended" },
    ]);
    db.fake.on("subscription_browse", page("7"));
    fireEvent.click(retry);
    await screen.findByRole("option", { name: "作品7，画师" });
  });

  it("换账号只读新账号的首页，不续用过期账号的游标", async () => {
    db.fake.on("subscription_browse", (args) => {
      if (args.cacheOnly) return page();
      if (args.ownerUserId === "9") return page("9");
      if (args.next) throw expired;
      return { ...page("3"), next: "old" };
    });
    const view = render(main(false, "1", "expired"));
    await screen.findByRole("button", { name: "重试" });
    view.rerender(main(false, "9"));
    await screen.findByRole("option", { name: "作品9，画师" });
    expect(option("3")).toBeNull();
    expect(reads().map(({ args }) => [args.ownerUserId, args.next])).toEqual([
      ["1", null],
      ["1", "old"],
      ["9", null],
    ]);
  });

  it("普通网络错误不随登录恢复自动重试", async () => {
    db.fake.on("subscription_browse", (args) => {
      if (args.cacheOnly) return page();
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    const view = render(main(false, "1", "expired"));
    const retry = await screen.findByRole("button", { name: "重试" });
    view.rerender(main(false));
    expect(screen.getByRole("button", { name: "重试" })).toBe(retry);
    expect(reads()).toHaveLength(1);
  });

  it("旧请求在登录恢复后才报过期，也只重试该请求一次", async () => {
    const pending = Promise.withResolvers<WorksPage>();
    db.fake.on("subscription_browse", (args) => (args.cacheOnly ? page("3") : pending.promise));
    const view = render(main(false, "1", "expired"));
    await waitFor(() => expect(reads()).toHaveLength(1));
    view.rerender(main(false));
    expect(reads()).toHaveLength(1);
    db.fake.on("subscription_browse", page("4"));
    await act(async () => pending.reject(expired));
    await screen.findByRole("option", { name: "作品4，画师" });
    expect(reads()).toHaveLength(2);
  });
});

describe("first page snapshots", () => {
  it("reports a failed disk read once and still shows the network result", async () => {
    db.fake.on("subscription_browse", (args) => {
      if (args.cacheOnly) throw { code: "message", message: "cache-read-error" };
      return page("3");
    });
    const view = render(main(false));
    await screen.findByRole("option", { name: "作品3，画师" });
    view.rerender(main(false));
    expect(await screen.findAllByText(/cache-read-error/)).toHaveLength(1);
  });
  it("opens the artist's cached works with space reserved for the late profile", async () => {
    db.fake.on("subscriptions", [subscription("s9", "画师", { target: { kind: "pixivArtist", userId: "9" } })]);
    let finishProfile!: (profile: ArtistDetail) => void;
    db.fake.on(
      "subscription_artist_profile",
      () =>
        new Promise<ArtistDetail>((resolve) => {
          finishProfile = resolve;
        }),
    );
    let finishPage!: (fresh: WorksPage) => void;
    db.fake.on("subscription_browse", (args) => {
      if (args.feed.kind !== "artist") return page();
      return args.cacheOnly
        ? page("7")
        : new Promise<WorksPage>((resolve) => {
            finishPage = resolve;
          });
    });
    const view = render(main(false));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "画师" }));
    fireEvent.click(await screen.findByRole("button", { name: "看 画师 的作品" }));
    const cached = await screen.findByRole("option", { name: "作品7，画师" });
    const hero = document.querySelector(".pw-artist-hero")!;
    expect(hero.textContent).toContain("画师");
    expect(cssRule(flatCss(artistStyles), ".pw-artist-hero")["min-height"]).toBe("80px");
    const top = cached.style.top;
    fireEvent.pointerOver(cached);
    await act(async () =>
      finishProfile({ kind: "fresh", artist: { userId: "9", name: "新名字", avatar: null }, bio: "简介" }),
    );
    expect(hero.textContent).toContain("新名字");
    expect(cached.style.top).toBe(top);
    await act(async () => finishPage(page("8")));
    expect(option("7")).toBe(cached);
    expect(option("8")).toBeTruthy();
    const reads = db.fake.calls("subscription_browse").length;
    view.rerender(main(false, "1", "expired"));
    expect(option("7")).toBe(cached);
    expect(document.querySelector(".pw-artist-hero")).toBe(hero);
    expect(db.fake.calls("subscription_browse")).toHaveLength(reads);
  });

  it("drops a disk read that finishes after logout", async () => {
    let finish!: (value: WorksPage) => void;
    db.fake.on(
      "subscription_browse",
      () =>
        new Promise<WorksPage>((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(main(false));
    await waitFor(() => expect(db.fake.calls("subscription_browse")).toHaveLength(1));
    view.rerender(
      <SubscriptionsMain
        status={status({ login: { state: "loggedOut" } })}
        safe={false}
        onStatus={() => {}}
        onOpenSettings={() => {}}
      />,
    );
    await act(async () => finish(page("2")));
    expect(option("2")).toBeNull();
    expect(db.fake.calls("subscription_browse")).toHaveLength(1);
  });
  it("shows the local page and live ledger while refreshing, then replaces an untouched wall", async () => {
    let finish!: (fresh: WorksPage) => void;
    const fresh = new Promise<WorksPage>((resolve) => {
      finish = resolve;
    });
    db.fake.on("subscription_browse", (args) => (args.cacheOnly ? page("1", "2") : fresh));
    render(main(true));
    const cached = await screen.findByRole("option", { name: "作品1，画师" });
    expect(option("2")).toBeNull();
    await within(cached).findByRole("img", { name: "已收" });
    db.stored = [];
    act(invalidateCollected);
    await waitFor(() => expect(within(cached).queryByRole("img", { name: "已收" })).toBeNull());
    await act(async () => finish(page("3")));
    expect(option("1")).toBeNull();
    expect(option("3")).toBeTruthy();
  });

  it("keeps one refresh across a safe-mode change and fences it after an account switch", async () => {
    const old: Array<(value: WorksPage) => void> = [];
    db.fake.on("subscription_browse", (args) => {
      if (args.cacheOnly) return args.ownerUserId === "1" ? page("1", "2") : page("3");
      return new Promise<WorksPage>((resolve) => old.push(resolve));
    });
    const view = render(main(false));
    await screen.findByRole("option", { name: "作品2，画师" });
    view.rerender(main(true));
    expect(option("2")).toBeNull();
    // 安全模式不换墙，也不重读：还是挂上时的那一次。
    await waitFor(() => expect(old.length).toBe(1));
    view.rerender(main(true, "9"));
    expect(option("1")).toBeNull();
    await screen.findByRole("option", { name: "作品3，画师" });
    await act(async () => {
      for (const finish of old.slice(0, 1)) finish(page("4"));
    });
    expect(option("4")).toBeNull();
    expect(option("3")).toBeTruthy();
  });

  it.each(["scroll", "hover", "select"])("prepends after %s and keeps the existing card in place", async (gesture) => {
    let finish!: (fresh: WorksPage) => void;
    const fresh = new Promise<WorksPage>((resolve) => {
      finish = resolve;
    });
    const cached = page(...Array.from({ length: 30 }, (_, i) => String(i + 1)));
    db.fake.on("subscription_browse", (args) => (args.cacheOnly ? cached : fresh));
    render(main(false));
    const card = await screen.findByRole("option", { name: "作品1，画师" });
    const wall = card.closest<HTMLElement>(".pw-wall")!;
    if (gesture === "scroll") {
      wall.scrollTop = 15;
      fireEvent.scroll(wall);
    } else if (gesture === "hover") {
      fireEvent.pointerOver(card);
    } else {
      fireEvent.click(card);
    }
    const offset = parseFloat(card.style.top) - wall.scrollTop;
    await act(async () => finish(page("31", "32", "33", "34", "35", "2")));
    expect(option("1")).toBe(card);
    expect(option("31")!.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(parseFloat(card.style.top) - wall.scrollTop).toBeCloseTo(offset, 0);
    if (gesture === "select") expect(card.getAttribute("aria-selected")).toBe("true");
  });
});
