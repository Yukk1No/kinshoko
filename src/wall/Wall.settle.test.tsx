// 侧栏直接改变墙宽、整面平移。详情面板按开合终点重排一次，单独开合时卡片跟着面板的节奏移动。
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { type FakeAnimation, resize as report, setMedia } from "../test/platform";
import { workspacePage } from "../test/workspacePage";
import { Wall } from "./Wall";
import type { PanelSlide } from "../shell/usePanelSlide";
import { fakeBackend } from "../test/backend";
import { flushSync } from "react-dom";

// 数 ResizeObserver 回调里同步提交了几次：照常提交，只记次数。
vi.mock("react-dom", async (original) => {
  const actual = await original<typeof import("react-dom")>();
  return { ...actual, flushSync: vi.fn(actual.flushSync) };
});

let width: number;
let motions: { id: string; cancel: MockInstance; animation: FakeAnimation }[];

beforeEach(() => {
  width = 1000;
  motions = [];
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  // jsdom 不排版：卡片按自己的内联位置（减去墙的滚动）给矩形，墙占满视口。
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("card")) {
      const s = this.style,
        top = this.closest<HTMLElement>(".wall")?.scrollTop ?? 0;
      return new DOMRect(parseFloat(s.left), parseFloat(s.top) - top, parseFloat(s.width), parseFloat(s.height));
    }
    return new DOMRect(0, 0, width, 800);
  });
  // 用共用的假动画，另外记下每张卡片与角上标记起的那一个。
  const animate = HTMLElement.prototype.animate;
  vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: HTMLElement, ...args) {
    const animation = animate.apply(this, args) as unknown as FakeAnimation;
    // 角上的标记跟着卡片各起一个，按“卡片 角名”分开记。
    const item = this.closest(".k-marks")?.previousElementSibling ?? this;
    const id = [item.getAttribute("data-id"), this.dataset.wallBadge].filter(Boolean).join(" ");
    motions.push({ id, cancel: vi.spyOn(animation, "cancel"), animation });
    return animation as unknown as Animation;
  });
  mockConvertFileSrc("windows");
  fakeBackend.typed({
    workspace_browse: () =>
      workspacePage(Array.from({ length: 300 }, (_, i) => ({ id: String(i), width: 100, height: 100 + (i % 7) * 30 }))),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const props = {
  workspaceScope: { kind: "all" as const },
  scope: { kind: "all" as const },
  reloadKey: 0,
  selected: new Set<string>(),
  onSelectionChange: () => {},
  onOpenImage: () => {},
  viewerOpen: false,
};

async function setup(inset = 0) {
  const view = render(<Wall {...props} inset={inset} />);
  await screen.findAllByRole("img");
  const wall = document.querySelector<HTMLElement>(".wall")!;
  wall.scrollTop = 2000;
  fireEvent.scroll(wall);
  motions = [];
  const slide = (settle: PanelSlide | null, holdReflow = false, nextInset = inset) =>
    view.rerender(<Wall {...props} settle={settle} holdReflow={holdReflow} inset={nextInset} />);
  return { wall, slide };
}

/** 面板宽度过渡的一帧：容器变宽，ResizeObserver 报告一次。 */
const resize = (next: number) =>
  act(() => {
    width = next;
    report(document.querySelector(".wall")!);
  });
const placement = () =>
  [...document.querySelectorAll<HTMLElement>(".wall .card")].map((node) =>
    [node.dataset.id, node.style.left, node.style.top, node.style.width].join(" "),
  );
const easing = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const panel = (by: number, duration = 260, startTime = 1234): PanelSlide => {
  const motion = document.createElement("aside").animate([], { duration, easing });
  motion.startTime = startTime;
  return { by, motion };
};
const collapse = panel(256);

it("面板一开始滑就按终点宽度重排，进行中与结束时都不再排", async () => {
  const { slide } = await setup();
  const before = placement();
  slide(collapse);
  const settled = placement();
  expect(settled).not.toEqual(before);
  for (const next of [1040, 1120, 1200, 1256]) resize(next);
  expect(placement()).toEqual(settled);
  slide(null);
  expect(placement()).toEqual(settled);
});

it("主区整体滑动时卡片直接就位，不从旧列飞过相邻图片，中途反向也一样", async () => {
  const { slide } = await setup(256);
  const before = placement();
  const change = (inset: number) => slide(null, false, inset);
  change(0);
  // 侧栏让出了多少空间已知，第一轮渲染就用上，不等浏览器报告宽度才再排一次。
  const wide = placement();
  expect(wide).not.toEqual(before);
  resize(1256);
  expect(placement()).toEqual(wide);
  change(256);
  expect(placement()).toEqual(before);
  resize(1000);
  expect(placement()).toEqual(before);
  expect(motions).toHaveLength(0);
});

it("读到长图墙深处再换列，原来正在看的图片不被卸下重建", async () => {
  const { wall, slide } = await setup(256);
  wall.scrollTop = 9500;
  fireEvent.scroll(wall);
  const visible = [...wall.querySelectorAll<HTMLElement>("[data-wall-item]")].filter(
    (node) => node.getBoundingClientRect().top >= 0 && node.getBoundingClientRect().bottom <= 800,
  );
  expect(visible.length).toBeGreaterThan(0);
  width = 1256;
  slide(null, false, 0);
  resize(width);
  for (const card of visible) expect(wall.contains(card)).toBe(true);
});

it("为保留阅读位置而改的滚动值不进入手动滚动状态", async () => {
  const { wall, slide } = await setup(256);
  await waitFor(() => expect(wall.dataset.scrolling).toBeUndefined());
  const top = wall.scrollTop;
  slide(null, false, 0);
  expect(wall.scrollTop).not.toBe(top);
  fireEvent.scroll(wall);
  expect(wall.dataset.scrolling).toBeUndefined();
  wall.scrollTop += 60;
  fireEvent.scroll(wall);
  expect(wall.dataset.scrolling).toBeDefined();
});

it("侧栏到位后，下一次窗口改宽仍按普通节奏排图", async () => {
  const { slide } = await setup(256);
  slide(null, false, 0);
  resize(1256);
  expect(motions).toEqual([]);
  resize(900);
  expect(motions.length).toBeGreaterThan(0);
});

it("拖动详情时侧栏被挤窄也不提前重排，松手时只有整面墙移动", async () => {
  const { slide } = await setup(256);
  const before = placement();
  slide(null, true, 220);
  resize(950);
  expect(placement()).toEqual(before);
  slide(null, false, 220);
  expect(placement()).not.toEqual(before);
  expect(motions).toEqual([]);
});

it("卡片的位移动画用面板过渡的时长、缓动与起点", async () => {
  const { slide } = await setup();
  slide(collapse);
  expect(motions.length).toBeGreaterThan(0);
  for (const motion of motions) {
    expect(motion.animation.effect.getTiming()).toMatchObject({
      duration: 260,
      easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    });
    expect(motion.animation.startTime).toBe(1234);
  }
  // 之后与面板无关的重排回到平常的节奏。
  slide(null);
  motions = [];
  resize(900);
  expect(motions.length).toBeGreaterThan(0);
  expect(
    motions.every(
      (motion) => motion.animation.effect.getTiming().duration === 200 && motion.animation.startTime === null,
    ),
  ).toBe(true);
});

it("结束时宽度与终点不符，按实际宽度再排一次", async () => {
  const { slide } = await setup();
  slide(collapse);
  const settled = placement();
  resize(1180);
  slide(null);
  expect(placement()).not.toEqual(settled);
});

const expand = panel(-320);

it("详情面板打开（墙变窄）：一开始就按终点宽度排，进行中与结束时都不再排", async () => {
  const { slide } = await setup();
  const before = placement();
  slide(expand);
  const settled = placement();
  expect(settled).not.toEqual(before);
  const ids = motions.map((motion) => motion.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const next of [960, 880, 760, 680]) resize(next);
  expect(placement()).toEqual(settled);
  slide(null);
  expect(placement()).toEqual(settled);
  // 整个开合只起了开始那一组卡片动画。
  expect(motions.map((motion) => motion.id)).toEqual(ids);
});

it("中途反向：从当前位置按新过渡排回新的终点，只重排这一次，结束不再补排", async () => {
  const { slide } = await setup();
  const before = placement();
  slide(expand);
  const first = [...motions];
  resize(840);
  motions = [];
  // 面板从 160 退回 0：墙现在 840，终点 1000。
  slide(panel(160, 130, 1300));
  expect(placement()).toEqual(before);
  expect(first.every((motion) => motion.cancel.mock.calls.length === 1)).toBe(true);
  expect(motions.length).toBeGreaterThan(0);
  expect(
    motions.every(
      (motion) => motion.animation.effect.getTiming().duration === 130 && motion.animation.startTime === 1300,
    ),
  ).toBe(true);
  const back = motions.length;
  for (const next of [900, 960, 1000]) resize(next);
  slide(null);
  expect(placement()).toEqual(before);
  expect(motions.length).toBe(back);
});

it("左右同时让位时按合计宽度排一次，不测卡片、不起单图动画", async () => {
  const { slide } = await setup(256);
  const before = placement();
  const read = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
  read.mockClear();
  width = 1256;
  slide(expand, false, 0);
  const settled = placement();
  expect(settled).not.toEqual(before);
  for (const next of [1160, 1020, 936]) resize(next);
  slide(null, false, 0);
  expect(placement()).toEqual(settled);
  expect(read.mock.contexts.some((node) => (node as HTMLElement).hasAttribute("data-wall-item"))).toBe(false);
  expect(motions).toEqual([]);
});

it("侧栏还在滑时打开详情，等墙停下才恢复单图动画", async () => {
  const { wall, slide } = await setup(256);
  width = 1256;
  slide(null, false, 0);
  const moving = Object.assign(wall.animate([], { duration: 260 }), { transitionProperty: "translate" });
  motions = [];
  slide(expand, false, 0);
  expect(motions).toHaveLength(0);
  moving.finish();
  resize(936);
  slide(null, false, 0);
  resize(1100);
  expect(motions.length).toBeGreaterThan(0);
});

it("详情打开到一半时收起侧栏，按新的终点排并取消旧的卡片动画", async () => {
  const { slide } = await setup(256);
  slide(expand);
  const first = [...motions];
  expect(first.length).toBeGreaterThan(0);
  resize(840);
  slide(expand, false, 0);
  resize(1096);
  const settled = placement();
  expect(first.every((motion) => motion.cancel.mock.calls.length === 1)).toBe(true);
  resize(936);
  slide(null, false, 0);
  expect(placement()).toEqual(settled);
  expect(motions).toHaveLength(first.length);
});

it("面板反向时先加上剩余的亚像素宽度再取整，停下时不补动画", async () => {
  const { wall, slide } = await setup();
  vi.spyOn(wall, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 999.6, 800));
  slide({ ...collapse, by: 100.6 });
  const settled = placement();
  const started = motions.length;
  resize(1100);
  slide(null);
  expect(placement()).toEqual(settled);
  expect(motions).toHaveLength(started);
});

it("拖动面板边缘（holdReflow）期间另一个面板的 slide 不触发重排，松手后等它结束才按实际宽度排一次", async () => {
  const { slide } = await setup();
  const before = placement();
  slide(null, true);
  for (const next of [980, 940, 900]) resize(next);
  // 窄窗口里拖宽详情，侧栏跟着让位产生的过渡。
  slide(expand, true);
  expect(placement()).toEqual(before);
  expect(motions).toEqual([]);
  // 松手时侧栏还在滑：旧的变化量已经不对，不能拿来排。
  slide(expand, false);
  expect(placement()).toEqual(before);
  resize(880);
  expect(placement()).toEqual(before);
  slide(null, false);
  expect(placement()).not.toEqual(before);
});

it("减弱动效：按终点宽度排，没有卡片动画", async () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  const { slide } = await setup();
  const before = placement();
  slide(expand);
  expect(placement()).not.toEqual(before);
  expect(motions).toEqual([]);
});

