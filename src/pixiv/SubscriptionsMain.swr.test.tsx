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
