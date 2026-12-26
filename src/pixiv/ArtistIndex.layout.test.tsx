import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { place, renderHome, setExtraDirectoryArtists } from "./PixivSubscribe.fixtures";

const people = Array.from({ length: 80 }, (_, i) => ({
  userId: String(1000 + i),
  name: `画师 ${String(i).padStart(2, "0")}`,
  avatar: null,
  follow: "public" as const,
  followSeenAt: Date.now(),
  subscription: null,
  received: 0,
  lastReceivedAt: null,
  previewWorks: [],
}));

const rowTop = (card: HTMLElement) =>
  Number(/translateY\((.+)px\)/.exec(card.closest<HTMLElement>(".pw-dir-row")!.style.transform)![1]);

it("换排法后，原来最上面那位画师仍在最上面；换回来还是同一位", async () => {
  setExtraDirectoryArtists(people);
  renderHome();
  fireEvent.click(place("画师"));
  const index = await screen.findByRole("listbox", { name: "画师" });
  const mode = within(screen.getByRole("group", { name: "目录样子" }));
  const cardAt = (top: number) =>
    [...index.querySelectorAll<HTMLElement>(".pw-dir-card")].find((card) => rowTop(card) === top)!;

  index.scrollTop = 5 * rowTop(index.querySelectorAll<HTMLElement>(".pw-dir-row")[1].firstElementChild as HTMLElement);
  fireEvent.scroll(index);
  const first = cardAt(index.scrollTop).dataset.userId;
  expect(first).toBeTruthy();

  fireEvent.click(mode.getByRole("button", { name: "列表" }));
  expect(index.scrollTop).toBeGreaterThan(0);
  expect(cardAt(index.scrollTop).dataset.userId).toBe(first);

  fireEvent.click(mode.getByRole("button", { name: "卡片" }));
  expect(cardAt(index.scrollTop).dataset.userId).toBe(first);
});

it("滚到一行的大半时换排法：还露着的那一行的第一位在最上面，不跳到下一行", async () => {
  setExtraDirectoryArtists(people);
  renderHome();
  fireEvent.click(place("画师"));
  const index = await screen.findByRole("listbox", { name: "画师" });
  const mode = within(screen.getByRole("group", { name: "目录样子" }));
  const cardAt = (top: number) =>
    [...index.querySelectorAll<HTMLElement>(".pw-dir-card")].find((card) => rowTop(card) === top)!;

  const row = rowTop(index.querySelectorAll<HTMLElement>(".pw-dir-row")[1].firstElementChild as HTMLElement);
  index.scrollTop = 5.7 * row;
  fireEvent.scroll(index);
  const first = cardAt(5 * row).dataset.userId;

  fireEvent.click(mode.getByRole("button", { name: "列表" }));
  expect(cardAt(index.scrollTop).dataset.userId).toBe(first);
});

it("翻到很下面再换成更矮的列表：按换之前的位置算，不被浏览器压小的滚动量带偏", async () => {
  setExtraDirectoryArtists(people);
  renderHome();
  fireEvent.click(place("画师"));
  const index = await screen.findByRole("listbox", { name: "画师" });
  const mode = within(screen.getByRole("group", { name: "目录样子" }));
  const cardAt = (top: number) =>
    [...index.querySelectorAll<HTMLElement>(".pw-dir-card")].find((card) => rowTop(card) === top)!;

  const row = rowTop(index.querySelectorAll<HTMLElement>(".pw-dir-row")[1].firstElementChild as HTMLElement);
  // 浏览器里内容变矮时，读 scrollTop 会先被压到新的范围内。
  let offset = 0;
  const limit = () => Number.parseFloat(index.querySelector<HTMLElement>(".pw-dir-virtual")!.style.height);
  Object.defineProperty(index, "scrollTop", {
    get: () => {
      offset = Math.min(offset, limit());
      return offset;
    },
    set: (value: number) => {
      offset = Math.min(value, limit());
    },
  });
  index.scrollTop = 20 * row;
  fireEvent.scroll(index);
  const first = cardAt(20 * row).dataset.userId;

  fireEvent.click(mode.getByRole("button", { name: "列表" }));
  expect(cardAt(index.scrollTop).dataset.userId).toBe(first);
});
