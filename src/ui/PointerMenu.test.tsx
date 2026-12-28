import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MenuItem, MenuSubmenu, PointerMenu } from "./Menu";

afterEach(cleanup);

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function show() {
  const onClose = vi.fn();
  const onPick = vi.fn();
  render(
    <>
      <div data-testid="outside" />
      <PointerMenu point={{ x: 10, y: 10 }} label="主菜单" onClose={onClose}>
        <MenuSubmenu label="背景">
          <MenuItem onClick={onPick}>灰</MenuItem>
        </MenuSubmenu>
        <MenuItem>别的</MenuItem>
      </PointerMenu>
    </>,
  );
  return { onClose, onPick, trigger: screen.getByRole("menuitem", { name: "背景" }) };
}

describe("从一点弹出的菜单，主菜单与子菜单是一个整体（#309）", () => {
  it("悬停在带子菜单的项上：展开子菜单，主菜单不关", async () => {
    const { onClose, trigger } = show();
    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
    fireEvent.mouseEnter(trigger);
    fireEvent.pointerMove(trigger, { pointerType: "mouse" });
    fireEvent.mouseMove(trigger);
    expect(await screen.findByRole("menuitem", { name: "灰" })).toBeTruthy();
    expect(screen.getByRole("menu", { name: "主菜单" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("从触发项移进子菜单再选一项：移动途中两层都不收", async () => {
    // 触发项在左，子菜单贴在它右边；jsdom 没有布局，按真实摆放给出矩形，让悬停的安全区按几何判断。
    const rect = (x: number, y: number, w: number, h: number) => DOMRect.fromRect({ x, y, width: w, height: h });
    const boxes = new Map<Element, DOMRect>();
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      for (const [el, box] of boxes)
        if (el === this || (el.parentElement === this && this.classList.contains("k-positioner"))) return box;
      return rect(0, 0, 0, 0);
    });
    try {
      const { onClose, onPick, trigger } = show();
      const outside = screen.getByTestId("outside");
      boxes.set(trigger, rect(0, 100, 200, 30));
      const at = (x: number, y: number) => ({ clientX: x, clientY: y, pointerType: "mouse" as const });
      fireEvent.pointerEnter(trigger, at(100, 115));
      fireEvent.mouseEnter(trigger, at(100, 115));
      fireEvent.pointerMove(trigger, at(150, 115));
      fireEvent.mouseMove(trigger, at(150, 115));
      await wait(150);
      const sub = await screen.findByRole("menu", { name: /^背景/ });
      boxes.set(sub, rect(202, 100, 120, 300));
      fireEvent.pointerLeave(trigger, { ...at(201, 116), relatedTarget: outside });
      fireEvent.mouseLeave(trigger, { ...at(201, 116), relatedTarget: outside });
      fireEvent.mouseMove(outside, at(202, 118));
      const item = within(sub).getByRole("menuitem", { name: "灰" });
      boxes.set(item, rect(202, 250, 120, 28));
      for (const target of [sub, item]) {
        fireEvent.pointerEnter(target, at(220, 260));
        fireEvent.mouseEnter(target, at(220, 260));
        fireEvent.pointerMove(target, at(220, 262));
        fireEvent.mouseMove(target, at(220, 262));
      }
      await wait(300);
      expect(screen.getByRole("menu", { name: "主菜单" })).toBeTruthy();
      expect(screen.getByRole("menu", { name: /^背景/ })).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(item);
      expect(onPick).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});
