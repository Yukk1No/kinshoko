import { createRef, type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { resize } from "../../test/platform";
import {
  MasonryWall,
  type ContextTarget,
  type MasonryWallHandle,
  type WallItem,
  type WallSectionInput,
  resetDoubleClickSettings,
} from "./index";

// 墙头插槽（#949）：墙头在作品列表（listbox）之外；墙上的点击、右键与按键不碰墙头；墙头量出的高度 H
// 是第一段的起点，布局、方向键滚入视野与 scrollToSection 都按同一套坐标。

type MemItem = WallItem & { label: string };

const makeItems = (count: number, prefix = ""): MemItem[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, width: 100, height: 100, label: `${prefix}${i}` }));

/** 墙头的量出高度：jsdom 不排版，测试里由这里给出。 */
let headerHeight = 0;

const nativeOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;

beforeEach(() => {
  headerHeight = 0;
  localStorage.clear();
  resetDoubleClickSettings();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute("data-wall-chrome") ? headerHeight : 0;
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", nativeOffsetHeight);
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
});

type HarnessProps = {
  items?: MemItem[];
  sections?: WallSectionInput<MemItem>[];
  header?: ReactNode;
  initial?: string[];
  tray?: { hostId: string; at: number; count: number } | null;
  onTrayClose?: () => void;
  onSelection?: (ids: string[]) => void;
  onContextTarget?: (target: ContextTarget<MemItem>) => void;
  onContainerKeyDown?: () => void;
  wallRef?: React.Ref<MasonryWallHandle>;
  animateReflow?: boolean;
};

function Harness({
  items = makeItems(24),
  sections,
  header,
  initial = [],
  tray = null,
  onTrayClose,
  onSelection,
  onContextTarget,
  wallRef,
  animateReflow,
}: HarnessProps) {
  const [selected, setSelected] = useState(new Set(initial));
  return (
    <MasonryWall
      ref={wallRef}
      {...(sections ? { sections } : { items })}
      header={header}
      animateReflow={animateReflow}
      className="mem-wall"
      canvasClassName="mem-canvas"
      role="listbox"
      ariaLabel="memory-wall"
      ariaMultiselectable
      tray={tray ? { ...tray, pad: 14, className: "mem-tray", onClose: () => onTrayClose?.() } : null}
      selection={{
        selected,
        onSelectionChange: (next) => {
          onSelection?.([...next].sort());
          setSelected(next);
        },
        onActivate: () => {},
        hasContextMenu: !!onContextTarget,
        onContextTarget,
      }}
      cardAdapter={{
        renderCard: ({ item, box, selected: on, itemProps }) => (
          <div
            key={item.id}
            className="mem-card"
            role="option"
            tabIndex={0}
            aria-selected={on}
            {...itemProps}
            style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
          >
            {item.label}
          </div>
        ),
      }}
    />
  );
}

const scroller = () => document.querySelector<HTMLElement>(".mem-wall")!;
const canvas = () => document.querySelector<HTMLElement>(".mem-canvas")!;
const chrome = () => document.querySelector<HTMLElement>("[data-wall-chrome]")!;
const itemEl = (id: string) => document.querySelector<HTMLElement>(`[data-wall-item="${id}"]`)!;
const topOf = (id: string) => parseFloat(itemEl(id).style.top);

const headerTools = (
  <div>
    <button type="button">卷首按钮</button>
    <input aria-label="卷首输入" />
  </div>
);

/** 墙头里的控件打开的弹层：渲染到 body，React 事件仍经过墙冒泡。 */
const headerWithPopup = (
  <div>
    {createPortal(
      <div role="dialog" aria-label="卷首弹层">
        <button type="button">弹层按钮</button>
        <input aria-label="弹层输入" />
      </div>,
      document.body,
    )}
  </div>
);

/** 改墙头的量出高度，再让 ResizeObserver 报一次。 */
function setHeader(height: number) {
  headerHeight = height;
  act(() => resize(chrome()));
}

