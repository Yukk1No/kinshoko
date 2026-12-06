import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WorksPage } from "../bindings/WorksPage";
import { account, status } from "../subscriptions/subscriptions.fixtures";
import { invalidateCollected } from "./collectedLedger";
import { db, prepare, setup, work } from "./PixivCollect.fixtures";
import { SubscriptionsMain } from "./SubscriptionsMain";

const page = (...ids: string[]): WorksPage => ({
  works: ids.map((id) => work(id, { explicit: id === "2" })),
  next: null,
});
const main = (safe: boolean, userId = "1") => (
  <SubscriptionsMain
    status={status({ login: { state: "loggedIn", account: { ...account, userId } } })}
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

  it("fences both the previous view and account while their refreshes are in flight", async () => {
    const old: Array<(value: WorksPage) => void> = [];
    db.fake.on("subscription_browse", (args) => {
      if (args.cacheOnly) return args.ownerUserId === "1" ? page("1", "2") : page("3");
      return new Promise<WorksPage>((resolve) => old.push(resolve));
    });
    const view = render(main(false));
    await screen.findByRole("option", { name: "作品2，画师" });
    view.rerender(main(true));
    expect(option("2")).toBeNull();
    await waitFor(() => expect(old.length).toBe(2));
    view.rerender(main(true, "9"));
    expect(option("1")).toBeNull();
    await screen.findByRole("option", { name: "作品3，画师" });
    await act(async () => {
      for (const finish of old.slice(0, 2)) finish(page("4"));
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
