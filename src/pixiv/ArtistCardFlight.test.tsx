import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { place, renderHome } from "./PixivSubscribe.fixtures";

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
  renderHome();
  const cards = await openIndex();
  const card = cardOf(cards, "山田");
  fireEvent.click(within(card).getByText("山田"));
  expect(plate()?.style.width).toBe("300px");
  expect(card.dataset.flying).toBe("");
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
