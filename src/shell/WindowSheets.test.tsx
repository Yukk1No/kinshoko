import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "../App";
import { SideSheet } from "./WindowSheets";
import { backend, library } from "../App.fixtures";
import { cssRule } from "../ui/cssRule";
import frame from "./frame.css?raw";

// 还没有图库时的整页与图片页铺在同一块桌面、用同一种左边的纸（#967）。jsdom 不排版，所以“面板沉到纸底”拆成两半：
// 样式表里这条规则让面板占满余下的高度，界面上两种侧栏里的面板都落在这条规则的选择器上。
const PANEL = ".side-sheet > :is(.capture-history, .reference-groups)";

/** 正在显示的那块桌面：图库工作区在没有图库时藏着但不卸载，不能拿第一块。 */
function shownDesk(): HTMLElement {
  const desks = [...document.querySelectorAll<HTMLElement>(".app-column > .app-workspace:not([hidden]) > .app-body")];
  expect(desks).toHaveLength(1);
  return desks[0];
}

/** 桌面上的纸，依次是标签名与它是哪一张。 */
function sheets(desk: HTMLElement): string[] {
  return [...desk.children]
    .filter((el) => el.matches(".side-sheet, .app-main"))
    .map((el) => `${el.tagName.toLowerCase()}${el.matches(".side-sheet") ? ".side-sheet" : ".app-main"}`);
}

async function openGroups() {
  const nav = screen.getByRole("navigation", { name: "主导航" });
  fireEvent.click(within(nav).getByRole("button", { name: "参考组" }));
  return screen.findByRole("complementary", { name: "参考组" });
}

describe("窗口的三张纸（#967）", () => {
  it("面板占满侧栏余下的高度", () => {
    expect(cssRule(frame, ".side-sheet")).toMatchObject({ display: "flex", "flex-direction": "column" });
    expect(cssRule(frame, PANEL)).toMatchObject({ flex: "1", "min-height": "0" });
  });

  it("还没有图库时，参考组在与图片页同一种桌面与纸上；这张纸是静态的，不带工作区侧栏的开合与拖放", async () => {
    backend(null);
    render(<App />);
    await screen.findByRole("heading", { name: "欢迎使用 Kinshoko" });
    const pane = await openGroups();
    const desk = shownDesk();
    expect(sheets(desk)).toEqual(["aside.side-sheet", "main.app-main"]);
    expect(pane.parentElement).toBe(desk);
    expect(pane.matches(".sidebar-slot")).toBe(false);
    expect(pane.hasAttribute("data-collapsed")).toBe(false);
    expect(pane.querySelector(":scope > .reference-groups")?.matches(PANEL)).toBe(true);
  });

  it("有图库时，参考组在同样的桌面与纸上，侧栏另带开合（.sidebar-slot）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const pane = await openGroups();
    const desk = shownDesk();
    expect(sheets(desk)).toEqual(["aside.side-sheet", "main.app-main"]);
    expect(pane.parentElement).toBe(desk);
    expect(pane.matches(".sidebar-slot")).toBe(true);
    expect(pane.dataset.collapsed).toBe("false");
    expect(pane.querySelector(":scope > .reference-groups")?.matches(PANEL)).toBe(true);
  });
});

