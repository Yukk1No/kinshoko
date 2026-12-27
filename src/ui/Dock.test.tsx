import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FolderInput, X } from "kubai-icons-react/line";
import { visualElementStore } from "motion/react";
import { Dock } from "./Dock";
import { MenuItem } from "./Menu";
import { resize, setMedia } from "../test/platform";

const trayDock = () =>
  render(
    <Dock
      label="查看"
      onSelect={() => {}}
      items={[
        {
          id: "ground",
          label: "背景",
          icon: <X size={16} strokeWidth={1.75} trigger="parent" />,
          trayValue: "grey",
          tray: [
            { id: "grey", label: "浅灰", icon: <X size={16} strokeWidth={1.75} trigger="parent" /> },
            { id: "dark", label: "深色", icon: <X size={16} strokeWidth={1.75} trigger="parent" /> },
          ],
        },
      ]}
    />,
  );
const tray = () => document.querySelector<HTMLElement>(".k-dock-tray");
const tip = () => document.querySelector<HTMLElement>(".k-dock-tip");

it("moves the focused tool's label when the dock relays out", () => {
  trayDock();
  const dock = screen.getByRole("toolbar", { name: "查看" });
  const button = screen.getByRole("button", { name: "背景" });
  const cell = button.parentElement!;
  let left = 48;
  Object.defineProperty(cell, "offsetLeft", { get: () => left });
  Object.defineProperty(cell, "offsetWidth", { value: 40 });

  fireEvent.focus(button);
  expect(tip()?.style.left).toBe("68px");

  left = 8;
  act(() => resize(dock));
  expect(tip()?.style.left).toBe("28px");
});

describe("Dock 抽屉进出对称（#455）", () => {
  it("关上时抽屉先缩回按钮再卸载；缩回途中不叠出悬停标签，缩回后才出现", async () => {
    trayDock();
    const button = screen.getByRole("button", { name: "背景" });
    fireEvent.mouseEnter(button.closest(".k-dock-cell")!);
    fireEvent.click(button);
    expect(tray()).toBeTruthy();
    await waitFor(() => expect(tip()).toBeNull());
    fireEvent.click(button);
    expect(tray()).toBeTruthy();
    expect(tip()).toBeNull();
    await waitFor(() => expect(tray()).toBeNull());
    await waitFor(() => expect(tip()?.textContent).toContain("背景"));
  });

  it("减弱动效下直接到终态：打开当场不透明、不偏移，关上马上卸载", async () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    trayDock();
    const button = screen.getByRole("button", { name: "背景" });
    fireEvent.click(button);
    expect(tray()!.style.opacity).toBe("1");
    expect(tray()!.style.transform).toBe("none");
    fireEvent.click(button);
    await act(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    expect(tray()).toBeNull();
  });
});

describe("Dock 里点开菜单的项（#180）", () => {
  it("点开后向上弹出菜单，选中菜单项；其他项照常调用 onSelect", async () => {
    const put = vi.fn();
    const onSelect = vi.fn();
    render(
      <Dock
        label="批量"
        onSelect={onSelect}
        items={[
          {
            id: "put",
            label: "放入文件夹",
            icon: <FolderInput size={16} strokeWidth={1.75} trigger="parent" />,
            menu: <MenuItem onClick={() => put("F1")}>人物</MenuItem>,
          },
          { id: "clear", label: "取消选择", icon: <X size={16} strokeWidth={1.75} trigger="parent" /> },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "放入文件夹" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "人物" }));
    expect(put).toHaveBeenCalledWith("F1");
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "取消选择" }));
    expect(onSelect).toHaveBeenCalledWith("clear");
  });

  it("禁用时点不开，悬停标签带上原因", () => {
    render(
      <Dock
        label="批量"
        onSelect={() => {}}
        items={[
          {
            id: "put",
            label: "放入文件夹",
            note: "还没有文件夹",
            disabled: true,
            icon: <FolderInput size={16} strokeWidth={1.75} trigger="parent" />,
            menu: <MenuItem>人物</MenuItem>,
          },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "放入文件夹" });
    expect(trigger).toHaveProperty("disabled", true);
    fireEvent.click(trigger);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.mouseEnter(trigger.closest(".k-dock-cell")!);
    expect(document.querySelector(".k-dock-tip")?.textContent).toContain("还没有文件夹");
  });
});

