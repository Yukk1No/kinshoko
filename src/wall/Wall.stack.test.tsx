import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { useState } from "react";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import { Wall } from "./Wall";
import { ObservedWall } from "./Wall.results.fixtures";
import type { WallProps } from "./wallShared";
import { workspaceCard } from "../test/workspacePage";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import { fakeBackend } from "../test/backend";

// 同一图集叠成一摞，点开原位托盘（#418 第 5 版原型）。
let requests: { stackSets: boolean }[] = [];
/** 第二摞（两页）接在后面；第 2 页往后里成人内容的页。 */
let secondSet = false;
let adultPages = new Set<string>();
/** 第一张图很长：托盘要从它底下开始。 */
let tallFirst = false;
const page = (id: string) =>
  workspaceCard({ id, width: 100, height: tallFirst && id === "a" ? 600 : 120, adult: adultPages.has(id) });
/** 第一摞的页数。 */
let setSize = 3;
function browse(stackSets: boolean): WorkspacePage {
  const set = { key: "pixiv:9", pages: Array.from({ length: setSize }, (_, i) => page(`p${i}`)) };
  const cards = stackSets
    ? [page("a"), { ...page("p0"), set }, page("b")]
    : [page("a"), page("p0"), page("p1"), page("p2"), page("b")];
  if (secondSet && stackSets) cards.push({ ...page("q0"), set: { key: "pixiv:10", pages: [page("q0"), page("q1")] } });
  return {
    cards,
    total: cards.length,
    nextCursor: null,
    status: { revision: "r", libraries: [] },
    ...(stackSets ? { images: 5 } : {}),
  };
}
beforeEach(() => {
  localStorage.clear();
  requests = [];
  secondSet = false;
  tallFirst = false;
  setSize = 3;
  adultPages = new Set();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  fakeBackend.typed({
    workspace_browse: (args) => {
      const query = (args as { query: { stackSets: boolean } }).query;
      requests.push(query);
      return browse(query.stackSets);
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Harness({
  stackSets = true,
  safeMode = false,
  onSelection,
  onOpen,
  onCardCommand,
}: {
  stackSets?: boolean;
  safeMode?: boolean;
  onSelection?: (ids: string[]) => void;
  onOpen?: (id: string) => void;
  onCardCommand?: WallProps["onCardCommand"];
}) {
  const [selected, setSelected] = useState(new Set<string>());
  return (
    <Wall
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={0}
      selected={selected}
      stackSets={stackSets}
      safeMode={safeMode}
      onSelectionChange={(next) => {
        onSelection?.([...next]);
        setSelected(next);
      }}
      onOpenImage={(card) => onOpen?.(card.id)}
      onCardCommand={onCardCommand}
      viewerOpen={false}
    />
  );
}
const card = (id: string) => document.querySelector<HTMLElement>(`.card[data-id="${id}"]`);
const shownIds = () =>
  [...document.querySelectorAll<HTMLElement>(".wall-canvas > .card")].map((node) => node.dataset.id);
const count = () => screen.getByRole("button", { name: "3 张" });
const tray = () => document.querySelector(".wall-tray");

it("开关关着时照原样一张张摊开，不请求叠放", async () => {
  render(<Harness stackSets={false} />);
  await screen.findAllByRole("option");
  expect(requests.every((query) => !query.stackSets)).toBe(true);
  expect(shownIds()).toEqual(["a", "p0", "p1", "p2", "b"]);
  expect(screen.queryByRole("button", { name: "3 张" })).toBeNull();
});

it("一摞占一格：封面下露出后面几页，左上角是张数按钮", async () => {
  render(<Harness />);
  await screen.findAllByRole("option");
  expect(requests.every((query) => query.stackSets)).toBe(true);
  expect(shownIds()).toEqual(["a", "p0", "b"]);
  expect(card("p0")!.querySelectorAll(".stack-sheet")).toHaveLength(2);
  expect(count().textContent).toBe("3");
  expect(tray()).toBeNull();
});

it("张数和来源按钮只拦截自身激活键，整页快捷键继续冒泡", async () => {
  const result = browse(true);
  result.cards[0].sources.push(...workspaceCard({ id: "a", width: 100, height: 120 }, "L2").sources);
  fakeBackend.typed({ workspace_browse: result });
  const keys: string[] = [];
  render(
    <div onKeyDown={(e) => keys.push(e.key)}>
      <Harness />
    </div>,
  );
  const sources = await screen.findByRole("button", { name: "在 2 个图库，查看详情" });
  for (const button of [count(), sources]) {
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.keyDown(button, { key: " " });
    fireEvent.keyDown(button, { key: "f", ctrlKey: true });
    fireEvent.keyDown(button, { key: "S", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(button, { key: "Enter", ctrlKey: true });
    expect(keys.splice(0)).toEqual(["f", "S", "Enter"]);
  }
  expect(tray()).toBeNull();
});

it("点张数在原位打开托盘，各页按页序排进去；托盘里的页不带张数，也不带页码", async () => {
  render(<Harness />);
  await screen.findAllByRole("option");
  const last = () => card("b")!;
  expect(last().getAttribute("aria-posinset")).toBe("3");
  expect(last().getAttribute("aria-setsize")).toBe("3");
  fireEvent.click(count());
  expect(tray()).not.toBeNull();
  expect(shownIds()).toEqual(["a", "p0", "p1", "p2", "b"]);
  expect(last().getAttribute("aria-posinset")).toBe("5");
  expect(last().getAttribute("aria-setsize")).toBe("5");
  expect(card("p0")!.querySelector(".stack-sheet")).toBeNull();
  expect(document.querySelector(".card-count")).toBeNull();
  expect(document.querySelector(".card-page")).toBeNull();
  fireEvent.keyDown(last(), { key: "Escape" });
  expect(last().getAttribute("aria-posinset")).toBe("3");
  expect(last().getAttribute("aria-setsize")).toBe("3");
});

it("单击一摞选中整摞；再单击、双击或回车打开托盘，不进查看器", async () => {
  const onSelection = vi.fn();
  const onOpen = vi.fn();
  render(<Harness onSelection={onSelection} onOpen={onOpen} />);
  await screen.findAllByRole("option");
  fireEvent.click(card("p0")!);
  expect(onSelection).toHaveBeenLastCalledWith(["p0"]);
  fireEvent.click(card("p0")!);
  expect(tray()).not.toBeNull();
  expect(onOpen).not.toHaveBeenCalled();
});

it("keeps every page of a retained collapsed stack in a replacement range", async () => {
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.click(card("p0")!);
  fireEvent.keyDown(card("p0")!, { key: "a", ctrlKey: true });
  fireEvent.click(card("b")!, { shiftKey: true });
  expect(new Set(onSelection.mock.lastCall![0])).toEqual(new Set(["p0", "p1", "p2", "b"]));
});

it("托盘里单击一页只选中这一页，双击打开查看器", async () => {
  const onSelection = vi.fn();
  const onOpen = vi.fn();
  render(<Harness onSelection={onSelection} onOpen={onOpen} />);
  await screen.findAllByRole("option");
  fireEvent.keyDown(card("p0")!, { key: "Enter" });
  fireEvent.click(card("p1")!);
  expect(onSelection).toHaveBeenLastCalledWith(["p1"]);
  fireEvent.keyDown(card("p1")!, { key: "Enter" });
  expect(onOpen).toHaveBeenCalledWith("p1");
});

it("焦点在托盘里时 Ctrl+A 只选中这一摞的全部页", async () => {
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  fireEvent.keyDown(card("p1")!, { key: "a", ctrlKey: true });
  expect(onSelection).toHaveBeenLastCalledWith(["p0", "p1", "p2"]);
});

it("replaces a frozen selection with just the open tray on Ctrl+A", async () => {
  const result = browse(true);
  const cards = [...result.cards, ...Array.from({ length: 200 }, (_, i) => page(String(i)))];
  const fixture = frozenFixture(() => [...cards, page("unloaded")]);
  const backend = fakeBackend.typed({
    ...fixture,
    workspace_browse: ({ query }) =>
      query.cursor
        ? new Promise<WorkspacePage>(() => {})
        : { ...result, cards, images: cards.length + 3, total: cards.length + 1, nextCursor: "later" },
  });
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.keyDown(card("a")!, { key: "a", ctrlKey: true });
  await vi.waitFor(() => expect(onSelection).toHaveBeenCalled());
  fireEvent.click(count());
  fireEvent.keyDown(card("p1")!, { key: "a", ctrlKey: true });
  await vi.waitFor(() => expect(new Set(onSelection.mock.lastCall![0])).toEqual(new Set(["p0", "p1", "p2"])));
  expect(backend.calls("workspace_selection_mutate").at(-1)?.args.mutation).toMatchObject({
    kind: "range",
    anchor: 1,
    target: 1,
    edit: "replace",
  });
});

it("全选后重新选中的图集页，钉图和复制按两张单页处理", async () => {
  setSize = 2;
  const result = browse(true);
  fakeBackend.typed({ workspace_browse: () => ({ ...result, cards: [result.cards[1]], total: 1, images: 2 }) });
  const onCardCommand = vi.fn();
  render(<Harness onCardCommand={onCardCommand} />);
  fireEvent.click(await screen.findByRole("button", { name: "2 张" }));
  fireEvent.keyDown(document.querySelector(".wall-canvas")!, { key: "a", ctrlKey: true });
  fireEvent.keyDown(card("p0")!, { key: "p" });
  fireEvent.click(card("p1")!, { ctrlKey: true });
  fireEvent.click(card("p1")!, { ctrlKey: true });
  fireEvent.keyDown(card("p0")!, { key: "p" });
  fireEvent.keyDown(card("p0")!, { key: "c", ctrlKey: true });
  expect(
    onCardCommand.mock.calls.map(([command, cards]) => [command, cards.map(({ id }: { id: string }) => id)]),
  ).toEqual([
    ["pin", ["p0", "p1"]],
    ["pin", ["p0", "p1"]],
    ["copy", ["p0", "p1"]],
  ]);
});

it("Esc：有选中的页时先取消选择，再按一次关托盘", async () => {
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  fireEvent.click(card("p2")!);
  fireEvent.keyDown(card("p2")!, { key: "Escape" });
  expect(onSelection).toHaveBeenLastCalledWith([]);
  expect(tray()).not.toBeNull();
  fireEvent.keyDown(card("p2")!, { key: "Escape" });
  expect(tray()).toBeNull();
});

it("点托盘以外关托盘：点到别的格子时同时选中那一格；点托盘背景只取消页的选择", async () => {
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  fireEvent.click(card("p1")!);
  fireEvent.click(tray()!);
  expect(onSelection).toHaveBeenLastCalledWith([]);
  expect(tray()).not.toBeNull();
  fireEvent.click(card("b")!);
  expect(tray()).toBeNull();
  expect(onSelection).toHaveBeenLastCalledWith(["b"]);
  fireEvent.click(count());
  await act(async () => {
    fireEvent.click(document.querySelector(".wall")!);
  });
  expect(tray()).toBeNull();
});

it("关托盘时第 2 页往后的选择随之取消，操作不会落在看不见的图上", async () => {
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  fireEvent.click(card("p0")!);
  fireEvent.click(card("p2")!, { ctrlKey: true });
  expect(onSelection).toHaveBeenLastCalledWith(["p0", "p2"]);
  fireEvent.click(card("b")!, { ctrlKey: true });
  expect(tray()).toBeNull();
  expect(onSelection).toHaveBeenLastCalledWith(["p0", "b"]);
});

it("点顶栏也关托盘", async () => {
  render(
    <>
      <header className="topbar">
        <button type="button">导入</button>
      </header>
      <Harness />
    </>,
  );
  await screen.findAllByRole("option");
  fireEvent.click(count());
  fireEvent.pointerDown(screen.getByRole("button", { name: "导入" }));
  expect(tray()).toBeNull();
});

it("顶栏报的是张数，不是格数：一摞里的页都算上", async () => {
  const onTotal = vi.fn();
  render(
    <ObservedWall
      workspaceScope={{ kind: "all" }}
      scope={{ kind: "all" }}
      reloadKey={0}
      selected={new Set()}
      stackSets
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      onTotalChange={onTotal}
    />,
  );
  await screen.findAllByRole("option");
  await vi.waitFor(() => expect(onTotal).toHaveBeenLastCalledWith(5));
});

it("从一个托盘直接点另一摞的张数：旧托盘里第 2 页往后的选择随之取消", async () => {
  secondSet = true;
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  fireEvent.click(card("p1")!);
  expect(onSelection).toHaveBeenLastCalledWith(["p1"]);
  fireEvent.click(screen.getByRole("button", { name: "2 张" }));
  expect(onSelection).toHaveBeenLastCalledWith([]);
  expect(shownIds()).toEqual(["a", "p0", "b", "q0", "q1"]);
});

it("记住的滚动位置落在托盘里的页上时，记成这一摞：下次进来托盘是关着的", async () => {
  // 墙窄到托盘里一行只放得下一页：第 3 页单独成行。
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 260 });
  const { unmount } = render(<Harness />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  const wall = document.querySelector<HTMLElement>(".wall")!;
  expect(parseFloat(card("p2")!.style.top)).toBeGreaterThan(parseFloat(card("p0")!.style.top));
  wall.scrollTop = parseFloat(card("p2")!.style.top) - 4;
  fireEvent.scroll(wall);
  unmount();
  expect(JSON.parse(localStorage.getItem('kinshoko.wall.workspace.{"kind":"all"}')!)).toMatchObject({ id: "p0" });
});

it("安全模式下，一摞里成人内容的页在纸上也遮着，封面不是成人内容也一样", async () => {
  adultPages = new Set(["p1"]);
  render(<Harness safeMode />);
  await screen.findAllByRole("option");
  const sheets = [...card("p0")!.querySelectorAll<HTMLElement>(".stack-sheet")];
  expect(sheets.map((sheet) => sheet.dataset.veiled)).toEqual(["false", "true"]);
});

it("安全模式关着时，托盘里成人内容的页随墙上的图一起放出，不一直遮着", async () => {
  adultPages = new Set(["p1"]);
  render(<Harness />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  await vi.waitFor(() => expect(card("p1")!.dataset.veiled).toBe("false"));
});

it("焦点在托盘里时按 Esc 关托盘，焦点回到这一摞，回车还能再打开", async () => {
  render(<Harness />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  card("p2")!.focus();
  fireEvent.keyDown(card("p2")!, { key: "Escape" });
  expect(tray()).toBeNull();
  expect(document.activeElement).toBe(card("p0"));
  fireEvent.keyDown(card("p0")!, { key: "Enter" });
  expect(tray()).not.toBeNull();
});

it("关托盘时飞回的影子也按安全模式遮：成人内容的页不露图", async () => {
  adultPages = new Set(["p1"]);
  render(<Harness safeMode />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  fireEvent.keyDown(card("p1")!, { key: "Escape" });
  const ghosts = [...document.querySelectorAll<HTMLElement>(".tray-ghost")];
  expect(ghosts.map((ghost) => ghost.dataset.veiled)).toEqual(["false", "true"]);
  expect(ghosts[1].style.backgroundImage).toBe("");
});

it("焦点在页角的勾上时，Esc 与 Ctrl+A 照常落到托盘：先取消页的选择，Ctrl+A 只选这一摞", async () => {
  const onSelection = vi.fn();
  render(<Harness onSelection={onSelection} />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  const check = screen.getByRole("checkbox", { name: "第 2 页" });
  fireEvent.click(check);
  expect(onSelection).toHaveBeenLastCalledWith(["p1"]);
  fireEvent.keyDown(check, { key: "a", ctrlKey: true });
  expect(onSelection).toHaveBeenLastCalledWith(["p0", "p1", "p2"]);
  fireEvent.keyDown(check, { key: "Escape" });
  expect(onSelection).toHaveBeenLastCalledWith([]);
  expect(tray()).not.toBeNull();
});

it("从一个托盘直接换到下一摞：被点的那一摞留在屏幕原处，不按旧托盘里的页去找位置", async () => {
  secondSet = true;
  // 墙窄到一行只放一页：托盘很长，滚到下一摞时视口顶上是旧托盘里的页。
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 260 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 300 });
  render(<Harness />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  const wall = document.querySelector<HTMLElement>(".wall")!;
  wall.scrollTop = parseFloat(card("p2")!.style.top) + 10;
  fireEvent.scroll(wall);
  const before = parseFloat(card("q0")!.style.top) - wall.scrollTop;
  fireEvent.click(screen.getByRole("button", { name: "2 张" }));
  const after = parseFloat(card("q0")!.style.top) - wall.scrollTop;
  expect(Math.abs(after - before)).toBeLessThan(40);
});

it("关着叠放时记下的位置落在一摞的第 2 页往后：打开叠放后回到这一摞", async () => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 260 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 200 });
  localStorage.setItem('kinshoko.wall.workspace.{"kind":"all"}', JSON.stringify({ id: "p2", delta: 0 }));
  render(<Harness />);
  await screen.findAllByRole("option");
  const wall = document.querySelector<HTMLElement>(".wall")!;
  await vi.waitFor(() => expect(wall.scrollTop).toBeCloseTo(parseFloat(card("p0")!.style.top), 0));
  expect(wall.scrollTop).toBeGreaterThan(0);
});

it("滚到托盘深处按 Esc 关托盘：这一摞落在视口里，焦点回到它", async () => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 260 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 200 });
  render(<Harness />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  const wall = document.querySelector<HTMLElement>(".wall")!;
  wall.scrollTop = parseFloat(card("p2")!.style.top) + 10;
  fireEvent.scroll(wall);
  card("p2")!.focus();
  fireEvent.keyDown(card("p2")!, { key: "Escape" });
  expect(tray()).toBeNull();
  const top = parseFloat(card("p0")!.style.top);
  expect(wall.scrollTop).toBeLessThanOrEqual(top);
  expect(document.activeElement).toBe(card("p0"));
});

it("打开托盘时被点的那一摞留在屏幕原处：托盘从更长的一列底下开始，也不会把它挪出视口", async () => {
  tallFirst = true;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 520 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 400 });
  render(<Harness />);
  await screen.findAllByRole("option");
  const wall = document.querySelector<HTMLElement>(".wall")!;
  const before = parseFloat(card("p0")!.style.top) - wall.scrollTop;
  fireEvent.click(count());
  const after = parseFloat(card("p0")!.style.top) - wall.scrollTop;
  expect(Math.abs(after - before)).toBeLessThan(40);
});

it("打开很多页的一摞：只挂载视口附近的页，不为飞出的动画把整摞都挂上", async () => {
  setSize = 40;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 260 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 200 });
  render(<Harness />);
  await screen.findAllByRole("option");
  // 封面量得到大小时才记下各页飞出的起点。
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 120));
  fireEvent.click(screen.getByRole("button", { name: "40 张" }));
  expect(tray()).not.toBeNull();
  expect(document.querySelectorAll(".wall-canvas > .card").length).toBeLessThan(20);
});

it("关托盘批量复用已卸下的缩略图，重新展开后不留影子", async () => {
  render(<Harness />);
  await screen.findAllByRole("option");
  fireEvent.click(count());
  const thumb = card("p1")!.querySelector("img")!;
  fireEvent.load(thumb);
  const host = document.querySelector(".wall-ghosts")!;
  const observer = new MutationObserver(() => {});
  observer.observe(host, { childList: true });
  fireEvent.keyDown(card("p1")!, { key: "Escape" });
  expect(observer.takeRecords()).toHaveLength(1);
  observer.disconnect();
  expect(host.contains(thumb)).toBe(true);
  fireEvent.click(count());
  expect(host.childElementCount).toBe(0);
});

it("托盘时长为零时不留下阻止查看器定位的运动节点", async () => {
  render(<Harness />);
  await screen.findAllByRole("option");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 100, 140));
  fireEvent.click(count());
  expect(card("p1")!.getAnimations()).toHaveLength(0);
});