describe("墙头插槽在作品列表之外", () => {
  it("listbox 是画布：墙头和它的按钮不在 listbox 里，滚动容器不再带列表角色", () => {
    render(<Harness header={headerTools} />);
    const list = screen.getByRole("listbox", { name: "memory-wall" });
    expect(list).toBe(canvas());
    expect(list.getAttribute("aria-multiselectable")).toBe("true");
    expect(scroller().hasAttribute("role")).toBe(false);
    expect(scroller().hasAttribute("aria-label")).toBe(false);
    const button = screen.getByRole("button", { name: "卷首按钮" });
    expect(list.contains(button)).toBe(false);
    expect(button.closest("[role=listbox]")).toBeNull();
    expect(within(list).getAllByRole("option").length).toBeGreaterThan(0);
  });

  it("点墙头里的按钮不清空选择、不关托盘；点画布空白仍照旧清空", () => {
    const onSelection = vi.fn();
    const onTrayClose = vi.fn();
    render(
      <Harness
        header={headerTools}
        initial={["1"]}
        tray={{ hostId: "2", at: 2, count: 3 }}
        onTrayClose={onTrayClose}
        onSelection={onSelection}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "卷首按钮" }));
    fireEvent.click(screen.getByRole("textbox", { name: "卷首输入" }));
    fireEvent.click(chrome());
    expect(onSelection).not.toHaveBeenCalled();
    expect(onTrayClose).not.toHaveBeenCalled();
    expect(itemEl("1").getAttribute("aria-selected")).toBe("true");

    fireEvent.click(canvas());
    expect(onTrayClose).toHaveBeenCalledTimes(1);
    expect(onSelection).toHaveBeenLastCalledWith([]);
  });

  it("右键墙头不弹墙的空白处菜单；右键画布空白仍弹", () => {
    const onContextTarget = vi.fn();
    render(<Harness header={headerTools} initial={["1"]} onContextTarget={onContextTarget} />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "卷首按钮" }));
    fireEvent.contextMenu(chrome());
    expect(onContextTarget).not.toHaveBeenCalled();

    fireEvent.contextMenu(canvas());
    expect(onContextTarget).toHaveBeenCalledWith(expect.objectContaining({ kind: "blank" }));
  });

  it("墙头输入框里的按键留给墙头：Ctrl+A 不全选墙，Esc 不关托盘，菜单键不弹墙菜单", () => {
    const onSelection = vi.fn();
    const onTrayClose = vi.fn();
    const onContextTarget = vi.fn();
    render(
      <Harness
        header={headerTools}
        initial={["1"]}
        tray={{ hostId: "2", at: 2, count: 3 }}
        onTrayClose={onTrayClose}
        onSelection={onSelection}
        onContextTarget={onContextTarget}
      />,
    );
    const input = screen.getByRole("textbox", { name: "卷首输入" });
    expect(fireEvent.keyDown(input, { key: "a", code: "KeyA", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "ContextMenu" })).toBe(true);
    expect(onSelection).not.toHaveBeenCalled();
    expect(onTrayClose).not.toHaveBeenCalled();
    expect(onContextTarget).not.toHaveBeenCalled();
  });

  it("墙头打开的弹层（渲染到 body）里的点击、右键与按键同样不碰墙", () => {
    const onSelection = vi.fn();
    const onTrayClose = vi.fn();
    const onContextTarget = vi.fn();
    render(
      <Harness
        header={headerWithPopup}
        initial={["1"]}
        tray={{ hostId: "2", at: 2, count: 3 }}
        onTrayClose={onTrayClose}
        onSelection={onSelection}
        onContextTarget={onContextTarget}
      />,
    );
    const popup = screen.getByRole("dialog", { name: "卷首弹层" });
    expect(scroller().contains(popup)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "弹层按钮" }));
    fireEvent.contextMenu(screen.getByRole("button", { name: "弹层按钮" }));
    const input = screen.getByRole("textbox", { name: "弹层输入" });
    expect(fireEvent.keyDown(input, { key: "a", code: "KeyA", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(true);
    expect(onSelection).not.toHaveBeenCalled();
    expect(onTrayClose).not.toHaveBeenCalled();
    expect(onContextTarget).not.toHaveBeenCalled();
  });
});