describe("去处 Dock（#958）", () => {
  const items = [
    { id: "a", label: "新作", icon: <X size={16} strokeWidth={1.75} trigger="parent" /> },
    { id: "b", label: "推荐", icon: <X size={16} strokeWidth={1.75} trigger="parent" /> },
  ];

  it("普通动效保留悬停提示的共享布局和上移动画", () => {
    setMedia("(prefers-reduced-motion: reduce)", false);
    render(<Dock label="去处" items={items} onSelect={() => {}} />);
    fireEvent.focus(screen.getAllByRole("button")[0]);
    expect(visualElementStore.get(tip()!)!.getProps()).toMatchObject({
      initial: { opacity: 0, y: 4 },
      layoutId: expect.stringContaining("k-dock-tip"),
    });
  });

  it("减弱动效下提示直接显示，鼠标和键盘换项不追随布局，移开立即消失", async () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    render(<Dock label="去处" items={items} onSelect={() => {}} />);
    const [a, b] = screen.getAllByRole("button");
    fireEvent.mouseEnter(a.closest(".k-dock-cell")!);
    expect(tip()?.textContent).toBe("新作");
    expect(tip()?.style.opacity).toBe("1");
    expect(visualElementStore.get(tip()!)!.getProps()).toMatchObject({
      initial: false,
      transition: { duration: 0 },
      layoutId: undefined,
    });
    fireEvent.focus(b);
    expect(tip()?.textContent).toBe("推荐");
    expect(tip()?.style.opacity).toBe("1");
    fireEvent.blur(b);
    await act(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    expect(tip()).toBeNull();
  });

  it("current 时当前项标 aria-current=page，各项不带按下状态", () => {
    render(<Dock label="去处" current value="b" items={items} onSelect={() => {}} />);
    const [a, b] = screen.getAllByRole("button");
    expect([a.getAttribute("aria-current"), b.getAttribute("aria-current")]).toEqual([null, "page"]);
    expect([a.hasAttribute("aria-pressed"), b.hasAttribute("aria-pressed")]).toEqual([false, false]);
  });

  it("默认仍是工具：选中项按下", () => {
    render(<Dock label="工具" value="b" items={items} onSelect={() => {}} />);
    const [a, b] = screen.getAllByRole("button");
    expect([a.getAttribute("aria-pressed"), b.getAttribute("aria-pressed")]).toEqual(["false", "true"]);
    expect(b.hasAttribute("aria-current")).toBe(false);
  });
});

it.each(["背景", "浅灰"])("焦点在%s时只处理未被占用的 Esc", async (name) => {
  trayDock();
  const button = screen.getByRole("button", { name: "背景" });
  expect(fireEvent.keyDown(button, { key: "Escape" })).toBe(true);
  fireEvent.click(button);
  const target = screen.getByRole("button", { name });
  act(() => target.focus());
  const overlay = render(<div role="menu" />);
  expect(fireEvent.keyDown(target, { key: "Escape" })).toBe(true);
  overlay.unmount();
  render(<div role="dialog" className="k-toast" />);
  fireEvent.keyDown(target, { key: "Escape", isComposing: true });
  target.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  fireEvent.keyDown(target, { key: "Escape" });
  expect(document.activeElement).toBe(target);
  expect(fireEvent.keyDown(target, { key: "Escape" })).toBe(false);
  expect(document.activeElement).toBe(button);
  await waitFor(() => expect(tray()).toBeNull());
});
