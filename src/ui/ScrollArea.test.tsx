import { act, fireEvent, render } from "@testing-library/react";
import { createRef, type ReactNode, type Ref } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { animations, FakeScrollTimeline, resize, setMedia } from "../test/platform";
import { remeasureScrollbar, ScrollArea } from "./ScrollArea";
import { SCROLLBAR_TIMING } from "./scroll/engine";

/** jsdom 没有排版：给视口一个 100 高的窗口和 `content` 高的内容。 */
function size(el: HTMLElement, content: number, client = 100) {
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => client });
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => content });
}

/** 滑块上那条跟着视口滚动的动画：起点 0，终点是滑块能走的路（轨道 − 长度）。 */
function travel(thumb: HTMLElement | null) {
  const [motion] = animations(thumb!);
  const frames = motion.effect.getKeyframes() as Keyframe[];
  return { motion, from: frames[0].transform, to: frames[frames.length - 1].transform };
}

/** 跑一帧共用循环。 */
const frame = () => act(() => vi.advanceTimersByTime(20));

function setup(content = 1100, props: Partial<Parameters<typeof ScrollArea>[0]> = {}) {
  const viewportRef = createRef<HTMLElement>();
  const view = render(
    <ScrollArea className="frame" {...props}>
      <nav ref={viewportRef} className="list" aria-label="列表">
        <p>行</p>
      </nav>
    </ScrollArea>,
  );
  const viewport = viewportRef.current!;
  size(viewport, content);
  resize(viewport);
  frame();
  const root = view.container.querySelector<HTMLElement>(".k-scroll")!;
  const bar = root.querySelector<HTMLElement>(".k-scrollbar");
  const thumb = root.querySelector<HTMLElement>(".k-scrollbar-thumb");
  return { root, viewport, bar, thumb, unmount: view.unmount };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("滚动区", () => {
  it("滚动的仍是原来的元素：类名、ref、角色与名称都留在它身上，滑块只是外框里的兄弟", () => {
    const { root, viewport, bar } = setup();
    expect(viewport.tagName).toBe("NAV");
    expect(viewport.className).toBe("list");
    expect(viewport.getAttribute("aria-label")).toBe("列表");
    expect(viewport.parentElement).toBe(root);
    expect(root.className).toBe("k-scroll frame");
    expect(bar?.parentElement).toBe(root);
  });

  it("子组件没把视口标记传到自己的根上时，滚动区自己补上：藏起系统滚动条的规则靠它", () => {
    function Dropping({ ref, children }: { ref?: Ref<HTMLDivElement>; children: ReactNode }) {
      return (
        <div ref={ref} className="dropping">
          {children}
        </div>
      );
    }
    const view = render(
      <ScrollArea>
        <Dropping>
          <p>行</p>
        </Dropping>
      </ScrollArea>,
    );
    expect(view.container.querySelector(".dropping")?.hasAttribute("data-k-scroll-viewport")).toBe(true);
  });

  it("滑块读屏看不见，也不能用 Tab 走到", () => {
    const { bar, thumb } = setup();
    expect(bar?.getAttribute("aria-hidden")).toBe("true");
    expect(bar?.tabIndex).toBe(-1);
    expect(thumb?.tabIndex).toBe(-1);
  });

  it("溢出时才挂上滑块；内容不够长时外框没有 data-overflow，命中区整个拿掉", () => {
    expect(setup(1100).root.dataset.overflow).toBe("");
    expect(setup(100).root.dataset.overflow).toBeUndefined();
  });

  it("视口此刻不滚（overflow: hidden，如对话框高度过渡中）时不挂滑块", async () => {
    const { root, viewport } = setup(1100);
    viewport.style.overflowY = "hidden";
    resize(viewport);
    frame();
    expect(root.dataset.overflow).toBeUndefined();
    // 过渡结束时只换回 overflow，尺寸不变：靠视口自己的属性变化重量，不等 ResizeObserver。
    viewport.style.overflowY = "";
    await act(async () => {}); // MutationObserver 在微任务里报
    frame();
    expect(root.dataset.overflow).toBe("");
  });

  it("滑块的位置由跟着视口滚动的时间线驱动（合成器跑），引擎只写长度与走完的路", () => {
    // 轨道 = 100 − 两端各 3 = 94；露出 1/11，按比例只有 8.5，取下限 32；能走 94 − 32 = 62。
    const { viewport, thumb } = setup();
    expect(thumb?.style.height).toBe("32px");
    const { motion, from, to } = travel(thumb);
    const timing = motion.effect.getTiming() as KeyframeAnimationOptions;
    expect(timing.timeline).toBeInstanceOf(FakeScrollTimeline);
    expect((timing.timeline as ScrollTimeline).source).toBe(viewport);
    expect((timing.timeline as ScrollTimeline).axis).toBe("block");
    expect(timing.fill).toBe("both");
    expect([from, to]).toEqual(["translateY(0px)", "translateY(62px)"]);
    expect(thumb?.style.transform).toBe("");
  });

  it("只是滚动时引擎不读也不写：不读计算样式和尺寸，不动滑块的样式，样式不用每帧重算", () => {
    const { viewport, thumb } = setup();
    const style = thumb!.getAttribute("style");
    const read = vi.spyOn(window, "getComputedStyle");
    const heights = vi.spyOn(viewport, "scrollHeight", "get");
    for (const top of [100, 300, 500]) {
      viewport.scrollTop = top;
      fireEvent.scroll(viewport);
      frame();
    }
    expect(thumb!.getAttribute("style")).toBe(style);
    expect(read).not.toHaveBeenCalled();
    expect(heights).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it("滚动停下（scrollend）时重量一次：内容在滚动中变了也能跟上", () => {
    const { viewport, thumb } = setup(200);
    size(viewport, 2000);
    setMedia("(prefers-reduced-motion: reduce)", true);
    viewport.dispatchEvent(new Event("scrollend"));
    frame();
    expect(thumb?.style.height).toBe("32px");
  });

  it("在视口里打字让内容变高时重量（textarea 没有子元素，ResizeObserver 看不到）", () => {
    const { viewport, root } = setup(100);
    expect(root.dataset.overflow).toBeUndefined();
    size(viewport, 300);
    fireEvent.input(viewport);
    frame();
    expect(root.dataset.overflow).toBe("");
  });

  it("受控的 textarea 由外部换了值（换一张图、放弃修改）时重量：没有 input 事件，也不一定会滚", () => {
    const area = (value: string) => (
      <ScrollArea>
        <textarea aria-label="备注" value={value} readOnly />
      </ScrollArea>
    );
    const view = render(area("短"));
    const viewport = view.container.querySelector("textarea")!;
    size(viewport, 100);
    resize(viewport);
    frame();
    const root = view.container.querySelector<HTMLElement>(".k-scroll")!;
    expect(root.dataset.overflow).toBeUndefined();
    size(viewport, 300);
    view.rerender(area("很长\n很长\n很长"));
    frame();
    expect(root.dataset.overflow).toBe("");
    size(viewport, 100);
    view.rerender(area(""));
    frame();
    expect(root.dataset.overflow).toBeUndefined();
  });

  it("命中区下端让出位置时（备注框的拖拽角），轨道按命中区算", async () => {
    const { viewport, bar, thumb } = setup(200);
    bar!.style.bottom = "14px";
    setMedia("(prefers-reduced-motion: reduce)", true);
    viewport.style.minHeight = "60px"; // 视口的属性变了：重读样式
    await act(async () => {}); // MutationObserver 在微任务里报
    frame();
    // 轨道 = 100 − 14 − 两端各 3 = 80；露出一半，上限 40% 是 32，能走 48。
    expect(thumb?.style.height).toBe("32px");
    expect(travel(thumb).to).toBe("translateY(48px)");
  });

  it("图片墙整体平移时滑块一次到位，后续内容变化仍缓动", () => {
    const { viewport, thumb } = setup(200);
    size(viewport, 2000);
    remeasureScrollbar(viewport, "instant");
    frame();
    expect(thumb?.style.height).toBe("32px");
    expect(travel(thumb).to).toBe("translateY(62px)");
    size(viewport, 200);
    remeasureScrollbar(viewport);
    frame();
    expect(parseFloat(thumb!.style.height)).toBeGreaterThan(32);
    expect(parseFloat(thumb!.style.height)).toBeLessThan(37.6);
  });

  it("内容变长时长度缓动到新值；减弱动效时直接到位", () => {
    const { viewport, thumb } = setup(200);
    // 露出一半：按比例 47，上限 40% 是 37.6。
    expect(thumb?.style.height).toBe("37.6px");
    size(viewport, 2000);
    resize(viewport);
    frame();
    const mid = Number.parseFloat(thumb!.style.height);
    expect(mid).toBeLessThan(37.6);
    expect(mid).toBeGreaterThan(32);

    setMedia("(prefers-reduced-motion: reduce)", true);
    size(viewport, 200);
    resize(viewport);
    frame();
    expect(thumb?.style.height).toBe("37.6px");
    // 长度变了，滑块能走的路跟着变：94 − 37.6 = 56.4。
    expect(travel(thumb).to).toBe("translateY(56.4px)");
  });

  it("拖动滑块按比例滚动，先通知区域停下自己的滚轮动画", () => {
    const before = vi.fn();
    const { viewport, thumb } = setup(1100, { onBeforeScroll: before });
    fireEvent.pointerDown(thumb!, { button: 0, clientY: 10, pointerId: 1 });
    expect(before).toHaveBeenCalledTimes(1);
    // 空余轨道 94 − 32 = 62，可滚 1000：拖 31 px 滚 500。
    fireEvent.pointerMove(thumb!, { clientY: 41, pointerId: 1 });
    expect(viewport.scrollTop).toBe(500);
    fireEvent.pointerUp(thumb!, { pointerId: 1 });
  });

  it("拖动时外框带 data-drag，松开后去掉", () => {
    const { root, thumb } = setup();
    fireEvent.pointerDown(thumb!, { button: 0, clientY: 10, pointerId: 1 });
    expect(root.dataset.drag).toBe("");
    fireEvent.pointerUp(thumb!, { pointerId: 1 });
    expect(root.dataset.drag).toBeUndefined();
  });

  it("分组的长列表：拖动时滑块旁的气泡写出滑块中点旁那一行所在的组，跟着滑块走，松开后藏起", () => {
    const bubble = vi.fn((clientY: number) => (clientY >= 50 ? "昨天" : null));
    const { root, thumb } = setup(1100, { bubble });
    const pill = root.querySelector<HTMLElement>(".k-scrollbar > .k-scrollbar-bubble")!;
    expect(pill.getAttribute("aria-hidden")).toBeNull(); // 整条命中区已经 aria-hidden
    fireEvent.pointerDown(thumb!, { button: 0, clientY: 10, pointerId: 1 });
    frame();
    // 还在顶上：中点 3 + 0 + 16 = 19，那一行不在任何有名字的组里，不出气泡。
    expect(bubble).toHaveBeenLastCalledWith(19);
    expect(root.dataset.bubble).toBeUndefined();
    // 滚到一半：滑块偏移 31，中点 3 + 31 + 16 = 50。
    fireEvent.pointerMove(thumb!, { clientY: 41, pointerId: 1 });
    frame();
    expect(bubble).toHaveBeenLastCalledWith(50);
    expect(pill.textContent).toBe("昨天");
    expect(pill.style.transform).toBe("translateY(50px)");
    expect(root.dataset.bubble).toBe("");
    fireEvent.pointerUp(thumb!, { pointerId: 1 });
    expect(root.dataset.bubble).toBeUndefined();
  });

  it("没给 bubble 的滚动区不挂气泡；只滚动不拖动时也不出气泡", () => {
    expect(setup().root.querySelector(".k-scrollbar-bubble")).toBeNull();
    const bubble = vi.fn(() => "今天");
    const { root, viewport } = setup(1100, { bubble });
    viewport.scrollTop = 500;
    fireEvent.scroll(viewport);
    frame();
    expect(bubble).not.toHaveBeenCalled();
    expect(root.dataset.bubble).toBeUndefined();
  });

  it("点滑块下方的轨道向下翻 90% 视口；减弱动效时一步到位", () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    const { viewport, bar, thumb } = setup();
    vi.spyOn(thumb!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 3, 4, 32));
    fireEvent.pointerDown(bar!, { button: 0, clientY: 80, pointerId: 1 });
    expect(viewport.scrollTop).toBe(90);
    fireEvent.pointerDown(bar!, { button: 0, clientY: 0, pointerId: 1 });
    expect(viewport.scrollTop).toBe(0);
  });

  it("指针在命中区里时滚轮照样滚动视口，按行、按页的滚轮换算成像素", () => {
    const { viewport, bar } = setup();
    expect(fireEvent.wheel(bar!, { deltaY: 120, deltaMode: 0 })).toBe(false);
    expect(viewport.scrollTop).toBe(120);
    fireEvent.wheel(bar!, { deltaY: 2, deltaMode: 1 });
    expect(viewport.scrollTop).toBe(160);
    fireEvent.wheel(bar!, { deltaY: -1, deltaMode: 2 });
    expect(viewport.scrollTop).toBe(60);
  });

  it("按住滑块不抢走焦点（组合框的输入框保持聚焦）", () => {
    const { bar } = setup();
    expect(fireEvent.mouseDown(bar!)).toBe(false);
  });

  it("系统“滚动时显示”：静止时藏起，滚动时亮起，停下一会儿后熄灭；指针在命中区里时不熄", () => {
    const { root, viewport, bar } = setup();
    expect(root.dataset.bar).toBe("overlay");
    expect(root.dataset.active).toBeUndefined();
    fireEvent.scroll(viewport);
    expect(root.dataset.active).toBe("");
    act(() => vi.advanceTimersByTime(SCROLLBAR_TIMING.idle));
    expect(root.dataset.active).toBeUndefined();

    fireEvent.pointerEnter(bar!);
    expect(root.dataset.hover).toBe("");
    act(() => vi.advanceTimersByTime(SCROLLBAR_TIMING.idle * 2));
    expect(root.dataset.active).toBe("");
    fireEvent.pointerLeave(bar!);
    act(() => vi.advanceTimersByTime(SCROLLBAR_TIMING.idle));
    expect(root.dataset.active).toBeUndefined();
  });

  it("Windows 高对比度下不画自绘滑块，视口还原系统滚动条", () => {
    setMedia("(forced-colors: active)", true);
    const { root, viewport } = setup();
    expect(root.querySelector(".k-scrollbar")).toBeNull();
    expect(viewport.dataset.kScrollViewport).toBe("");
  });

  it("高对比度中途打开时卸下滑块", () => {
    const { root } = setup();
    expect(root.querySelector(".k-scrollbar")).not.toBeNull();
    act(() => setMedia("(forced-colors: active)", true));
    expect(root.querySelector(".k-scrollbar")).toBeNull();
  });
});

it.each(["lostpointercapture", "pointercancel", "unmount"])("ends only the owning drag on %s", (end) => {
  const { root, viewport, thumb, unmount } = setup();
  const down = (pointerId: number) => fireEvent.pointerDown(thumb!, { pointerId, button: 0, clientY: 10 });
  down(1);
  down(2);
  fireEvent.pointerMove(thumb!, { pointerId: 2, clientY: 41 });
  expect(viewport.scrollTop).toBe(0);
  fireEvent.pointerUp(thumb!, { pointerId: 2 });
  expect(root.dataset.drag).toBe("");
  fireEvent.pointerMove(thumb!, { pointerId: 1, clientY: 41 });
  const top = viewport.scrollTop;
  expect(top).toBeGreaterThan(0);
  if (end === "unmount") unmount();
  else fireEvent(thumb!, new PointerEvent(end, { pointerId: 1 }));
  expect(root.dataset.drag).toBeUndefined();
  fireEvent.pointerMove(thumb!, { pointerId: 1, clientY: 52 });
  expect(viewport.scrollTop).toBe(top);
});
