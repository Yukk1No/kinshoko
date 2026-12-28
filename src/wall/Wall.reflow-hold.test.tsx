// #157：拖动详情面板边缘时图片墙的宽度逐帧变化（开合改走 settle，见 Wall.settle.test）。宽度稳定前不重排，稳定后只重排一次，
// 起一组位移动画，视口顶部的图不跳走；减少动态效果时直接到最终布局。
import { afterEach, beforeEach, expect, it, type MockInstance, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { type FakeAnimation, resize as report, setMedia } from "../test/platform";
import { workspacePage } from "../test/workspacePage";
import { Wall } from "./Wall";
import { fakeBackend } from "../test/backend";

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

async function setup() {
  const view = render(<Wall {...props} />);
  await screen.findAllByRole("img");
  const wall = document.querySelector<HTMLElement>(".wall")!;
  wall.scrollTop = 2000;
  fireEvent.scroll(wall);
  motions = [];
  const hold = (holdReflow: boolean) => view.rerender(<Wall {...props} holdReflow={holdReflow} />);
  return { wall, hold };
}

/** 面板宽度过渡的一帧：容器变窄，ResizeObserver 报告一次。 */
const resize = (next: number) =>
  act(() => {
    width = next;
    report(document.querySelector(".wall")!);
  });
const placement = () =>
  [...document.querySelectorAll<HTMLElement>(".wall .card")].map((node) =>
    [node.dataset.id, node.style.left, node.style.top, node.style.width].join(" "),
  );

it("宽度未稳定时连续变化不重排，稳定后只重排一次", async () => {
  const { hold } = await setup();
  const before = placement();
  hold(true);
  for (const next of [980, 940, 870, 790, 720, 680]) resize(next);
  expect(placement()).toEqual(before);
  hold(false);
  const after = placement();
  expect(after).not.toEqual(before);
  // 稳定之后再报告同一宽度，不再重排。
  resize(680);
  expect(placement()).toEqual(after);
});

it("一次开合只起一组位移动画，没有被打断后重来的动画", async () => {
  const { hold } = await setup();
  hold(true);
  for (const next of [960, 880, 760, 680]) resize(next);
  expect(motions).toEqual([]);
  hold(false);
  const ids = motions.map((motion) => motion.id);
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size).toBe(ids.length);
  // 稳定后的那次报告不再重排，已起的动画也不被取消。
  resize(680);
  expect(motions.length).toBe(ids.length);
  expect(motions.every((motion) => motion.cancel.mock.calls.length === 0)).toBe(true);
});

it("重排前后视口顶部的那张图不跳走", async () => {
  const { wall, hold } = await setup();
  const box = (node: HTMLElement) => ({
    top: parseFloat(node.style.top),
    bottom: parseFloat(node.style.top) + parseFloat(node.style.height),
  });
  const top = [...document.querySelectorAll<HTMLElement>(".wall .card")]
    .filter((node) => box(node).bottom > wall.scrollTop)
    .sort((a, b) => box(a).top - box(b).top)[0];
  const offset = box(top).top - wall.scrollTop,
    cardWidth = top.style.width;
  hold(true);
  for (const next of [900, 760, 680]) resize(next);
  hold(false);
  const moved = document.querySelector<HTMLElement>(`.card[data-id="${top.dataset.id}"]`)!;
  expect(moved.style.width).not.toBe(cardWidth);
  expect(box(moved).top - wall.scrollTop).toBeCloseTo(offset, 0);
});

it("减少动态效果时没有动画，直接到最终布局", async () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  const { hold } = await setup();
  const before = placement();
  hold(true);
  for (const next of [900, 760, 680]) resize(next);
  hold(false);
  expect(placement()).not.toEqual(before);
  expect(motions).toEqual([]);
});

it("在面板过渡中途重建的图片墙仍按当前宽度先排出来", async () => {
  const normal = render(<Wall {...props} />);
  await screen.findAllByRole("img");
  const expected = placement();
  normal.unmount();
  render(<Wall {...props} holdReflow />);
  await screen.findAllByRole("img");
  expect(placement()).toEqual(expected);
});

// #179：单击卡片会展开详情侧栏。重排落在双击间隔内时第二下会点偏，所以过渡结束后还要等双击间隔过去才重排。
it("单击卡片后在双击间隔内不重排；间隔过后、过渡也结束时只重排一次", async () => {
  const { hold } = await setup();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const before = placement();
    const first = document.querySelector<HTMLElement>(".wall .card")!;
    fireEvent.pointerDown(first, { button: 0, clientX: 40, clientY: 40 });
    fireEvent.click(first, { clientX: 40, clientY: 40 });
    hold(true);
    for (const next of [940, 790, 680]) resize(next);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    // 过渡先结束：仍在双击间隔里，不重排。
    hold(false);
    expect(placement()).toEqual(before);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(placement()).toEqual(before);
    motions = [];
    act(() => {
      vi.advanceTimersByTime(60);
    });
    const after = placement();
    expect(after).not.toEqual(before);
    const ids = motions.map((motion) => motion.id);
    expect(new Set(ids).size).toBe(ids.length);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    resize(680);
    expect(placement()).toEqual(after);
  } finally {
    vi.useRealTimers();
  }
});

it("双击间隔先过去、过渡后结束：过渡结束时重排一次", async () => {
  const { hold } = await setup();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const before = placement();
    const first = document.querySelector<HTMLElement>(".wall .card")!;
    fireEvent.pointerDown(first, { button: 0, clientX: 40, clientY: 40 });
    fireEvent.click(first, { clientX: 40, clientY: 40 });
    hold(true);
    resize(800);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(placement()).toEqual(before);
    hold(false);
    expect(placement()).not.toEqual(before);
  } finally {
    vi.useRealTimers();
  }
});
