import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { inspectWork } from "../test/pixiv";
import { fake, place, renderHome } from "./PixivSubscribe.fixtures";

afterEach(() => vi.restoreAllMocks());

async function openIndex() {
  fireEvent.click(place("画师"));
  return screen.findByRole("listbox", { name: "画师" });
}
const cardOf = (cards: HTMLElement, name: string) =>
  within(cards).getByText(name).closest("[data-user-id]") as HTMLElement;
const plate = () => document.querySelector<HTMLElement>(".pw-flight-plate");
const back = () => document.querySelector<HTMLElement>(".pw-top-island .pw-top-btn")!;

/** jsdom 不排版：给卡片与名片各一个框。 */
function layout() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.closest(".pw-dir-card")) return new DOMRect(300, 200, 300, 200);
    if (this.closest(".pw-artist-hero")) return new DOMRect(16, 60, 900, 68);
    return new DOMRect(0, 0, 1000, 800);
  });
}

it("从作品点画师名，旧墙盖住名片时照常读取、Dock 能用，读取失败就能用名片和重试", async () => {
  renderHome();
  const panel = await inspectWork("作品1，小林");
  const read = Promise.withResolvers<never>();
  fake.on("subscription_browse", () => read.promise);
  fireEvent.click(within(panel).getByText("小林"));
  await waitFor(() =>
    expect(fake.calls("subscription_browse").at(-1)?.args).toMatchObject({ feed: { kind: "artist", userId: "77" } }),
  );
  const hero = document.querySelector<HTMLElement>(".pw-artist-hero")!;
  expect(document.querySelector('[data-held="held"]')).toBeTruthy();
  expect(within(hero).getByRole("button", { name: "漫画" }).closest("[inert]")).toBeTruthy();
  expect(place("新作").closest("[inert]")).toBeNull();
  await act(async () => read.reject({ code: "subscriptionSource", reason: { code: "network" } }));
  expect(screen.getByRole("button", { name: "重试" }).closest("[inert]")).toBeNull();
  expect(within(hero).getByRole("button", { name: "漫画" }).closest("[inert]")).toBeNull();
});

it("看完一位画师回来，名录停在原来翻到的地方，焦点回到那张卡片", async () => {
  renderHome();
  const cards = await openIndex();
  cards.scrollTop = 400;
  const card = cardOf(cards, "山田");
  fireEvent.click(within(card).getByText("山田"));
  const heading = await screen.findByRole("heading", { name: "山田" });
  expect(document.activeElement).toBe(heading);
  fireEvent.click(back());
  const again = await screen.findByRole("listbox", { name: "画师" });
  expect(again).toBe(cards);
  expect(again.scrollTop).toBe(400);
  expect(document.activeElement).toBe(card);
});

it("卡片与名片都在眼前时，一张纸从卡片飞到名片，落地后换回真的那张", async () => {
  layout();
  // jsdom 允许聚焦 inert 内的元素，按浏览器的规则拒绝这次聚焦。
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options) {
    if (!this.closest("[inert]")) focus.call(this, options);
  });
  renderHome();
  const cards = await openIndex();
  const read = Promise.withResolvers<{ works: []; next: null }>();
  fake.on("subscription_browse", () => read.promise);
  const card = cardOf(cards, "山田");
  fireEvent.click(within(card).getByText("山田"));
  expect(plate()?.style.width).toBe("300px");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "山田" }));
  expect(screen.getByRole("button", { name: "漫画" }).closest("[inert]")).toBeNull();
  expect(card.dataset.flying).toBe("");
  await act(async () => read.resolve({ works: [], next: null }));
  await waitFor(() => expect(plate()).toBeNull(), { timeout: 3000 });
  expect(card.dataset.flying).toBeUndefined();
  expect(document.querySelector<HTMLElement>(".pw-artist-hero")!.dataset.flying).toBeUndefined();
});

it("飞到一半返回，同一张纸掉头，不另起一张", async () => {
  layout();
  renderHome();
  const cards = await openIndex();
  fireEvent.click(within(cardOf(cards, "山田")).getByText("山田"));
  const flying = plate();
  await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  fireEvent.click(back());
  expect(plate()).toBe(flying);
  expect(document.querySelectorAll(".pw-flight-plate")).toHaveLength(1);
  await waitFor(() => expect(plate()).toBeNull(), { timeout: 3000 });
});

it("卡片不在眼前时不飞", async () => {
  renderHome();
  const cards = await openIndex();
  fireEvent.click(within(cardOf(cards, "山田")).getByText("山田"));
  expect(plate()).toBeNull();
});
