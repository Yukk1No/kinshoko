import { createRef, Profiler, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { resize, setMedia } from "../../test/platform";
import { SCROLL_BAR_HIT } from "../../ui/ScrollArea";
import { MasonryWall, type MasonryWallHandle, type WallItem, type WallSectionInput, type WallSlide } from "./index";

type MemItem = WallItem & { label: string };

const makeItems = (count: number, offset = 0): MemItem[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `m-${offset + i}`,
    width: 100,
    height: 100 + ((offset + i) % 5) * 40,
    label: `item-${offset + i}`,
  }));

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("共用图片墙契约：虚拟挂载、#713 节点复用、多段与缩放", () => {
  it("滚动元素套在滚动区里：外框带调用方的类名，细滑块对读屏不可见", () => {
    const ref = createRef<MasonryWallHandle>();
    render(
      <MasonryWall
        ref={ref}
        items={makeItems(20)}
        density={240}
        className="mem-wall"
        scrollAreaClassName="mem-wall-area"
        cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} /> }}
        renderScroller={(props, children) => <section {...props}>{children}</section>}
      />,
    );
    const wall = ref.current!.scroller()!;
    expect(wall.tagName).toBe("SECTION");
    expect(wall.hasAttribute("data-k-scroll-viewport")).toBe(true);
    const frame = wall.parentElement!;
    expect(frame.className).toBe("k-scroll mem-wall-area");
    expect(frame.querySelector(":scope > .k-scrollbar")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("卡片右侧至少留出滚动区的命中区（16 px），在那一条上按下是滑块不是卡片；界面放大时也一样", () => {
    for (const uiScale of [1, 2]) {
      const ref = createRef<MasonryWallHandle>();
      const { unmount } = render(
        <MasonryWall
          ref={ref}
          items={makeItems(20)}
          density={240}
          uiScale={uiScale}
          cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} /> }}
        />,
      );
      const layout = ref.current!.layout()!;
      const right = Math.max(...layout.boxes.map((b) => b.x + b.w));
      expect(right).toBeLessThanOrEqual(1000 - SCROLL_BAR_HIT);
      expect(layout.boxes[0].x).toBe(12 / uiScale);
      unmount();
    }
  });

  it("keeps the wheel's pointer anchor without recalculating card geometry when the columns stay the same", () => {
    const ref = createRef<MasonryWallHandle>();
    const inset = vi.fn(() => 0);
    const items = makeItems(200).map((item) => ({ ...item, height: item.width, inset }));
    const onCommit = vi.fn();
    render(
      <MasonryWall
        ref={ref}
        items={items}
        density={240}
        onDensityCommit={onCommit}
        cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} /> }}
      />,
    );
    const wall = ref.current!.scroller()!;
    wall.scrollTop = 1000;
    fireEvent.scroll(wall);
    const original = ref.current!.layout()!;
    expect(original.columns).toBe(4);
    inset.mockClear();

    vi.useFakeTimers();
    fireEvent.wheel(wall, { deltaY: -100, ctrlKey: true, clientX: 40, clientY: 190 });
    expect(wall.scrollTop).toBe(920.5);
    expect(ref.current!.layout()!.boxes).toEqual(original.boxes);
    expect(inset).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(220));
    expect(onCommit).toHaveBeenCalledWith(260);
  });

  it("小幅滚动 0 次重渲染；追加一页时前缀卡片严格复用渲染结果与 DOM 节点", () => {
    const renderCardSpy = vi.fn(
      ({ item, box }: { item: MemItem; box: { x: number; y: number; w: number; h: number } }) => (
        <div
          key={item.id}
          className="mem-card"
          data-wall-item={item.id}
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
        >
          {item.label}
        </div>
      ),
    );

    let commits = 0;
    const firstPage = makeItems(80, 0);
    const view = render(
      <Profiler
        id="mem-wall"
        onRender={() => {
          commits += 1;
        }}
      >
        <MasonryWall
          items={firstPage}
          className="mem-wall"
          canvasClassName="mem-canvas"
          cardAdapter={{ renderCard: renderCardSpy }}
        />
      </Profiler>,
    );

    const scroller = document.querySelector<HTMLElement>(".mem-wall")!;
    scroller.scrollTop = 1000;
    fireEvent.scroll(scroller);
    const settledCommits = commits;
    const prefixNode = document.querySelector<HTMLElement>('[data-wall-item="m-20"]')!;
    const callsBeforeAppend = renderCardSpy.mock.calls.length;

    // 同一挂载窗内小幅滚动不触发 React 提交。
    for (const top of [1040, 1080, 1120, 980]) {
      scroller.scrollTop = top;
      fireEvent.scroll(scroller);
    }
    expect(commits).toBe(settledCommits);

    // 尾部追加第二页（浅拷贝前缀数组）：前缀项不再次调用 renderCard，DOM 节点严格不变。
    const secondPage = [...firstPage, ...makeItems(40, 80)];
    view.rerender(
      <Profiler
        id="mem-wall"
        onRender={() => {
          commits += 1;
        }}
      >
        <MasonryWall
          items={secondPage}
          className="mem-wall"
          canvasClassName="mem-canvas"
          cardAdapter={{ renderCard: renderCardSpy }}
        />
      </Profiler>,
    );

    expect(document.querySelector<HTMLElement>('[data-wall-item="m-20"]')).toBe(prefixNode);
    const newRenderedIds = renderCardSpy.mock.calls.slice(callsBeforeAppend).map((c) => c[0].item.id);
    expect(newRenderedIds.every((id) => Number(id.slice(2)) >= 80)).toBe(true);
  });

  it("多段墙支持 band 打断区域、scrollToSection、段切换边沿与近底单次触发", () => {
    const onNearEnd = vi.fn();
    const onSection = vi.fn();
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo;

    function MultiSectionHarness() {
      const ref = useRef<MasonryWallHandle>(null);
      const [sections, setSections] = useState<WallSectionInput<MemItem>[]>([
        { key: "first", items: makeItems(24, 0), break: { kind: "band", at: 1, height: (vh) => Math.round(vh * 0.5) } },
        { key: "second", items: makeItems(24, 100) },
      ]);
      return (
        <>
          <button type="button" onClick={() => ref.current?.scrollToSection("second")}>
            jump
          </button>
          <button
            type="button"
            onClick={() =>
              setSections([
                { key: "first", items: makeItems(2, 0) },
                { key: "second", items: makeItems(2, 100) },
              ])
            }
          >
            shrink
          </button>
          <MasonryWall
            ref={ref}
            sections={sections}
            animateReflow={false}
            smoothWheel={false}
            zoomable={false}
            hasMore
            nearEndOffset={1200}
            onNearEnd={onNearEnd}
            onTopSectionChange={onSection}
            className="mem-wall"
            canvasClassName="mem-canvas"
            renderBreak={(sec) =>
              sec.layout.breakBox ? (
                <div
                  key={`band:${sec.key}`}
                  data-band={sec.key}
                  style={{ height: sec.layout.breakBox.h, top: sec.top + sec.layout.breakBox.y }}
                />
              ) : null
            }
            cardAdapter={{
              renderCard: ({ item, box, itemProps }) => (
                <div key={item.id} {...itemProps} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
              ),
            }}
          />
        </>
      );
    }

    render(<MultiSectionHarness />);
    const wall = document.querySelector<HTMLElement>(".mem-wall")!;
    const band = document.querySelector<HTMLElement>("[data-band='first']")!;
    expect(band.style.height).toBe("400px");

    fireEvent.click(document.querySelector("button")!);
    expect(scrollTo).toHaveBeenCalledTimes(1);

    const totalH = parseFloat(document.querySelector<HTMLElement>(".mem-canvas")!.style.height);
    wall.scrollTop = Math.max(0, totalH - 900);
    fireEvent.scroll(wall);
    expect(onSection).toHaveBeenLastCalledWith("second");
    expect(onNearEnd).toHaveBeenCalledTimes(1);

    // 近底继续 1px 步进不重复触发。
    wall.scrollTop += 1;
    fireEvent.scroll(wall);
    expect(onNearEnd).toHaveBeenCalledTimes(1);

    // 缩短后浏览器先 clamp scrollTop=0：同步回调段变化并重挂前缀。
    wall.scrollTop = 0;
    fireEvent.click(document.querySelectorAll("button")[1]!);
    expect(onSection).toHaveBeenLastCalledWith("first");
    expect(document.querySelector('[data-wall-item="m-0"]')).not.toBeNull();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
  });

  it("整页藏起时量到的宽高都是 0：卡片留在原位，再显示时不用重新撑开", () => {
    let [width, height] = [1000, 800];
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => height });
    const ref = createRef<MasonryWallHandle>();
    render(
      <MasonryWall
        ref={ref}
        items={makeItems(20)}
        density={240}
        cardAdapter={{
          renderCard: ({ item, box, itemProps }) => (
            <div key={item.id} {...itemProps} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
          ),
        }}
      />,
    );
    const boxes = () =>
      [...document.querySelectorAll<HTMLElement>("[data-wall-item]")].map((el) => el.getAttribute("style"));
    const before = boxes();
    expect(before.length).toBeGreaterThan(0);
    [width, height] = [0, 0];
    act(() => resize(ref.current!.scroller()!));
    expect(boxes()).toEqual(before);
    // 藏着时窗口变窄了：显示出来照样按新宽度排。
    [width, height] = [600, 800];
    act(() => resize(ref.current!.scroller()!));
    expect(boxes()).not.toEqual(before);
  });

  it("支持 Ctrl+滚轮缩放、holdReflow 暂缓与 suspended 关闭接回焦点", () => {
    const onPreview = vi.fn();
    const onCommit = vi.fn();
    let width = 1000;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });

    const items = makeItems(60);
    const { rerender } = render(
      <MasonryWall
        items={items}
        density={240}
        onDensityPreview={onPreview}
        onDensityCommit={onCommit}
        holdReflow={false}
        settle={null}
        suspended
        selection={{
          selected: new Set(["m-50"]),
          onSelectionChange: () => {},
          onActivate: () => {},
        }}
        className="mem-wall"
        canvasClassName="mem-canvas"
        cardAdapter={{
          renderCard: ({ item, box, itemProps }) => (
            <div
              key={item.id}
              {...itemProps}
              tabIndex={0}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            />
          ),
        }}
      />,
    );

    const wall = document.querySelector<HTMLElement>(".mem-wall")!;
    rerender(
      <MasonryWall
        items={items}
        density={240}
        onDensityPreview={onPreview}
        onDensityCommit={onCommit}
        holdReflow
        settle={null}
        suspended={false}
        selection={{
          selected: new Set(["m-50"]),
          onSelectionChange: () => {},
          onActivate: () => {},
        }}
        className="mem-wall"
        canvasClassName="mem-canvas"
        cardAdapter={{
          renderCard: ({ item, box, itemProps }) => (
            <div
              key={item.id}
              {...itemProps}
              tabIndex={0}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            />
          ),
        }}
      />,
    );
    expect((document.activeElement as HTMLElement | null)?.dataset.wallItem).toBe("m-50");

    // holdReflow 期间不重排。
    const targetCard = document.querySelector<HTMLElement>('[data-wall-item="m-50"]')!;
    const widthBefore = targetCard.style.width;
    width = 600;
    act(() => resize(wall));
    expect(document.querySelector<HTMLElement>('[data-wall-item="m-50"]')!.style.width).toBe(widthBefore);

    // settle 打开时直接按终点宽度排。
    vi.spyOn(wall, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, width, 800));
    const slide: WallSlide = { by: 100, motion: wall.animate([], { duration: 200, easing: "ease" }) };
    rerender(
      <MasonryWall
        items={items}
        density={240}
        onDensityPreview={onPreview}
        onDensityCommit={onCommit}
        holdReflow={false}
        settle={slide}
        suspended={false}
        selection={{
          selected: new Set(),
          onSelectionChange: () => {},
          onActivate: () => {},
        }}
        className="mem-wall"
        canvasClassName="mem-canvas"
        cardAdapter={{
          renderCard: ({ item, box, itemProps }) => (
            <div
              key={item.id}
              {...itemProps}
              tabIndex={0}
              style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
            />
          ),
        }}
      />,
    );
    expect(document.querySelector<HTMLElement>('[data-wall-item="m-50"]')!.style.width).not.toBe(widthBefore);

    // Ctrl+滚轮缩放预览与提交。
    vi.useFakeTimers();
    fireEvent.wheel(wall, { deltaY: -100, deltaMode: 0, ctrlKey: true, clientX: 300, clientY: 200 });
    expect(onPreview).toHaveBeenLastCalledWith(260);
    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(onCommit).toHaveBeenCalledWith(260);
  });
});

