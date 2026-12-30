import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { fakeBackend } from "../test/backend";
import { Viewer } from "./Viewer";

const card = { id: "a", width: 1600, height: 1200, thumbnail: "", adult: false };
const NAME = "ref_color_study_0147_p0.jpg";
let originalName = NAME;
let stageWidth = 653;

beforeEach(() => {
  originalName = NAME;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => stageWidth);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1 });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 800));
  mockConvertFileSrc("windows");
  fakeBackend.typed({
    image: (args) => ({
      id: args.imageId,
      originalName,
      width: 1600,
      height: 1200,
      folders: [],
      note: { manual: null, sources: [] },
      collectedAt: 0,
      sourceLinks: [],
      deletedAt: null,
      rating: { imageId: args.imageId, suggested: null, manual: null, effective: null },
      versions: { previous: null, newer: [] },
      taggingFailure: null,
    }),
    pin_reference: null,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Props = Partial<Parameters<typeof Viewer>[0]>;
function show(width: number, props: Props = {}) {
  stageWidth = width;
  render(
    <Viewer
      libraryId="L1"
      card={card}
      position={{ index: 6, total: 1284 }}
      onStep={() => {}}
      onClose={() => {}}
      {...props}
    />,
  );
  return root().querySelector("header")!;
}
const root = () => screen.getByRole("region", { name: "原图查看器" });
const stage = () => root().querySelector<HTMLElement>(".viewer-stage")!;
const percent = () => screen.getByLabelText("缩放比例").textContent;
/** 顶行里从左到右的按钮，不含窗口按钮。 */
const buttons = () =>
  [...root().querySelectorAll<HTMLElement>("header button")]
    .filter((button) => !button.closest(".k-win-ctrls"))
    .map((button) => button.getAttribute("aria-label")!.split("，")[0]);

describe("顶行随宽度收起", () => {
  // 宽度是查看器自己的：窗口 1293 三栏、1080 三栏、640 图片页、1280 双栏。
  it.each([
    [
      653,
      true,
      ["返回图片墙", "上一张", "下一张", "原始像素", "水平翻转", "黑白预览", "钉住整图", "更多工具", "只看画"],
    ],
    [440, true, ["返回图片墙", "上一张", "下一张", "原始像素", "水平翻转", "黑白预览", "更多工具"]],
    [320, false, ["返回图片墙", "上一张", "下一张", "更多工具"]],
    // 变窄时先收翻转与黑白，再收倍率。
    [292, true, ["返回图片墙", "上一张", "下一张", "原始像素", "更多工具"]],
    [104, true, ["上一张", "下一张", "更多工具"]],
    [
      960,
      false,
      [
        "返回图片墙",
        "上一张",
        "下一张",
        "原始像素",
        "水平翻转",
        "黑白预览",
        "钉住整图",
        "框选局部",
        "更多工具",
        "只看画",
        "显示详情",
      ],
    ],
    [
      1200,
      false,
      [
        "返回图片墙",
        "上一张",
        "下一张",
        "缩小",
        "原始像素",
        "放大",
        "水平翻转",
        "黑白预览",
        "钉住整图",
        "框选局部",
        "更多工具",
        "只看画",
        "显示详情",
      ],
    ],
  ])("%i px，详情开着：%s", (width, inspectorOpen, expected) => {
    show(width, { inspectorOpen });
    expect(buttons()).toEqual(expected);
  });

  it("收起的工具都在“更多”里，钉住整图在框选局部前面", async () => {
    show(320);
    fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
    const menu = await screen.findByRole("menu", { name: "更多工具" });
    expect([...menu.querySelectorAll(".k-item-label")].map((label) => label.textContent)).toEqual([
      "水平翻转",
      "黑白预览",
      "钉住整图",
      "框选局部",
      // 四个缩放项收成一行：200% 缩放时窗口只有 400 px 高，全摊开放不下。
      "背景",
      "缩放比例",
      "显示详情",
      "只看画",
    ]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^缩放比例/ }));
    const zoom = await screen.findByRole("menu", { name: /^缩放比例/ });
    expect([...zoom.querySelectorAll(".k-item-label")].map((label) => label.textContent)).toEqual([
      "适应窗口",
      "原始像素",
      "放大",
      "缩小",
    ]);
  });
});

