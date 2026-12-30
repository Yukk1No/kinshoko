import { emit } from "@tauri-apps/api/event";
import { resize } from "../test/platform";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as cards from "./ArtistDirectoryCard";
import * as popovers from "../ui/PickerPopover";
import { PixivDensityContext } from "./density";
import { fake, homeElement, place, renderHome, setExtraDirectoryArtists } from "./PixivSubscribe.fixtures";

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
  const mode = within(screen.getByRole("group", { name: "显示方式" }));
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
  const mode = within(screen.getByRole("group", { name: "显示方式" }));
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
  const mode = within(screen.getByRole("group", { name: "显示方式" }));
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

async function listAt16() {
  setExtraDirectoryArtists(people);
  const home = (density: number) => <PixivDensityContext value={density}>{homeElement()}</PixivDensityContext>;
  const { rerender } = render(home(240));
  fireEvent.click(place("画师"));
  const index = await screen.findByRole("listbox", { name: "画师" });
  const mode = within(screen.getByRole("group", { name: "显示方式" }));
  fireEvent.click(mode.getByRole("button", { name: "列表" }));
  const height = rowTop(index.querySelectorAll<HTMLElement>(".pw-dir-card")[1]);
  index.scrollTop = 16 * height;
  fireEvent.scroll(index);
  const at = (row: number) =>
    [...index.querySelectorAll<HTMLElement>(".pw-dir-card")].find((card) => rowTop(card) === row * height)!;
  return { index, mode, at, height, density: (value: number) => rerender(home(value)) };
}

it("列表第 16 号切到三列再切回来，程序触发的滚动不把锚点改成 15", async () => {
  const { index, mode, height } = await listAt16();
  fireEvent.click(mode.getByRole("button", { name: "卡片" }));
  expect(index.style.getPropertyValue("--pw-dir-columns")).toBe("3");
  fireEvent.scroll(index);
  fireEvent.click(mode.getByRole("button", { name: "列表" }));
  expect(index.scrollTop).toBe(16 * height);
});

it("前面少了一位仍跟着原 ID，原 ID 也删掉时落到下一位", async () => {
  const { index, at, height } = await listAt16();
  const id = at(16).dataset.userId;
  const next = at(17).dataset.userId;
  setExtraDirectoryArtists(people.slice(1));
  await act(() => emit("artist-directory", { ownerUserId: "1", revision: 2 }));
  await waitFor(() => expect(at(15).dataset.userId).toBe(id));
  expect(index.scrollTop).toBe(15 * height);
  setExtraDirectoryArtists(people.slice(1).filter((person) => person.userId !== id));
  await act(() => emit("artist-directory", { ownerUserId: "1", revision: 3 }));
  await waitFor(() => expect(at(15).dataset.userId).toBe(next));
  expect(index.scrollTop).toBe(15 * height);
});

it.each([false, true])("画师页缩到单列后返回，原卡片在视口内，尊重已移走的焦点（%s）", async (moveFocus) => {
  const { index, mode, at } = await listAt16();
  const id = at(22).dataset.userId;
  fireEvent.click(mode.getByRole("button", { name: "卡片" }));
  const card = () => index.querySelector<HTMLElement>(`[data-user-id="${id}"]`)!;
  card().focus();
  fireEvent.keyDown(card(), { key: "Enter" });
  await screen.findByRole("heading", { name: people.find((person) => person.userId === id)!.name });
  Object.defineProperty(index, "clientWidth", { value: 360 });
  act(() => resize(index));
  const other = place("新作");
  if (moveFocus) other.focus();
  fireEvent.click(document.querySelector<HTMLElement>(".pw-top-island .pw-top-btn")!);
  await screen.findByRole("listbox", { name: "画师" });
  expect(card()).toBeTruthy();
  expect(rowTop(card()) - index.scrollTop).toBeGreaterThanOrEqual(0);
  expect(rowTop(card()) - index.scrollTop).toBeLessThan(index.clientHeight);
  expect(document.activeElement).toBe(moveFocus ? other : card());
});

it("改密度后仍看原画师，主动滚动才换锚点", async () => {
  const { index, mode, at, height, density } = await listAt16();
  const id = at(16).dataset.userId;
  fireEvent.click(mode.getByRole("button", { name: "卡片" }));
  density(180);
  expect(index.style.getPropertyValue("--pw-dir-columns")).toBe("5");
  const card = index.querySelector<HTMLElement>(`[data-user-id="${id}"]`)!;
  expect(rowTop(card)).toBe(index.scrollTop);
  index.scrollTop = 6 * (rowTop(card) / 3);
  fireEvent.scroll(index);
  fireEvent.click(mode.getByRole("button", { name: "列表" }));
  expect(index.scrollTop).toBe(30 * height);
});

