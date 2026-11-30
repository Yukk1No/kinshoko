// 新建标签分组那一行的 Esc（#849）：输入法选字时的 Esc 不收起这一行，也不关外面的对话框；普通 Esc 只收起这一行。
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NewGroup } from "./TagGroupsRows";

function setup() {
  const onDone = vi.fn();
  const outer = vi.fn();
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: 测试里代表外层对话框收到的按键
    <div onKeyDown={outer}>
      <NewGroup onDone={onDone} />
    </div>,
  );
  const press = (init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(screen.getAllByRole("textbox")[0], { key: "Escape", ...init });
  return { onDone, outer, press };
}

it("输入法选字时按 Esc 不收起这一行，也不传到外层", () => {
  const { onDone, outer, press } = setup();
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) press(init);
  expect(onDone).not.toHaveBeenCalled();
  expect(outer).not.toHaveBeenCalled();
});

it("普通 Esc 只收起这一行，不传到外层", () => {
  const { onDone, outer, press } = setup();
  expect(press()).toBe(false);
  expect(onDone).toHaveBeenCalledWith(null);
  expect(outer).not.toHaveBeenCalled();
});
