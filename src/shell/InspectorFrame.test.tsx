// 详情面板的外框（图片页与订阅页共用）：收起、拖宽和宽度写在哪里在这里测一次，两页的测试只管内容。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef, type RefObject, useState } from "react";
import { InspectorFrame, useInspectorDrag } from "./InspectorFrame";

let saved: number[];
let collapsed: number;
beforeEach(() => {
  saved = [];
  collapsed = 0;
  vi.stubGlobal("innerWidth", 1600);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 像两个页面那样用外框：开合与宽度由调用方保存，保存后的宽度再交回外框。 */
function Harness({
  initial = true,
  floating = false,
  ownWidth,
  panelRef,
  onRestoreFocus,
}: {
  initial?: boolean;
  floating?: boolean;
  ownWidth?: boolean;
  panelRef?: RefObject<HTMLElement | null>;
  onRestoreFocus?: () => void;
}) {
  const [open, setOpen] = useState(initial);
  const [width, setWidth] = useState<number | undefined>(undefined);
  const drag = useInspectorDrag(width);
  return (
    <>
      <InspectorFrame
        ref={panelRef}
        onRestoreFocus={onRestoreFocus}
        open={open}
        floating={floating}
        drag={drag}
        onWidth={(next) => {
          saved.push(next);
          setWidth(next);
        }}
        onCollapse={() => {
          collapsed += 1;
          setOpen(false);
        }}
        width={ownWidth ? drag.width : undefined}
        className="extra"
        data-selection="a"
      >
        <p>内容</p>
      </InspectorFrame>
      <output data-testid="resizing">{String(drag.resizing)}</output>
    </>
  );
}

const panel = () => screen.getByRole("complementary", { name: "详情", hidden: true });
const handle = () => within(panel()).getByRole("separator", { name: "调整详情宽度", hidden: true });

it("标题文字和空白能拖窗，调宽手柄与四个按钮保留自己的操作", () => {
  render(<Harness />);
  const head = panel().querySelector(".insp-head")!;
  expect(head.getAttribute("data-tauri-drag-region")).toBe("deep");
  expect(head.querySelector(".insp-title")).toBeTruthy();
  expect(handle().closest("[data-tauri-drag-region]")).toBeNull();
  expect(head.querySelectorAll("button")).toHaveLength(4);
  expect(head.querySelector("button[data-tauri-drag-region], button [data-tauri-drag-region]")).toBeNull();
});

it("开着时能用；点收起按钮后外框还挂着，读屏和键盘进不去，内容留不留由调用方决定", () => {
  render(<Harness />);
  // 收起后读屏读不到面板的名字，所以先拿住它。
  const aside = panel();
  expect(aside.getAttribute("data-collapsed")).toBe("false");
  expect(aside.getAttribute("aria-hidden")).toBe("false");
  expect(aside.hasAttribute("inert")).toBe(false);
  expect(aside.className).toBe("inspector extra");
  expect(aside.getAttribute("data-selection")).toBe("a");
  expect(within(aside).getByText("详情")).toBeTruthy();
  expect(within(aside).getAllByRole("button").length).toBeGreaterThan(1);

  fireEvent.click(within(aside).getByRole("button", { name: "收起详情" }));
  expect(collapsed).toBe(1);
  expect(aside.isConnected).toBe(true);
  expect(aside.getAttribute("data-collapsed")).toBe("true");
  expect(aside.getAttribute("aria-hidden")).toBe("true");
  expect(aside.hasAttribute("inert")).toBe(true);
  // 收起后只剩收起按钮，窗口按钮不画。
  expect(
    within(aside)
      .getAllByRole("button", { hidden: true })
      .map((b) => b.getAttribute("aria-label")),
  ).toEqual(["收起详情"]);
  expect(within(aside).getByText("内容")).toBeTruthy();
});

it("ref 落在面板元素本身上，收起后还是同一个元素（开合过渡要量它的宽度）", () => {
  const panelRef = createRef<HTMLElement>();
  render(<Harness panelRef={panelRef} />);
  const aside = panel();
  expect(panelRef.current).toBe(aside);
  fireEvent.click(within(aside).getByRole("button", { name: "收起详情" }));
  expect(panelRef.current).toBe(aside);
});

it("收起按钮的图标悬停时随按钮变形，读屏只读按钮的名字", () => {
  render(<Harness />);
  const collapse = within(panel()).getByRole("button", { name: "收起详情" });
  expect(collapse.hasAttribute("data-kubai-trigger")).toBe(true);
  const icon = collapse.querySelector("svg");
  expect(icon?.getAttribute("aria-hidden")).toBe("true");
});

it("拖动边缘时只预览、标着正在拖；松手后交给调用方保存一次", () => {
  render(<Harness />);
  expect(handle().getAttribute("aria-valuenow")).toBe("320");
  expect(panel().getAttribute("data-resizing")).toBe("false");
  fireEvent.pointerDown(handle(), { clientX: 1000, button: 0, pointerId: 1 });
  for (const x of [980, 940, 900]) {
    fireEvent.pointerMove(handle(), { clientX: x, pointerId: 1 });
    expect(panel().getAttribute("data-resizing")).toBe("true");
    expect(screen.getByTestId("resizing").textContent).toBe("true");
  }
  expect(handle().getAttribute("aria-valuenow")).toBe("420");
  expect(saved).toEqual([]);
  fireEvent.pointerUp(handle(), { clientX: 900, pointerId: 1 });
  expect(saved).toEqual([420]);
  expect(panel().getAttribute("data-resizing")).toBe("false");
  expect(screen.getByTestId("resizing").textContent).toBe("false");
  expect(handle().getAttribute("aria-valuenow")).toBe("420");
});

it("双击和方向键直接定下宽度，不经过预览", () => {
  render(<Harness />);
  fireEvent.keyDown(handle(), { key: "ArrowLeft" });
  expect(saved).toEqual([336]);
  fireEvent.doubleClick(handle());
  expect(saved).toEqual([336, 320]);
  expect(panel().getAttribute("data-resizing")).toBe("false");
});

it("宽度写在面板自己身上是调用方的选择；不选时外框不写", () => {
  const { unmount } = render(<Harness />);
  expect(panel().style.getPropertyValue("--inspector-width")).toBe("");
  unmount();
  render(<Harness ownWidth />);
  expect(panel().style.getPropertyValue("--inspector-width")).toBe("320px");
  fireEvent.pointerDown(handle(), { clientX: 1000, button: 0, pointerId: 1 });
  fireEvent.pointerMove(handle(), { clientX: 960, pointerId: 1 });
  expect(panel().style.getPropertyValue("--inspector-width")).toBe("360px");
});

it("窄窗口里浮起时带上标记，不浮时不带", () => {
  const { unmount } = render(<Harness />);
  expect(panel().hasAttribute("data-float")).toBe(false);
  unmount();
  render(<Harness floating />);
  expect(panel().hasAttribute("data-float")).toBe(true);
});

it.each([true, false])("收起详情先回焦同页正在看的图，浮动=%s", (floating) => {
  render(
    <>
      <section className="app-body" hidden>
        <div className="viewer" tabIndex={-1} />
      </section>
      <div className="app-body">
        <div className="viewer" inert tabIndex={-1} />
        <div className="viewer" data-testid="active" tabIndex={-1} />
        <Harness floating={floating} />
      </div>
    </>,
  );
  const collapse = screen.getByRole("button", { name: "收起详情" });
  collapse.focus();
  fireEvent.click(collapse);
  expect(document.activeElement).toBe(screen.getByTestId("active"));
});

it.each([true, false])("普通图片墙仍只在浮动详情收起时回焦，浮动=%s", (floating) => {
  const restore = vi.fn();
  render(
    <div>
      <div className="viewer" inert tabIndex={-1} />
      <Harness floating={floating} onRestoreFocus={restore} />
    </div>,
  );
  const collapse = screen.getByRole("button", { name: "收起详情" });
  collapse.focus();
  fireEvent.click(collapse);
  expect(restore).toHaveBeenCalledTimes(floating ? 1 : 0);
});