it.each([false, true])("改列时按排版推导 FLIP，普通格子不实测，减弱动效 %s", (reduced) => {
  setMedia("(prefers-reduced-motion: reduce)", reduced);
  const ref = createRef<MasonryWallHandle>();
  const items = makeItems(200);
  const view = (density: number) => (
    <MasonryWall
      ref={ref}
      items={items}
      density={density}
      cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} /> }}
    />
  );
  const { rerender } = render(view(240));
  const wall = ref.current!.scroller()!;
  const rect = vi.spyOn(wall, "getBoundingClientRect");
  const animations = vi.spyOn(wall, "getAnimations");
  const nodes = [...wall.querySelectorAll<HTMLElement>("[data-wall-item]")];
  const reads = nodes.map((node) => vi.spyOn(node, "getBoundingClientRect"));
  ref.current!.prepareReflow();
  if (reduced) {
    expect(rect).not.toHaveBeenCalled();
    expect(animations).not.toHaveBeenCalled();
  }
  rerender(view(150));
  expect(reads.flatMap((read) => read.mock.calls)).toHaveLength(0);
  expect(nodes[0].getAnimations()).toHaveLength(reduced ? 0 : 1);
});

it("让出第一格时侧栏正在滑开，格子仍从原位置滑过去", () => {
  const ref = createRef<MasonryWallHandle>();
  const items = makeItems(20);
  const view = (lead: number | null) => (
    <MasonryWall
      ref={ref}
      items={items}
      density={240}
      lead={lead}
      cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} /> }}
    />
  );
  const { rerender } = render(view(null));
  const wall = ref.current!.scroller()!;
  const first = wall.querySelector<HTMLElement>("[data-wall-item]")!;
  Object.assign(wall.animate([], { duration: 260 }), { transitionProperty: "translate" });
  rerender(view(4 / 3));
  expect(first.getAnimations()).toHaveLength(1);
});

