import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "../App";
import { SideSheet } from "./WindowSheets";
import { DRAG_IMAGES } from "../wall/wallShared";
import { SPRING_OPEN_MS } from "../library/WorkspacePane";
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

describe("工作区侧栏的固定与抽屉", () => {
  it("收起并排的侧栏：纸滑走、左边留下把手，侧栏立刻不可操作；以后是抽屉，图库控件只有侧栏里这一套", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const pane = screen.getByRole("complementary", { name: "文件夹" });
    const desk = shownDesk();
    const width = desk.style.getPropertyValue("--sidebar-width");
    expect(width).toBe("256px");
    expect(pane.hasAttribute("data-float")).toBe(false);
    expect(screen.queryByRole("button", { name: "展开侧栏" })).toBeNull();
    fireEvent.click(within(pane).getByRole("button", { name: "收起侧栏" }));
    expect(pane.dataset.collapsed).toBe("true");
    expect(pane.hasAttribute("inert")).toBe(true);
    // 收起的一刻就脱离并排：墙宽只扣把手，之后开合不再变。纸本身的宽度不变，只平移出去。
    expect(pane.hasAttribute("data-float")).toBe(true);
    expect(desk.style.getPropertyValue("--sidebar-width")).toBe(width);
    expect(localStorage.getItem("kinshoko.sidebar.pinned")).toBe("0");
    const handle = screen.getByRole("button", { name: "展开侧栏" });
    expect(handle.matches(".sidebar-handle")).toBe(true);
    expect(handle.getAttribute("aria-expanded")).toBe("false");
    const pickers = document.querySelectorAll('[aria-label="打开、新建或管理图库"]');
    expect(pickers).toHaveLength(1);
    expect(pane.contains(pickers[0])).toBe(true);
  });

  it("点把手，侧栏从把手上抽出、盖在墙上；Esc 收回，点“固定侧栏”回到并排", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const pane = screen.getByRole("complementary", { name: "文件夹" });
    fireEvent.click(within(pane).getByRole("button", { name: "收起侧栏" }));
    const scrim = () => document.querySelector<HTMLElement>(".pane-scrim");
    expect(scrim()?.hasAttribute("data-open")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "展开侧栏" }));
    expect(pane.dataset.collapsed).toBe("false");
    expect(pane.hasAttribute("data-float")).toBe(true);
    expect(scrim()?.hasAttribute("data-open")).toBe(true);
    // 把手留在原处，墙宽不变。
    expect(screen.getByRole("button", { name: "展开侧栏" }).getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(pane.dataset.collapsed).toBe("true");
    expect(pane.hasAttribute("data-float")).toBe(true);

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(pane.dataset.collapsed).toBe("false");
    fireEvent.click(within(pane).getByRole("button", { name: "固定侧栏" }));
    expect(pane.hasAttribute("data-float")).toBe(false);
    expect(pane.dataset.collapsed).toBe("false");
    expect(scrim()).toBeNull();
    expect(screen.queryByRole("button", { name: "展开侧栏" })).toBeNull();
    expect(within(pane).queryByRole("button", { name: "固定侧栏" })).toBeNull();
    expect(document.activeElement).toBe(within(pane).getByRole("button", { name: "收起侧栏" }));
    expect(localStorage.getItem("kinshoko.sidebar.pinned")).toBe("1");
  });

  it("拖着图片悬停在把手上约 0.6 秒，抽屉抽出来能放进文件夹；这一趟拖动结束后收回", async () => {
    localStorage.setItem("kinshoko.sidebar.pinned", "0");
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const pane = document.querySelector<HTMLElement>(".sidebar-slot")!;
    const handle = screen.getByRole("button", { name: "展开侧栏" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const dataTransfer = { types: [DRAG_IMAGES], getData: () => "[]" };
      // 拖的不是图（比如系统里的文字）：不展开。
      fireEvent.dragEnter(handle, { dataTransfer: { types: ["text/plain"], getData: () => "" } });
      act(() => vi.advanceTimersByTime(SPRING_OPEN_MS));
      expect(pane.dataset.collapsed).toBe("true");
      // 没到时间就离开：不展开。
      fireEvent.dragEnter(handle, { dataTransfer });
      act(() => vi.advanceTimersByTime(SPRING_OPEN_MS - 100));
      fireEvent.dragLeave(handle, { dataTransfer });
      act(() => vi.advanceTimersByTime(SPRING_OPEN_MS));
      expect(pane.dataset.collapsed).toBe("true");
      fireEvent.dragEnter(handle, { dataTransfer });
      act(() => vi.advanceTimersByTime(SPRING_OPEN_MS));
      expect(pane.dataset.collapsed).toBe("false");
      fireEvent(window, new Event("dragend"));
      expect(pane.dataset.collapsed).toBe("true");
    } finally {
      vi.useRealTimers();
    }
  });

  it("记得没固定：重开时侧栏收在把手里", async () => {
    localStorage.setItem("kinshoko.sidebar.pinned", "0");
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const pane = document.querySelector<HTMLElement>(".sidebar-slot")!;
    expect(pane.dataset.collapsed).toBe("true");
    expect(pane.hasAttribute("data-float")).toBe(true);
    expect(screen.getByRole("button", { name: "展开侧栏" })).toBeTruthy();
  });

  it("抽屉开着、收着都脱离并排；并排的侧栏不带 data-float", () => {
    const { container, rerender } = render(<SideSheet collapse={{ open: true }} />);
    const aside = container.querySelector("aside")!;
    expect(aside.hasAttribute("data-float")).toBe(false);
    rerender(<SideSheet collapse={{ open: false, docked: false }} />);
    expect(aside.hasAttribute("data-float")).toBe(true);
    expect(aside.dataset.collapsed).toBe("true");
    expect(aside.hasAttribute("inert")).toBe(true);
    rerender(<SideSheet collapse={{ open: true, docked: false }} />);
    expect(aside.hasAttribute("data-float")).toBe(true);
    expect(aside.dataset.collapsed).toBe("false");
    expect(aside.hasAttribute("inert")).toBe(false);
    rerender(<SideSheet collapse={{ open: true, docked: true }} />);
    expect(aside.hasAttribute("data-float")).toBe(false);
  });

  it("把元素交给调用方的 ref", () => {
    let seen: HTMLElement | null = null;
    render(<SideSheet collapse={{ open: true }} ref={(element) => void (seen = element)} />);
    expect(seen).toBeInstanceOf(HTMLElement);
  });
});