describe("倍率按钮", () => {
  it("一个按钮在适应窗口和原始像素之间切换，手动缩放后先回到适应窗口", () => {
    show(653, { inspectorOpen: true });
    const fitted = percent();
    const toggle = screen.getByRole("button", { name: "原始像素" });
    fireEvent.click(toggle);
    expect(percent()).toBe("100%");
    expect(toggle.getAttribute("aria-label")).toBe("适应窗口");
    expect(toggle.getAttribute("aria-description")).toBe("缩放比例 100%");
    fireEvent.click(toggle);
    expect(percent()).toBe(fitted);
    fireEvent.keyDown(root(), { key: "=" });
    fireEvent.click(screen.getByRole("button", { name: "适应窗口" }));
    expect(percent()).toBe(fitted);
  });

  it("“更多”里放大后菜单不关，可以接着放大", async () => {
    show(653, { inspectorOpen: true });
    const before = Number.parseInt(percent()!, 10);
    fireEvent.click(screen.getByRole("button", { name: "更多工具" }));
    const zoomIn = await screen.findByRole("menuitem", { name: /^放大/ });
    fireEvent.click(zoomIn);
    fireEvent.click(zoomIn);
    expect(zoomIn.isConnected).toBe(true);
    expect(Number.parseInt(percent()!, 10)).toBeGreaterThan(before * 1.5);
  });
});

