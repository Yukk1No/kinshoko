import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import * as wallPages from "./wallPages";
import { createRef, useRef, useState } from "react";
import {
  MasonryWall,
  resetDoubleClickSettings,
  type ContextTarget,
  type MasonryWallHandle,
  type WallItem,
} from "./index";

type MemItem = WallItem & { label: string; isHost?: boolean };

function makeItems(count: number, height = (_i: number) => 100): MemItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i),
    width: 100,
    height: height(i),
    label: `item-${i}`,
  }));
}

function MemoryHarness({
  items = makeItems(6),
  sections,
  initial = [],
  density = 240,
  tray = null,
  onTrayClose,
  onActivate,
  onSelection,
  onContextTarget,
  onDrag,
  wallRef,
  complete = true,
  animateReflow,
}: {
  items?: MemItem[];
  sections?: { key: string; items: MemItem[] }[];
  initial?: string[];
  density?: number;
  tray?: { hostId: string; at: number; count: number } | null;
  onTrayClose?: () => void;
  onActivate?: (id: string) => void;
  onSelection?: (ids: string[]) => void;
  onContextTarget?: (target: ContextTarget<MemItem>) => void;
  onDrag?: (ids: string[]) => void;
  wallRef?: React.Ref<MasonryWallHandle>;
  complete?: boolean;
  animateReflow?: boolean;
}) {
  const [selected, setSelected] = useState(new Set(initial));
  return (
    <>
      <header className="ext-bar">
        <button type="button">bar</button>
      </header>
      <MasonryWall
        ref={wallRef}
        {...(sections ? { sections } : { items })}
        density={density}
        animateReflow={animateReflow}
        className="mem-wall"
        canvasClassName="mem-canvas"
        role="listbox"
        complete={complete}
        ariaLabel="memory-wall"
        ariaMultiselectable
        tray={
          tray
            ? {
                ...tray,
                pad: 14,
                className: "mem-tray",
                onClose: () => onTrayClose?.(),
                closeOutsideSelector: ".ext-bar",
              }
            : null
        }
        selection={{
          selected,
          onSelectionChange: (next) => {
            onSelection?.([...next].sort());
            setSelected(next);
          },
          onActivate: (item) => onActivate?.(item.id),
          hasContextMenu: !!onContextTarget,
          onContextTarget,
          onDragItems: (dragged) => onDrag?.(dragged.map((x) => x.id)),
        }}
        cardAdapter={{
          renderCard: ({ item, box, selected: isSel, trayIndex, itemProps, toggleSelect }) => (
            <div key={item.id} style={{ position: "relative" }}>
              <div
                className="mem-card"
                role="option"
                tabIndex={0}
                aria-selected={isSel}
                draggable
                {...itemProps}
                style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
              >
                {item.label}
              </div>
              {trayIndex > 0 && (
                <button
                  type="button"
                  data-wall-control={item.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSelect();
                  }}
                >
                  check-{item.id}
                </button>
              )}
            </div>
          ),
        }}
      />
      <aside>
        <button type="button">aside-btn</button>
      </aside>
    </>
  );
}

