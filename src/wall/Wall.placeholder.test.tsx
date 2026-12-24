import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { Wall } from "./Wall";
import { type CardSeed, workspaceCard, workspacePage } from "../test/workspacePage";
import { fakeBackend } from "../test/backend";
import { resetStartupGate, startupWallPage, useStartupGate } from "../startupGate";

// #110：缩略图到达前先显示随浏览页带回的占位图，缩略图到达后淡入并盖住它。
const PLACEHOLDER = "data:image/webp;base64,UklGRg==";

let cards: CardSeed[];
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  cards = [];
  fakeBackend.typed({ workspace_browse: () => workspacePage(cards) });
});
afterEach(() => {
  resetStartupGate();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const wall = (safeMode = false, reactStrictMode = false) =>
  render(
    <Wall
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={0}
      safeMode={safeMode}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
    />,
    { reactStrictMode },
  );
const card = (id: string) => document.querySelector<HTMLElement>(`.card[data-id="${id}"]`)!;
const placeholderOf = (id: string) => card(id).querySelector<HTMLElement>(".card-placeholder");

it("缩略图到达前显示同色调的占位图，到达后缩略图淡入", async () => {
  cards = [{ id: "a", width: 100, height: 50, placeholder: PLACEHOLDER, adult: false }];
  wall();
  const [thumbnail] = await screen.findAllByRole("img");
  expect(placeholderOf("a")?.style.backgroundImage).toContain(PLACEHOLDER);
  expect(thumbnail.dataset.loaded).toBeUndefined();

  fireEvent.load(thumbnail);
  expect(thumbnail.dataset.loaded).toBe("fade");
});

it("还没有占位图的卡片只留中性底色", async () => {
  cards = [{ id: "a", width: 100, height: 50, adult: false }];
  wall();
  await screen.findAllByRole("img");
  expect(placeholderOf("a")).toBeNull();
});

it("StrictMode 重放 ref 后，尚未加载的缩略图仍保留地址", async () => {
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
  cards = [{ id: "a", width: 100, height: 50, placeholder: PLACEHOLDER, adult: false }];
  wall(false, true);
  const [thumbnail] = await screen.findAllByRole("img");
  expect(thumbnail.getAttribute("src")).toContain("L1/a/");
  expect(thumbnail.dataset.loaded).toBeUndefined();
});

it("遮蔽中的成人内容卡片不显示占位色彩", async () => {
  cards = [
    { id: "a", width: 100, height: 50, placeholder: PLACEHOLDER, adult: true },
    { id: "b", width: 100, height: 50, placeholder: PLACEHOLDER, adult: false },
  ];
  wall(true);
  await screen.findAllByRole("img");
  expect(card("a").dataset.veiled).toBe("true");
  expect(placeholderOf("a")).toBeNull();
  expect(placeholderOf("b")).not.toBeNull();
});

it("卡片卸载时缩略图还没到就撤掉地址，浏览器放弃这次请求；已到的不动（#123）", async () => {
  cards = [
    { id: "a", width: 100, height: 50, adult: false },
    { id: "b", width: 100, height: 50, adult: false },
  ];
  const view = wall();
  const [pending, arrived] = (await screen.findAllByRole("img")) as HTMLImageElement[];
  Object.defineProperty(pending, "complete", { configurable: true, value: false });
  Object.defineProperty(arrived, "complete", { configurable: true, value: true });
  expect(pending.getAttribute("src")).toContain("L1/a/");
  view.unmount();
  await Promise.resolve();
  expect(pending.hasAttribute("src")).toBe(false);
  expect(arrived.getAttribute("src")).toContain("L1/b/");
});

/** 首屏要等 `count` 张缩略图的启动加载页。 */
function startup(count: number) {
  vi.spyOn(performance, "now").mockReturnValue(0);
  resetStartupGate();
  const { result } = renderHook(() => useStartupGate());
  act(() => startupWallPage(count));
  return result;
}

it("缩略图读不出来：这张卡片写明无法显示，读屏也读得到；好的卡片不带这一层，同一张只算一次启动进度", async () => {
  const gate = startup(3);
  cards = ["a", "b", "c"].map((id) => ({ id, width: 100, height: 50, placeholder: PLACEHOLDER, adult: false }));
  wall();
  const [first, second, third] = await screen.findAllByRole("img");
  expect(document.querySelector(".card-error")).toBeNull();

  fireEvent.error(first);
  expect(screen.getByRole("option", { name: "参考图 无法显示图片" })).toBe(card("a"));
  expect(document.querySelectorAll(".card-error")).toHaveLength(1);

  // 换档位后又读到了：恢复成图片，启动进度不再加一次。
  fireEvent.load(first);
  expect(card("a").querySelector(".card-error")).toBeNull();
  expect(first.dataset.loaded).toBe("fade");
  fireEvent.load(second);
  expect(gate.current.released).toBe(false);

  fireEvent.error(third);
  expect(gate.current.released).toBe(true);
});

it("已显示过的图换档位失败：不留下破图，也写明无法显示", async () => {
  cards = [{ id: "a", width: 100, height: 50, placeholder: PLACEHOLDER, adult: false }];
  wall();
  const [img] = await screen.findAllByRole("img");
  fireEvent.load(img);
  fireEvent.error(img);
  expect(img.dataset.loaded).toBeUndefined();
  expect(card("a").querySelector(".card-error")).not.toBeNull();
});

it("遮蔽中的卡片读不出来时不写字，占位色彩也不露", async () => {
  cards = [{ id: "a", width: 100, height: 50, placeholder: PLACEHOLDER, adult: true }];
  wall(true);
  const [img] = await screen.findAllByRole("img");
  fireEvent.error(img);
  expect(card("a").dataset.veiled).toBe("true");
  expect(card("a").querySelector(".card-error")).toBeNull();
  expect(placeholderOf("a")).toBeNull();
});

it("一摞下面几层读不出来：留着占位图、不写字，也不算启动进度；封面读不出来照样写明", async () => {
  const gate = startup(1);
  const pages = ["p0", "p1"].map((id) => ({
    ...workspaceCard({ id, width: 100, height: 120 }),
    placeholder: PLACEHOLDER,
  }));
  fakeBackend.typed({
    workspace_browse: () => ({
      ...workspacePage([]),
      cards: [{ ...pages[0], set: { key: "pixiv:9", pages } }],
      total: 1,
      images: 2,
    }),
  });
  wall();
  await screen.findAllByRole("option");
  const sheet = card("p0").querySelector<HTMLElement>(".stack-sheet")!;
  fireEvent.error(sheet.querySelector("img")!);
  expect(sheet.querySelector(".card-placeholder")).not.toBeNull();
  expect(document.querySelector(".card-error")).toBeNull();
  expect(gate.current.released).toBe(false);

  const cover = card("p0").querySelector<HTMLElement>(".stack-cover")!;
  fireEvent.error(cover.querySelector("img")!);
  expect(cover.querySelector(".card-error")?.textContent).toBe("无法显示图片");
  expect(gate.current.released).toBe(true);
});