describe("面板滑动中不做白工（Orca #193）", () => {
  const syncs = () => vi.mocked(flushSync).mock.calls.length;
  const cards = () => [...document.querySelectorAll<HTMLElement>(".wall [data-wall-item]")];

  it("开始滑时第二轮只量开始前量到的卡片，起的动画与原来一样", async () => {
    const { slide } = await setup();
    const mounted = cards().length;
    // 开始前在视口里的卡片（jsdom 里墙占满 0–800）：只有它们有起点。
    const visible = new Set(
      cards().filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.bottom >= 0 && rect.top <= 800;
      }),
    );
    const read = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    read.mockClear();
    slide(expand);
    const cardReads = read.mock.contexts.filter((node) => (node as HTMLElement).dataset.wallItem !== undefined);
    // 开始前量一遍挂着的卡片；第二轮只量有起点的那些，挂着但在视口外的不再量。
    expect(mounted).toBeGreaterThan(visible.size);
    expect(cardReads.length).toBe(mounted + visible.size);
    // 每张起了动画的卡片都在开始前量到的那些里，时长、缓动与起点照旧。
    expect(motions.length).toBeGreaterThan(0);
    for (const motion of motions) {
      const node = document.querySelector<HTMLElement>(`.wall [data-id="${motion.id}"]`);
      if (node?.dataset.wallItem === undefined) continue;
      expect(visible.has(node)).toBe(true);
      expect(motion.animation.effect.getTiming()).toMatchObject({ duration: 260, easing });
      expect(motion.animation.startTime).toBe(1234);
    }
  });

  it("滑动中墙只变宽（高度与滚动不变）的尺寸报告不同步提交；结束后按实际宽度校正", async () => {
    const { wall, slide } = await setup();
    slide(collapse);
    // 按终点排好后锚点改了滚动位置；浏览器在下一次尺寸报告之前派发 scroll，jsdom 不派发，这里补上。
    fireEvent.scroll(wall);
    const settled = placement();
    const before = syncs();
    for (let i = 1; i <= 32; i++) resize(1000 + i * 5);
    expect(syncs()).toBe(before);
    expect(placement()).toEqual(settled);
    // 停在 1160、不是终点 1256：结束时按实际宽度再排。
    slide(null);
    expect(placement()).not.toEqual(settled);
  });

  it("滑动中高度变了照样同步提交（要补挂卡片）", async () => {
    const { slide } = await setup();
    slide(collapse);
    const before = syncs();
    let height = 800;
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => height });
    height = 900;
    resize(1100);
    expect(syncs()).toBe(before + 1);
  });

  it("不在滑动、或在拖动面板边缘（holdReflow）时，每次尺寸报告都同步提交", async () => {
    const { slide } = await setup();
    let before = syncs();
    for (const next of [980, 960]) resize(next);
    expect(syncs()).toBe(before + 2);
    slide(null, true);
    before = syncs();
    for (const next of [940, 920]) resize(next);
    expect(syncs()).toBe(before + 2);
    slide(expand, true);
    before = syncs();
    for (const next of [900, 880]) resize(next);
    expect(syncs()).toBe(before + 2);
  });
});