it.each(["wall", "dialog"])("respects %s focus when a virtual return target mounts", (owner) => {
  const sections = [
    { key: "a", items: makeItems(80) },
    { key: "b", items: makeItems(80, 80) },
  ];
  const external = createRef<HTMLButtonElement>();
  const wall = (suspended: boolean) => (
    <>
      <button type="button" ref={external} />
      <MasonryWall
        sections={sections}
        density={240}
        suspended={suspended}
        selection={{ selected: new Set(["m-100"]), onSelectionChange: vi.fn(), onActivate: vi.fn() }}
        cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} tabIndex={0} /> }}
      />
    </>
  );
  const { rerender, container } = render(wall(true));
  const target = () => container.querySelector<HTMLElement>('[data-wall-item="m-100"]');
  expect(target()).toBeNull();
  if (owner === "dialog") external.current!.focus();
  rerender(wall(false));
  expect(target()).not.toBeNull();
  if (owner === "dialog") {
    expect(document.activeElement).toBe(external.current);
    return;
  }
  expect(document.activeElement).toBe(target());
  fireEvent.keyDown(target()!, { key: "ArrowDown" });
  expect((document.activeElement as HTMLElement).dataset.wallItem).toBeDefined();
  expect(document.activeElement).not.toBe(target());
});