describe("墙头高度 H 计入布局坐标", () => {
  it("单段墙：每张卡片比没有墙头时低 H；画布上移 H 并高出 H；H 变了随之重排", () => {
    const baseline = render(<Harness />);
    const ids = ["0", "1", "5", "9"];
    const before = ids.map(topOf);
    const baseHeight = parseFloat(canvas().style.height);
    baseline.unmount();

    headerHeight = 120;
    const view = render(<Harness header={headerTools} />);
    expect(ids.map(topOf)).toEqual(before.map((y) => y + 120));
    expect(canvas().style.marginTop).toBe("-120px");
    expect(parseFloat(canvas().style.height)).toBe(baseHeight + 120);

    setHeader(200);
    expect(ids.map(topOf)).toEqual(before.map((y) => y + 200));
    expect(canvas().style.marginTop).toBe("-200px");
    expect(parseFloat(canvas().style.height)).toBe(baseHeight + 200);

    // 墙头拿掉：回到原来的坐标。
    view.rerender(<Harness />);
    expect(ids.map(topOf)).toEqual(before);
    expect(canvas().style.marginTop).toBe("");
  });

  it("多段墙：首段与后面各段都下移 H，scrollToSection 滚到计入 H 的段首", () => {
    const scrollTo = vi.fn();
    HTMLElement.prototype.scrollTo = scrollTo as unknown as typeof HTMLElement.prototype.scrollTo;
    const sections = [
      { key: "a", items: makeItems(8, "a") },
      { key: "b", items: makeItems(8, "b") },
    ];
    const ref = createRef<MasonryWallHandle>();
    const baseline = render(<Harness sections={sections} wallRef={ref} />);
    const ids = ["a0", "a7", "b0", "b7"];
    const before = ids.map(topOf);
    act(() => ref.current!.scrollToSection("b"));
    const baseTop = (scrollTo.mock.lastCall![0] as ScrollToOptions).top!;
    expect(baseTop).toBeGreaterThan(0);
    baseline.unmount();

    headerHeight = 90;
    render(<Harness sections={sections} header={headerTools} wallRef={ref} />);
    expect(ids.map(topOf)).toEqual(before.map((y) => y + 90));
    act(() => ref.current!.scrollToSection("a"));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 90, behavior: "smooth" });
    act(() => ref.current!.scrollToSection("b"));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: baseTop + 90, behavior: "smooth" });

    setHeader(150);
    expect(ids.map(topOf)).toEqual(before.map((y) => y + 150));
    act(() => ref.current!.scrollToSection("b"));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: baseTop + 150, behavior: "smooth" });
  });

  it("墙头高度变化后，方向键把目标卡片滚入视野时按新的 H 滚", () => {
    const run = (header: boolean) => {
      const view = render(<Harness header={header ? headerTools : undefined} initial={["12"]} />);
      if (header) setHeader(160);
      itemEl("12").focus();
      fireEvent.keyDown(itemEl("12"), { key: "ArrowDown" });
      const top = scroller().scrollTop;
      const target = document.activeElement as HTMLElement;
      const box = { y: parseFloat(target.style.top), h: parseFloat(target.style.height) };
      view.unmount();
      return { top, id: target.dataset.wallItem, box };
    };
    const base = run(false);
    headerHeight = 40;
    const withHeader = run(true);
    expect(withHeader.id).toBe(base.id);
    expect(base.top).toBeGreaterThan(0);
    expect(withHeader.box.y).toBe(base.box.y + 160);
    // 卡片底边贴着视野底边再留一道间隙（8）。
    expect(withHeader.top).toBe(withHeader.box.y + withHeader.box.h + 8 - 800);
    expect(withHeader.top).toBe(base.top + 160);
  });

  it("滚过墙头之后墙头变高或变矮：滚动位置跟着移动，画面上的卡片不动；停在顶部时不移", () => {
    headerHeight = 100;
    const sections = [
      { key: "a", items: makeItems(20, "a") },
      { key: "b", items: makeItems(20, "b") },
    ];
    render(<Harness sections={sections} header={headerTools} animateReflow={false} />);
    const el = scroller();
    el.scrollTop = 500;
    fireEvent.scroll(el);
    const onScreen = topOf("a8") - el.scrollTop;

    setHeader(160);
    expect(el.scrollTop).toBe(560);
    expect(topOf("a8") - el.scrollTop).toBe(onScreen);

    setHeader(40);
    expect(el.scrollTop).toBe(440);
    expect(topOf("a8") - el.scrollTop).toBe(onScreen);

    el.scrollTop = 0;
    fireEvent.scroll(el);
    setHeader(100);
    expect(el.scrollTop).toBe(0);
  });

  it("单段墙记着锚点：墙头变高时锚点卡片留在原处，不重复补偿", () => {
    headerHeight = 100;
    render(<Harness header={headerTools} />);
    const el = scroller();
    el.scrollTop = 700;
    fireEvent.scroll(el);
    const anchorId = "8";
    const onScreen = topOf(anchorId) - el.scrollTop;

    setHeader(180);
    expect(el.scrollTop).toBe(780);
    expect(topOf(anchorId) - el.scrollTop).toBe(onScreen);
  });
});