describe("收起工作区侧栏（Orca #193）", () => {
  it("收起时纸里按收起前的宽度排，标题行整组随纸裁走；侧栏立刻不可操作，图库控件只有侧栏里这一套", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const pane = screen.getByRole("complementary", { name: "文件夹" });
    const desk = shownDesk();
    const width = desk.style.getPropertyValue("--sidebar-width");
    expect(width).toBe("256px");
    fireEvent.click(within(pane).getByRole("button", { name: "收起侧栏" }));
    expect(pane.dataset.collapsed).toBe("true");
    expect(pane.hasAttribute("inert")).toBe(true);
    // 纸自己的宽度由 [data-collapsed] 收到 0；里面的标题行与面板读的这个宽度不跟着变成 0，收起按钮不被挤到左边。
    expect(desk.style.getPropertyValue("--sidebar-width")).toBe(width);
    const pickers = document.querySelectorAll('[aria-label="打开、新建或管理图库"]');
    expect(pickers).toHaveLength(1);
    expect(pane.contains(pickers[0])).toBe(true);
  });

  /** 在侧栏上起一段假的 width 过渡（jsdom 不跑 CSS 过渡）。 */
  const widthTransition = (aside: HTMLElement) =>
    Object.assign(aside.animate([], { duration: 260 }), { transitionProperty: "width" });
  const transitionEvent = (aside: HTMLElement, type: string) =>
    act(() => {
      aside.dispatchEvent(new TransitionEvent(type, { propertyName: "width", bubbles: true }));
    });

  it("窄窗口里浮起的侧栏收回时，退场过渡播完前仍浮在墙上，不回到并排里挤图片墙", () => {
    const { container, rerender } = render(<SideSheet collapse={{ open: true, floating: true }} />);
    const aside = container.querySelector("aside")!;
    expect(aside.hasAttribute("data-float")).toBe(true);
    widthTransition(aside);
    rerender(<SideSheet collapse={{ open: false, floating: false }} />);
    expect(aside.hasAttribute("data-float")).toBe(true);
    expect(aside.dataset.collapsed).toBe("true");
    expect(aside.hasAttribute("inert")).toBe(true);
    // 别的属性的过渡结束不算。
    act(() => {
      aside.dispatchEvent(new TransitionEvent("transitionend", { propertyName: "opacity", bubbles: true }));
    });
    expect(aside.hasAttribute("data-float")).toBe(true);
    transitionEvent(aside, "transitionend");
    expect(aside.hasAttribute("data-float")).toBe(false);
  });

  it("退场过渡被取消、没有接替的宽度过渡时也落回", () => {
    const { container, rerender } = render(<SideSheet collapse={{ open: true, floating: true }} />);
    const aside = container.querySelector("aside")!;
    const closing = widthTransition(aside);
    rerender(<SideSheet collapse={{ open: false, floating: false }} />);
    closing.cancel();
    transitionEvent(aside, "transitioncancel");
    expect(aside.hasAttribute("data-float")).toBe(false);
  });

  it("展开还没播完就收回：旧过渡的取消不算退场结束，新的收起过渡播完才落回", () => {
    const { container, rerender } = render(<SideSheet collapse={{ open: true, floating: true }} />);
    const aside = container.querySelector("aside")!;
    const opening = widthTransition(aside);
    rerender(<SideSheet collapse={{ open: false, floating: false }} />);
    // Chromium 取消展开的过渡、同时开始收起的过渡，取消事件到达时新过渡已经在跑。
    opening.cancel();
    const closing = widthTransition(aside);
    transitionEvent(aside, "transitioncancel");
    expect(aside.hasAttribute("data-float")).toBe(true);
    closing.finish();
    transitionEvent(aside, "transitionend");
    expect(aside.hasAttribute("data-float")).toBe(false);
  });

  it("没有退场过渡（减弱动效、整页藏着）时立刻落回，不留在浮起的样子", () => {
    const { container, rerender } = render(<SideSheet collapse={{ open: true, floating: true }} />);
    const aside = container.querySelector("aside")!;
    rerender(<SideSheet collapse={{ open: false, floating: false }} />);
    expect(aside.hasAttribute("data-float")).toBe(false);
  });

  it("退场中又点开：按这次的开合来，不留退场的浮起", () => {
    const { container, rerender } = render(<SideSheet collapse={{ open: true, floating: true }} />);
    const aside = container.querySelector("aside")!;
    widthTransition(aside);
    rerender(<SideSheet collapse={{ open: false, floating: false }} />);
    rerender(<SideSheet collapse={{ open: true, floating: false }} />);
    expect(aside.hasAttribute("data-float")).toBe(false);
    expect(aside.hasAttribute("inert")).toBe(false);
  });

  it("窗口变宽、侧栏开着回到并排时不留浮起", () => {
    const { container, rerender } = render(<SideSheet collapse={{ open: true, floating: true }} />);
    const aside = container.querySelector("aside")!;
    widthTransition(aside);
    rerender(<SideSheet collapse={{ open: true, floating: false }} />);
    expect(aside.hasAttribute("data-float")).toBe(false);
  });

  it("把元素交给调用方的 ref", () => {
    let seen: HTMLElement | null = null;
    render(<SideSheet collapse={{ open: true }} ref={(element) => void (seen = element)} />);
    expect(seen).toBeInstanceOf(HTMLElement);
  });
});