let clock = 10_000;
beforeEach(() => {
  clock = 10_000;
  localStorage.clear();
  resetDoubleClickSettings();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const itemEl = (id: string) => document.querySelector<HTMLElement>(`[data-wall-item="${id}"]`)!;
const focusedId = () => (document.activeElement as HTMLElement | null)?.dataset.wallItem;

function press(
  target: Element,
  { x = 50, y = 50, detail = 1, ...keys }: { x?: number; y?: number; detail?: number; ctrlKey?: boolean } = {},
) {
  const at = { clientX: x, clientY: y, button: 0, ...keys };
  fireEvent.pointerDown(target, at);
  fireEvent.mouseDown(target, { ...at, detail });
  fireEvent.pointerUp(target, at);
  fireEvent.mouseUp(target, { ...at, detail });
  fireEvent.click(target, { ...at, detail });
  if (detail === 2) fireEvent.doubleClick(target, { ...at, detail });
}

describe("共用图片墙契约：选择、键盘、双击、右键与托盘", () => {
  it("selects from the position index and keeps a range anchor without scanning ids", () => {
    const project = vi.spyOn(wallPages, "projectItems");
    const onSelection = vi.fn();
    render(<MemoryHarness items={makeItems(10000)} onSelection={onSelection} />);
    const ids = project.mock.results.at(-1)!.value.ids;
    const lookup = vi.spyOn(ids, "indexOf");
    fireEvent.click(itemEl("1"));
    fireEvent.keyDown(itemEl("1"), { key: "ArrowRight" });
    expect(onSelection).toHaveBeenLastCalledWith(["2"]);
    expect(lookup).not.toHaveBeenCalled();
    fireEvent.keyDown(itemEl("2"), { key: "ArrowRight", shiftKey: true, repeat: true });
    expect(onSelection).toHaveBeenLastCalledWith(["2", "3"]);
  });

  it("ignores composing and consumed keys and consumes repeats without opening or closing twice", () => {
    const onActivate = vi.fn();
    const onSelection = vi.fn();
    const onClose = vi.fn();
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <MemoryHarness
          initial={["2"]}
          tray={{ hostId: "1", at: 1, count: 3 }}
          onActivate={onActivate}
          onSelection={onSelection}
          onTrayClose={onClose}
        />
      </div>,
    );
    const card = itemEl("2");
    for (const key of ["Enter", "Escape"]) {
      fireEvent.keyDown(card, { key, isComposing: true });
      fireEvent.keyDown(card, { key, keyCode: 229 });
      const consumed = createEvent.keyDown(card, { key });
      consumed.preventDefault();
      fireEvent(card, consumed);
    }
    expect(onActivate).not.toHaveBeenCalled();
    expect(onSelection).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(card, { key: "Enter" });
    expect(fireEvent.keyDown(card, { key: "Enter", repeat: true })).toBe(false);
    expect(onActivate).toHaveBeenCalledExactlyOnceWith("2");
    outer.mockClear();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(onSelection).toHaveBeenLastCalledWith([]);
    expect(fireEvent.keyDown(card, { key: "Escape", repeat: true })).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it("updates virtual positions across sections and when the final page arrives", () => {
    const items = makeItems(100);
    const sections = [
      { key: "a", items: items.slice(0, 2) },
      { key: "b", items: items.slice(2) },
    ];
    const { rerender } = render(<MemoryHarness sections={sections} complete={false} />);
    expect(itemEl("2").getAttribute("aria-posinset")).toBe("3");
    expect(itemEl("2").getAttribute("aria-setsize")).toBe("-1");
    rerender(<MemoryHarness sections={sections} />);
    expect(itemEl("2").getAttribute("aria-setsize")).toBe("100");
    rerender(<MemoryHarness items={items.slice(1)} />);
    expect(itemEl("2").getAttribute("aria-posinset")).toBe("2");
    expect(itemEl("2").getAttribute("aria-setsize")).toBe("99");
  });

  it("单击选中、再单击激活、多选收缩，以及双击第一下判定", () => {
    const onSelection = vi.fn();
    const onActivate = vi.fn();
    render(<MemoryHarness initial={["1", "2"]} onSelection={onSelection} onActivate={onActivate} />);
    fireEvent.click(itemEl("2"));
    expect(onSelection).toHaveBeenLastCalledWith(["2"]);
    expect(onActivate).not.toHaveBeenCalled();

    clock += 2000;
    fireEvent.click(itemEl("2"));
    expect(onActivate).toHaveBeenCalledWith("2");

    // 双击第一下点 4，第二下落在侧边按钮上仍激活 4 且不触发侧边按钮。
    const asideClick = vi.fn();
    screen.getByRole("button", { name: "aside-btn" }).onclick = asideClick;
    press(itemEl("4"), { x: 200, y: 40 });
    clock += 200;
    press(screen.getByRole("button", { name: "aside-btn" }), { x: 201, y: 41, detail: 2 });
    expect(onActivate).toHaveBeenLastCalledWith("4");
    expect(asideClick).not.toHaveBeenCalled();
  });

  it("Ctrl、Shift、Ctrl+Shift、Ctrl+A 与空白处点击", () => {
    const onSelection = vi.fn();
    render(<MemoryHarness onSelection={onSelection} />);
    fireEvent.click(itemEl("1"));
    fireEvent.click(itemEl("3"), { ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(["1", "3"]);
    fireEvent.click(itemEl("5"), { shiftKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(["3", "4", "5"]);
    fireEvent.click(itemEl("0"), { ctrlKey: true });
    fireEvent.click(itemEl("2"), { shiftKey: true, ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(["0", "1", "2", "3", "4", "5"]);

    fireEvent.keyDown(itemEl("0"), { key: "a", ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(["0", "1", "2", "3", "4", "5"]);

    fireEvent.click(document.querySelector(".mem-canvas")!, { ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(["0", "1", "2", "3", "4", "5"]);
    fireEvent.click(document.querySelector(".mem-canvas")!);
    expect(onSelection).toHaveBeenLastCalledWith([]);
  });

  it.each([false, true])("长按空格只选一次，重复事件仍阻止滚动（Ctrl=%s）", (ctrlKey) => {
    const onSelection = vi.fn();
    render(<MemoryHarness initial={["0"]} onSelection={onSelection} />);
    const pressSpace = (repeat: boolean) => fireEvent.keyDown(itemEl("1"), { key: " ", ctrlKey, repeat });
    expect(pressSpace(false)).toBe(false);
    expect(pressSpace(true)).toBe(false);
    expect(onSelection).toHaveBeenCalledExactlyOnceWith(ctrlKey ? ["0", "1"] : ["1"]);
    pressSpace(false);
    expect(onSelection).toHaveBeenCalledTimes(2);
    expect(onSelection).toHaveBeenLastCalledWith(ctrlKey ? ["0"] : ["1"]);
  });

  it("方向键移到相邻与未挂载条目，Shift+方向键扩选", () => {
    const onSelection = vi.fn();
    render(<MemoryHarness items={makeItems(3, () => 300)} density={700} onSelection={onSelection} />);
    expect(document.querySelector('[data-wall-item="1"]')).toBeNull();
    itemEl("0").focus();
    fireEvent.keyDown(itemEl("0"), { key: "ArrowDown" });
    expect(focusedId()).toBe("1");
    expect(itemEl("1").getAttribute("aria-posinset")).toBe("2");
    expect(itemEl("1").getAttribute("aria-setsize")).toBe("3");
    expect(onSelection).toHaveBeenLastCalledWith(["1"]);

    fireEvent.keyDown(itemEl("1"), { key: "ArrowDown", shiftKey: true });
    expect(focusedId()).toBe("2");
    expect(onSelection).toHaveBeenLastCalledWith(["1", "2"]);
  });

  it("分段的墙上方向键跨段移动，落到后一段的真实位置", () => {
    const onSelection = vi.fn();
    const rename = (list: MemItem[], prefix: string) =>
      list.map((item) => ({ ...item, id: `${prefix}${item.id}`, label: `${prefix}${item.label}` }));
    render(
      <MemoryHarness
        sections={[
          { key: "a", items: rename(makeItems(2), "a") },
          { key: "b", items: rename(makeItems(2), "b") },
        ]}
        density={700}
        onSelection={onSelection}
      />,
    );
    itemEl("a1").focus();
    fireEvent.keyDown(itemEl("a1"), { key: "ArrowDown" });
    expect(focusedId()).toBe("b0");
    expect(onSelection).toHaveBeenLastCalledWith(["b0"]);
    fireEvent.keyDown(itemEl("b0"), { key: "ArrowUp", shiftKey: true });
    expect(focusedId()).toBe("a1");
    expect(onSelection).toHaveBeenLastCalledWith(["a1", "b0"]);
  });

  it("右键菜单目标与拖动按共用规则解析", () => {
    const onContext = vi.fn();
    const onDrag = vi.fn();
    render(<MemoryHarness initial={["1", "2"]} onContextTarget={onContext} onDrag={onDrag} />);
    fireEvent.contextMenu(itemEl("2"), { clientX: 10, clientY: 20 });
    expect(onContext).toHaveBeenLastCalledWith({
      kind: "items",
      items: [expect.objectContaining({ id: "1" }), expect.objectContaining({ id: "2" })],
      point: { x: 10, y: 20 },
    });
    fireEvent.contextMenu(document.querySelector(".mem-canvas")!, { clientX: 30, clientY: 40 });
    expect(onContext).toHaveBeenLastCalledWith({ kind: "blank", point: { x: 30, y: 40 } });

    fireEvent.dragStart(itemEl("4"));
    expect(onDrag).toHaveBeenLastCalledWith(["4"]);
  });

  it("托盘契约：背景点击、外部条目点击、外部选择器、Ctrl+A 与 Esc 两段关闭", () => {
    const onSelection = vi.fn();
    function TrayHarness() {
      const ref = useRef<MasonryWallHandle>(null);
      const [open, setOpen] = useState(true);
      return (
        <MemoryHarness
          wallRef={ref}
          items={makeItems(5)}
          initial={["2"]}
          tray={open ? { hostId: "1", at: 1, count: 3 } : null}
          onTrayClose={() => setOpen(false)}
          onSelection={onSelection}
        />
      );
    }
    const { rerender } = render(<TrayHarness />);
    expect(document.querySelector("[data-wall-tray]")).not.toBeNull();

    // 托盘内 Ctrl+A 只选中托盘成员 1, 2, 3。
    fireEvent.keyDown(itemEl("2"), { key: "a", ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(["1", "2", "3"]);

    // 点托盘背景只清空托盘选择，托盘不关。
    fireEvent.click(document.querySelector("[data-wall-tray]")!);
    expect(onSelection).toHaveBeenLastCalledWith([]);
    expect(document.querySelector("[data-wall-tray]")).not.toBeNull();

    // Esc 第一次清选择，第二次关托盘并交还焦点给宿主 1。
    fireEvent.click(screen.getByRole("button", { name: "check-2" }));
    expect(onSelection).toHaveBeenLastCalledWith(["2"]);
    itemEl("2").focus();
    fireEvent.keyDown(itemEl("2"), { key: "Escape" });
    expect(onSelection).toHaveBeenLastCalledWith([]);
    expect(document.querySelector("[data-wall-tray]")).not.toBeNull();
    fireEvent.keyDown(itemEl("2"), { key: "Escape" });
    expect(document.querySelector("[data-wall-tray]")).toBeNull();
    expect(focusedId()).toBe("1");

    // 外部选择器 pointerdown 关托盘。
    const onClose = vi.fn();
    const ref = createRef<MasonryWallHandle>();
    rerender(
      <MemoryHarness
        wallRef={ref}
        items={makeItems(5)}
        tray={{ hostId: "1", at: 1, count: 3 }}
        onTrayClose={onClose}
      />,
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: "bar" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("分段的墙也能开托盘：托盘落在宿主那一段，页带序号，点别段的条目关托盘并留在原处", () => {
    const onSelection = vi.fn();
    const rename = (list: MemItem[], prefix: string) =>
      list.map((item) => ({ ...item, id: `${prefix}${item.id}`, label: `${prefix}${item.label}` }));
    function SectionTray() {
      const [open, setOpen] = useState(true);
      return (
        <MemoryHarness
          sections={[
            { key: "a", items: rename(makeItems(2), "a") },
            { key: "b", items: rename(makeItems(4), "b") },
          ]}
          initial={["b1"]}
          tray={open ? { hostId: "b1", at: 3, count: 2 } : null}
          onTrayClose={() => setOpen(false)}
          onSelection={onSelection}
        />
      );
    }
    render(<SectionTray />);
    const tray = document.querySelector<HTMLElement>("[data-wall-tray]")!;
    expect(tray).not.toBeNull();
    // 托盘在第二段：在第一段两格之下，按画布坐标定位。
    const firstSectionBottom = Math.max(
      ...["a0", "a1"].map((id) => parseFloat(itemEl(id).style.top) + parseFloat(itemEl(id).style.height)),
    );
    expect(parseFloat(tray.style.top)).toBeGreaterThan(firstSectionBottom);
    // 托盘里的两页带页角的勾，其余条目没有。
    expect(screen.getByRole("button", { name: "check-b1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "check-b2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "check-b0" })).toBeNull();

    // 焦点在托盘里时 Ctrl+A 只选托盘的两页。
    fireEvent.keyDown(itemEl("b2"), { key: "a", ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(["b1", "b2"]);

    // 点别段的条目：托盘关上，选中它，宿主之外的页从选择里去掉。
    fireEvent.click(itemEl("a0"));
    expect(document.querySelector("[data-wall-tray]")).toBeNull();
    expect(onSelection).toHaveBeenLastCalledWith(["a0"]);
  });
  it("不跑重排动画的分段墙关托盘时，点到的条目也留在屏幕原处", () => {
    function SectionTray() {
      const [open, setOpen] = useState(true);
      return (
        <MemoryHarness
          sections={[{ key: "b", items: makeItems(12, (i) => (i === 0 ? 400 : 100)) }]}
          tray={open ? { hostId: "1", at: 1, count: 4 } : null}
          onTrayClose={() => setOpen(false)}
          animateReflow={false}
        />
      );
    }
    render(<SectionTray />);
    const scroller = document.querySelector<HTMLElement>(".mem-wall")!;
    const target = itemEl("9");
    scroller.scrollTop = 700;
    const before = parseFloat(target.style.top) - scroller.scrollTop;
    fireEvent.click(target);
    expect(document.querySelector("[data-wall-tray]")).toBeNull();
    expect(parseFloat(itemEl("9").style.top) - scroller.scrollTop).toBeCloseTo(before, 0);
  });
});

it("restores focus to a virtualized replacement after closing the viewer", () => {
  const items = makeItems(400);
  const wall = (suspended: boolean) => (
    <MasonryWall
      items={items}
      suspended={suspended}
      selection={{
        selected: new Set(["page"]),
        onSelectionChange: vi.fn(),
        onActivate: vi.fn(),
        resolveReturnTarget: () => "380",
      }}
      cardAdapter={{ renderCard: ({ item, itemProps }) => <div key={item.id} tabIndex={0} {...itemProps} /> }}
    />
  );
  const { rerender } = render(wall(true));
  expect(itemEl("380")).toBeNull();
  rerender(wall(false));
  expect(focusedId()).toBe("380");
  fireEvent.keyDown(itemEl("380"), { key: "ArrowRight", shiftKey: true });
  expect(focusedId()).toBe("381");
});

it("leaves composition keys to the IME", () => {
  const activate = vi.fn();
  render(<MemoryHarness onActivate={activate} />);
  itemEl("0").focus();
  fireEvent.keyDown(itemEl("0"), { key: "Enter", isComposing: true });
  fireEvent.keyDown(itemEl("0"), { key: "ArrowRight", keyCode: 229 });
  expect(activate).not.toHaveBeenCalled();
  expect(focusedId()).toBe("0");
});