it("saves the outgoing scroll anchor before another wall can replace it", () => {
  vi.useFakeTimers();
  const ref = createRef<MasonryWallHandle>();
  const wall = (key: string, offset: number) => (
    <MasonryWall
      ref={ref}
      items={makeItems(100, offset)}
      anchorStorageKey={key}
      cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} /> }}
    />
  );
  const { rerender } = render(wall("a", 0));
  const el = ref.current!.scroller()!;
  el.scrollTop = 1200;
  fireEvent.scroll(el);
  const anchor = ref.current!.getAnchor();
  expect(anchor).toBeTruthy();
  localStorage.setItem("b", JSON.stringify({ id: "m-120", delta: 0 }));
  rerender(wall("b", 100));
  act(() => vi.advanceTimersByTime(300));
  expect(JSON.parse(localStorage.getItem("a")!)).toEqual(anchor);
});

it("stops wheel momentum on a wall switch", () => {
  vi.useFakeTimers();
  const ref = createRef<MasonryWallHandle>();
  const items = makeItems(100);
  const wall = (key: string) => (
    <MasonryWall
      ref={ref}
      items={items}
      anchorStorageKey={key}
      cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} {...itemProps} /> }}
    />
  );
  const { rerender } = render(wall("a"));
  const el = ref.current!.scroller()!;
  expect(fireEvent.wheel(el, { deltaMode: 1, deltaY: 3 })).toBe(false);
  rerender(wall("b"));
  act(() => vi.advanceTimersByTime(100));
  expect(el.scrollTop).toBe(0);
});
