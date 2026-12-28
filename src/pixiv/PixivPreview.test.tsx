import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { status } from "../subscriptions/subscriptions.fixtures";
import { acceptSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { pixelsOf, stubOffscreenImages } from "../test/offscreenImage";
import { PixivHome } from "./PixivHome";
import { homeBackend, work } from "./PixivHome.fixtures";
import { WallActiveContext } from "./PixivInspector";
import { PixivWall } from "./PixivWall";

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const image = (card: HTMLElement) => card.querySelector("img")!;
const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it("推荐墙先读失败，详情单独读到同一张预览并取色，卡片可以重新加载", async () => {
  homeBackend();
  const images = stubOffscreenImages(pixelsOf([[56, 72, 106], 100]));
  render(<PixivHome safe={false} />);
  const places = await screen.findByRole("toolbar", { name: "订阅去处" });
  fireEvent.click(within(places).getByRole("button", { name: "推荐" }));
  const card = await screen.findByRole("option", { name: "作品50，画师" });
  const first = image(card);
  fireEvent.error(first);
  fireEvent.click(card);
  fireEvent.keyDown(document.body, { key: "i" });
  expect(images.asked[0].src).toBe(first.src);
  await images.load(0);
  expect(screen.getByRole("button", { name: "复制 #38486A" })).toBeTruthy();
  expect(card.getAttribute("aria-selected")).toBe("true");
  expect(card.querySelector(".pw-card-error")).toBeTruthy();
  const next = image(card);
  expect(next).not.toBe(first);
  expect(next.src).toBe(first.src);
  fireEvent.load(next);
  expect(card.hasAttribute("aria-description")).toBe(false);
  expect(card.querySelector(".pw-card-error")).toBeNull();
});

const wall = (item = work("1"), active = true) => (
  <WallActiveContext value={active}>
    <PixivWall safe={false} sections={[{ key: "rec", works: [item, work("2")] }]} />
  </WallActiveContext>
);
const target = () => screen.getByRole("option", { name: "作品1，画师" });

it("协议已处理瞬断，失败后不盲刷，点击只重读这一张且保留选择和遮盖", () => {
  vi.useFakeTimers();
  render(wall());
  const card = target();
  const other = screen.getByRole("option", { name: "作品2，画师" });
  const healthy = image(other);
  const first = image(card);
  fireEvent.error(first);
  tick(60000);
  expect(image(card)).toBe(first);
  fireEvent.click(card);
  expect(target()).toBe(card);
  expect(image(card)).not.toBe(first);
  expect(card.querySelector(".pw-card-error")).toBeTruthy();
  expect(card.getAttribute("aria-selected")).toBe("true");
  fireEvent.load(image(card));
  fireEvent.error(first);
  expect(card.hasAttribute("aria-description")).toBe(false);
  expect(image(other)).toBe(healthy);
});

it("网络恢复时只唤醒失败预览，重读完成前不会叠加", () => {
  render(wall());
  const card = target();
  const first = image(card);
  fireEvent.error(first);
  fireEvent(window, new Event("online"));
  const next = image(card);
  expect(next).not.toBe(first);
  fireEvent(window, new Event("online"));
  fireEvent.click(card);
  expect(image(card)).toBe(next);
});

it("后台保留的墙先停下，回来再试；换地址时不沿用旧失败或定时器", () => {
  vi.useFakeTimers();
  const view = render(wall());
  const card = target();
  const first = image(card);
  fireEvent.error(first);
  view.rerender(wall(work("1"), false));
  fireEvent(window, new Event("online"));
  tick(10000);
  expect(image(card)).toBe(first);
  view.rerender(wall());
  tick(1000);
  const second = image(card);
  expect(second).not.toBe(first);
  fireEvent.error(second);
  view.rerender(wall(work("1", { pages: work("new").pages })));
  const changed = image(target());
  expect(changed.src).toContain("new_p0");
  expect(changed).not.toBe(second);
  fireEvent.error(second);
  tick(10000);
  expect(image(target())).toBe(changed);
  expect(target().hasAttribute("aria-description")).toBe(false);
});

it("详情随后成功读图只唤醒同地址的失败预览", async () => {
  homeBackend();
  const images = stubOffscreenImages(pixelsOf([[56, 72, 106], 100]));
  render(<PixivHome safe={false} />);
  const card = await screen.findByRole("option", { name: "作品1，画师" });
  fireEvent.click(card);
  fireEvent.keyDown(document.body, { key: "i" });
  expect(images.asked[0].src).toBe(image(card).src);
  const other = screen.getByRole("option", { name: "作品2，画师" });
  vi.useFakeTimers();
  fireEvent.error(image(card));
  fireEvent.error(image(other));
  tick(60000);
  const failed = image(card);
  const unrelated = image(other);
  await images.load(0);
  expect(image(other)).toBe(unrelated);
  expect(image(card)).not.toBe(failed);
  expect(image(card).src).toBe(failed.src);
  fireEvent.load(image(card));
  expect(card.querySelector(".pw-card-error")).toBeNull();
});

it("限流通知晚到也会推迟重读，关闭订阅后取消待办", () => {
  vi.useFakeTimers();
  homeBackend();
  render(wall());
  const card = target();
  const first = image(card);
  fireEvent.error(first);
  act(() => acceptSubscriptionStatus(status({ backoffUntil: Date.now() + 15000 })));
  fireEvent(window, new Event("online"));
  tick(14999);
  expect(image(card)).toBe(first);
  tick(1);
  expect(image(card)).not.toBe(first);
  const second = image(card);
  fireEvent.error(second);
  act(() => acceptSubscriptionStatus(status({ enabled: false })));
  tick(60000);
  expect(image(card)).toBe(second);
});
