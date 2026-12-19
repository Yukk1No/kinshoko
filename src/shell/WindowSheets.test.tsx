import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "../App";
import { PaneLayout, SideSheet } from "./WindowSheets";
import { backend, library } from "../App.fixtures";
import { cssRule } from "../ui/cssRule";
import frame from "./frame.css?raw";

// 还没有图库时的整页与图片页铺在同一块桌面、用同一种左边的纸（#967）。jsdom 不排版，所以“面板沉到纸底”拆成两半：
// 样式表里这条规则让面板占满余下的高度，界面上两种侧栏里的面板都落在这条规则的选择器上。
const PANEL = ".side-sheet > :is(.capture-history-area, .reference-groups)";

/** 正在显示的那块桌面：图库工作区在没有图库时藏着但不卸载，不能拿第一块。 */
function shownDesk(): HTMLElement {
  const desks = [...document.querySelectorAll<HTMLElement>(".app-column > .app-workspace:not([hidden]) > .app-body")];
  expect(desks).toHaveLength(1);
  return desks[0];
}

/** 桌面上的纸，依次是标签名与它是哪一张。 */
function sheets(desk: HTMLElement): string[] {
  return [...desk.querySelectorAll(".side-sheet, .app-main")].map(
    (el) => `${el.tagName.toLowerCase()}${el.matches(".side-sheet") ? ".side-sheet" : ".app-main"}`,
  );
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
  it("收起时纸里按收起前的宽度排，主区盖住标题行；侧栏立刻不可操作，图库控件只有侧栏里这一套", async () => {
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
    expect(desk.style.getPropertyValue("--sidebar-width")).toBe(width);
    const slot = desk.querySelector<HTMLElement>(".main-shadow")!;
    expect(slot.style.getPropertyValue("--sidebar-offset")).toBe("0px");
    expect(!!slot.querySelector(".main-clip > .app-main")).toBe(true);
    expect(desk.querySelector(".pane-scrim")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开侧栏" }));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(pane.dataset.collapsed).toBe("false");
    expect(desk.style.getPropertyValue("--sidebar-width")).toBe(width);
    expect(slot.style.getPropertyValue("--sidebar-offset")).toBe(width);
    const pickers = document.querySelectorAll('[aria-label="打开、新建或管理图库"]');
    expect(pickers).toHaveLength(1);
    expect(pane.contains(pickers[0])).toBe(true);
  });

  it("窄窗口开合与回到并排共用同一张纸，不需占位", () => {
    const sheet = (open: boolean, floating = false) => (
      <PaneLayout value={{ open, floating, sidebar: 0, inset: 0, panelSlide: null }}>
        <SideSheet />
      </PaneLayout>
    );
    const { container, rerender } = render(sheet(true, true));
    const aside = container.querySelector("aside")!;
    expect(aside.hasAttribute("data-float")).toBe(true);
    rerender(sheet(false));
    expect(aside.hasAttribute("data-float")).toBe(false);
    expect(aside.hasAttribute("inert")).toBe(true);
    rerender(sheet(true));
    expect(container.querySelector("aside")).toBe(aside);
    expect(aside.nextElementSibling).toBeNull();
    expect(aside.hasAttribute("inert")).toBe(false);
  });

  it("把元素交给调用方的 ref", () => {
    let seen: HTMLElement | null = null;
    render(<SideSheet ref={(element) => void (seen = element)} />);
    expect(seen).toBeInstanceOf(HTMLElement);
  });
});
