import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { animate } from "motion/react";
import { inspectWork } from "../test/pixiv";
import { fake, homeElement, place, renderHome } from "./PixivSubscribe.fixtures";

vi.mock("motion/react", async (actual) => {
  const motion = await actual<typeof import("motion/react")>();
  return { ...motion, animate: vi.fn(motion.animate) };
});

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

it("逐帧跟随名片滚动和迟到的名字，稳定样式不重读，补拍前不写布局", async () => {
  layout();
  renderHome();
  const cards = await openIndex();
  const animations = vi.mocked(animate).mockClear();
  fireEvent.click(within(cardOf(cards, "山田")).getByText("山田"));
  const paper = plate()!;
  const name = paper.querySelector(".pw-flight-name")!;
  const hero = document.querySelector<HTMLElement>(".pw-artist-hero")!;
  const heading = hero.querySelector(".pw-artist-hero-name")!;
  const calls: unknown[][] = animations.mock.calls;
  const { onUpdate } = calls.find(([from, to]) => from === 0 && to === 1)![2] as {
    onUpdate: (q: number) => void;
  };
  const styles = vi.spyOn(window, "getComputedStyle");
  const original = name.firstChild;
  onUpdate(0.5);
  expect.soft(name.firstChild).toBe(original);
  expect(paper.style.transform).toBe("translate(158px, 130px)");
  hero.getBoundingClientRect = () => new DOMRect(16, 20, 900, 68);
  heading.textContent = "山田 新";
  onUpdate(0.5);
  expect(paper.style.transform).toBe("translate(158px, 110px)");
  expect(name.textContent).toBe("山田 新");
  expect.soft(styles.mock.calls.length).toBe(0);

  const before = paper.style.width;
  const widths: string[] = [];
  Object.defineProperty(hero, "offsetWidth", {
    configurable: true,
    get: () => {
      widths.push(paper.style.width);
      return 900;
    },
  });
  onUpdate(0.8);
  expect(paper.style.width).not.toBe(before);
  expect(widths).toEqual([before]);
  expect(paper.querySelector(".pw-artist-hero[data-face]")).toBeTruthy();
});

it("安全模式变化当场移除飞行副本和两端的隐藏标记", async () => {
  layout();
  const view = renderHome();
  const card = cardOf(await openIndex(), "山田");
  fireEvent.click(within(card).getByText("山田"));
  const hero = document.querySelector<HTMLElement>(".pw-artist-hero")!;
  expect(plate()).toBeTruthy();
  view.rerender(homeElement(true));
  expect(plate()).toBeNull();
  expect(card.dataset.flying).toBeUndefined();
  expect(hero.dataset.flying).toBeUndefined();
});

it("卡片不在眼前时不飞", async () => {
  renderHome();
  const cards = await openIndex();
  fireEvent.click(within(cardOf(cards, "山田")).getByText("山田"));
  expect(plate()).toBeNull();
});