/** Tauri 的 drag.js（2.12.1）怎么认拖动区：从按下的地方往上，先遇到能点的控件就不拖。 */
function drags(from: Element): boolean {
  for (let el: Element | null = from; el; el = el.parentElement) {
    const attr = el.getAttribute("data-tauri-drag-region");
    const clickable =
      ["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "LABEL", "SUMMARY"].includes(el.tagName) ||
      (el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1") ||
      ["button", "link", "menuitem", "tab", "checkbox", "radio", "switch", "option"].includes(
        el.getAttribute("role") ?? "",
      );
    if (attr === null) {
      if (clickable) return false;
      continue;
    }
    return attr === "deep" || (attr !== "false" && el === from);
  }
  return false;
}

it.each(["a.png", "cat_p3.jpg"])("短文件名 %s 在窄窗中完整显示", async (name) => {
  originalName = name;
  const bar = show(653, { inspectorOpen: true });
  const head = await within(bar).findByText(name);
  expect(head.matches(".viewer-title:not(.sr-only) > .viewer-title-head")).toBe(true);
  expect(bar.querySelector(".viewer-title-tail")).toBeNull();
});

it("长文件名保留完整页码，不把第一个数字和前缀一起省掉", async () => {
  originalName = "ref_color_study_0147_p1002.png";
  const bar = show(653, { inspectorOpen: true });
  const suffix = await within(bar).findByText("_p1002.png");
  expect(bar.querySelector(".viewer-title")!.textContent).toBe(originalName);
  expect(drags(suffix)).toBe(true);
});

it("文件名、空白、序号和组间空隙都能拖动窗口，按钮不能", async () => {
  const bar = show(960);
  const head = await within(bar).findByText("ref_color_study_0147");
  // 文件名放不下时从中间省略，末尾的页码和扩展名留着。
  expect(bar.querySelector(".viewer-title")!.textContent).toBe(NAME);
  expect(head.nextElementSibling!.textContent).toBe("_p0.jpg");
  for (const place of [
    head,
    head.nextElementSibling!,
    bar.querySelector(".viewer-caption")!,
    bar.querySelector("[data-viewer-index]")!,
    bar.querySelector(".viewer-navigation")!,
    ...bar.querySelectorAll(".k-dock-sep"),
    bar,
  ])
    expect(drags(place), place.outerHTML.slice(0, 80)).toBe(true);
  expect(bar.querySelectorAll(".k-dock-sep").length).toBe(2);
  for (const button of bar.querySelectorAll("button")) expect(drags(button), button.outerHTML).toBe(false);
});

describe("停手两秒后", () => {
  const idle = () => {
    fireEvent.pointerMove(stage(), { clientY: 300 });
    act(() => vi.advanceTimersByTime(2000));
    expect(root().hasAttribute("data-idle")).toBe(true);
  };
  /** 手指或笔直接点下去：没有先移动，浏览器在按下前才报告指针进来。 */
  const tap = (target: Element, pointerType = "touch") => {
    fireEvent.pointerEnter(root(), { pointerType });
    fireEvent.pointerOver(target, { pointerType });
    fireEvent.pointerDown(target, { pointerType, button: 0, buttons: 1 });
    fireEvent.pointerUp(target, { pointerType, button: 0 });
    fireEvent.mouseDown(target, { button: 0 });
    fireEvent.mouseUp(target, { button: 0 });
    fireEvent.click(target, { detail: 1 });
  };

  it.each(["touch", "pen"])("用 %s 点到看不见的按钮，第一下只唤回顶行，第二下才执行", (pointerType) => {
    vi.useFakeTimers();
    const step = vi.fn();
    show(653, { inspectorOpen: true, onStep: step });
    const next = screen.getByRole("button", { name: "下一张" });
    idle();
    tap(next, pointerType);
    expect(root().hasAttribute("data-idle")).toBe(false);
    expect(step).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(400));
    tap(next, pointerType);
    expect(step).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("第一下不会打开看不见的“更多”", () => {
    vi.useFakeTimers();
    show(653, { inspectorOpen: true });
    const more = screen.getByRole("button", { name: "更多工具" });
    idle();
    tap(more);
    act(() => vi.advanceTimersByTime(400));
    expect(more.getAttribute("aria-expanded")).not.toBe("true");
    tap(more);
    act(() => vi.advanceTimersByTime(400));
    expect(more.getAttribute("aria-expanded")).toBe("true");
  });

  it("还看得见的黑白标记和窗口按钮，第一下就有效", () => {
    vi.useFakeTimers();
    show(960);
    fireEvent.keyDown(root(), { key: "g" });
    const gray = screen.getByRole("button", { name: /^黑白预览/ });
    const flip = screen.getByRole("button", { name: /^水平翻转/ });
    idle();
    tap(flip);
    expect(flip.getAttribute("aria-pressed")).toBe("false");
    act(() => vi.advanceTimersByTime(400));
    idle();
    tap(gray);
    expect(gray.getAttribute("aria-pressed")).toBe("false");
  });

  it("鼠标移动已经唤回顶行，接着点就执行", () => {
    vi.useFakeTimers();
    const step = vi.fn();
    show(653, { inspectorOpen: true, onStep: step });
    idle();
    const next = screen.getByRole("button", { name: "下一张" });
    fireEvent.pointerMove(next, { pointerType: "mouse" });
    fireEvent.pointerDown(next, { pointerType: "mouse", button: 0, buttons: 1 });
    fireEvent.click(next, { detail: 1 });
    expect(step).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe("只看画时的顶边", () => {
  const hidden = () => root().querySelector("header")!.hasAttribute("inert");
  const focusMode = () => {
    show(960);
    fireEvent.keyDown(root(), { key: "f" });
    expect(hidden()).toBe(true);
  };

  it("碰到最上面 12 px 滑出，离开后收起", () => {
    focusMode();
    fireEvent.pointerMove(stage(), { clientY: 13 });
    expect(hidden()).toBe(true);
    fireEvent.pointerMove(stage(), { clientY: 12 });
    expect(hidden()).toBe(false);
    fireEvent.pointerMove(stage(), { clientY: 200 });
    expect(hidden()).toBe(true);
  });

  it("拖动画面经过顶边时不滑出", () => {
    focusMode();
    fireEvent.pointerDown(stage(), { pointerId: 1, button: 0, buttons: 1, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(stage(), { pointerId: 1, buttons: 1, clientX: 300, clientY: 4 });
    expect(hidden()).toBe(true);
    fireEvent.pointerUp(stage(), { pointerId: 1, clientX: 300, clientY: 4 });
    expect(hidden()).toBe(true);
  });

  it("框选经过顶边，取消后也不突然滑出", () => {
    focusMode();
    fireEvent.pointerDown(stage(), {
      pointerId: 1,
      button: 0,
      buttons: 1,
      shiftKey: true,
      clientX: 300,
      clientY: 300,
    });
    fireEvent.pointerMove(stage(), { pointerId: 1, buttons: 1, clientX: 400, clientY: 4 });
    fireEvent.pointerUp(stage(), { pointerId: 1, clientX: 400, clientY: 4 });
    fireEvent.pointerMove(stage(), { clientX: 400, clientY: 4 });
    fireEvent.keyDown(root(), { key: "Escape" });
    expect(hidden()).toBe(true);
  });

  it("手指在顶边点一下滑出，点画面收起；从别处拖上去不算", () => {
    focusMode();
    const touch = (from: number, to: number) => {
      fireEvent.pointerDown(stage(), { pointerType: "touch", pointerId: 1, button: 0, buttons: 1, clientY: from });
      fireEvent.pointerUp(stage(), { pointerType: "touch", pointerId: 1, clientY: to });
    };
    touch(300, 5);
    expect(hidden()).toBe(true);
    touch(5, 5);
    expect(hidden()).toBe(false);
    touch(300, 300);
    expect(hidden()).toBe(true);
  });
});