it("卡片窄到名字旁边放不下操作时，操作另起一行，卡高跟着加", async () => {
  const { index, mode, density } = await listAt16();
  const subscribe = () => index.querySelector<HTMLButtonElement>(".pw-dir-subscribe")!;
  expect(subscribe().textContent).toBe("订阅");
  fireEvent.click(mode.getByRole("button", { name: "卡片" }));
  expect(subscribe().getAttribute("aria-label")).toMatch(/^订阅 画师 /);
  expect(subscribe().querySelector("svg")?.getAttribute("width")).toBe("16");
  const chrome = () => {
    const width = (index.clientWidth - 32 - 8 * (columns() - 1)) / columns();
    return Number.parseFloat(index.style.getPropertyValue("--pw-dir-card-h")) - ((width - 22) / 3) * (4 / 3);
  };
  const columns = () => Number(index.style.getPropertyValue("--pw-dir-columns"));
  expect(index.dataset.narrow).toBeUndefined();
  const wide = chrome();
  density(180);
  expect(index.dataset.narrow).toBe("true");
  expect(subscribe().textContent).toBe("订阅");
  expect(subscribe().querySelector("svg")).toBeNull();
  expect(chrome() - wide).toBeGreaterThan(28);
});

it("看画师期间原条目被移除，返回时焦点落在近邻", async () => {
  const { index, at } = await listAt16();
  const id = at(16).dataset.userId;
  const next = at(17).dataset.userId;
  fireEvent.click(at(16).querySelector(".pw-dir-open")!);
  await screen.findByRole("heading", { name: people.find((person) => person.userId === id)!.name });
  setExtraDirectoryArtists(people.filter((person) => person.userId !== id));
  await act(() => emit("artist-directory", { ownerUserId: "1", revision: 2 }));
  await waitFor(() => expect(at(16).dataset.userId).toBe(next));
  fireEvent.click(document.querySelector<HTMLElement>(".pw-top-island .pw-top-btn")!);
  await screen.findByRole("listbox", { name: "画师" });
  expect(rowTop(at(16))).toBe(index.scrollTop);
  expect(document.activeElement).toBe(at(16));
});

it.each(["目录", "名片", "批量"])("%s 换库只在打开时才准备选项", async (entry) => {
  const picker = vi.spyOn(popovers, "PickerPopover");
  try {
    renderHome();
    fireEvent.click(place("画师"));
    const cards = await screen.findByRole("listbox", { name: "画师" });
    let trigger: HTMLElement;
    if (entry === "批量") {
      fireEvent.click(screen.getByRole("button", { name: "选择" }));
      fireEvent.keyDown(cards, { key: "a", ctrlKey: true });
      const dock = await screen.findByRole("toolbar", { name: "已选 1 位" });
      trigger = within(dock).getByRole("button", { name: "改收进的库" });
    } else {
      if (entry === "名片") {
        fireEvent.click(within(cards).getByRole("button", { name: "看 山田 的作品" }));
        await screen.findByRole("heading", { name: "山田" });
      }
      const scope = entry === "名片" ? document.querySelector<HTMLElement>(".pw-artist-hero")! : cards;
      trigger = await within(scope).findByRole("button", { name: "改收进的库，现在收进「参考库」" });
    }
    const lists = () => picker.mock.calls.filter(([props]) => props.label === "收进哪个图库" && props.items.length);
    expect(lists()).toHaveLength(0);
    fireEvent.click(trigger);
    const menu = await screen.findByRole("listbox", { name: "收进哪个图库" });
    expect(
      lists()
        .at(-1)?.[0]
        .items.map((item) => item.label),
    ).toEqual(["参考库", "pixiv", "新建图库…"]);
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(document.activeElement).toBe(trigger);
  } finally {
    picker.mockRestore();
  }
});

it("同一窗口内逐像素滚动不重画卡片，视口下沿跨行就补上下一行", async () => {
  const { index, height, at } = await listAt16();
  Object.defineProperty(index, "clientHeight", { value: 4 * height - 20 });
  act(() => resize(index));
  const card = vi.spyOn(cards, "ArtistDirectoryCard");
  try {
    for (const delta of [1, 10, 20]) {
      index.scrollTop = 16 * height + delta;
      fireEvent.scroll(index);
    }
    expect(card).not.toHaveBeenCalled();
    expect(at(23)).toBeUndefined();
    index.scrollTop++;
    fireEvent.scroll(index);
    expect(at(23)).toBeTruthy();
  } finally {
    card.mockRestore();
  }
});

it("搜索两百位画师只挂载窗口内的卡片，滚动后替换窗口", async () => {
  const artists = Array.from({ length: 200 }, (_, i) => ({
    userId: String(i),
    name: `name-${i}`,
    avatar: null,
    followed: false,
    works: [],
  }));
  fake.on("subscription_search_artists", { artists, next: null });
  renderHome();
  fireEvent.click(place("搜索.*"));
  fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "name" } });
  fireEvent.keyDown(input, { key: "Enter" });
  const first = await screen.findByText("name-0");
  const scroller = first.closest<HTMLElement>(".pw-results")!;
  expect(scroller.querySelectorAll(".pw-dir-card")).toHaveLength(24);
  scroller.scrollTop = 4000;
  fireEvent.scroll(scroller);
  expect(first.isConnected).toBe(false);
  const target = within(scroller).getAllByRole("button", { name: /^name-/ })[7];
  fireEvent.click(target);
  await waitFor(() => expect(scroller.closest("[data-away]")).toBeTruthy());
  scroller.scrollTop = 0;
  fireEvent.click(place("返回搜索"));
  expect(document.activeElement).toBe(target);
  expect(scroller.scrollTop).toBe(4000);
  expect(fake.calls("subscription_search_artists")).toHaveLength(1);
});
