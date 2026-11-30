// 参考组命名表单的 Esc（#849）：输入法选字时的 Esc 属于输入法，不取消表单；普通 Esc 只取消表单，不再往外传。
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { GroupNameForm } from "./GroupNameForm";

const composing: KeyboardEventInit[] = [{ isComposing: true }, { keyCode: 229 }];

function setup(busy = false) {
  const onCancel = vi.fn();
  const outer = vi.fn();
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: 测试里代表外层（对话框、页面快捷键）收到的按键
    <div onKeyDown={outer}>
      <GroupNameForm
        title="参考组"
        label="名称"
        value="草稿"
        onChange={() => {}}
        onSubmit={() => {}}
        onCancel={onCancel}
        busy={busy}
      />
    </div>,
  );
  const press = (init: KeyboardEventInit = {}) => fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape", ...init });
  return { onCancel, outer, press };
}

it("输入法选字时按 Esc 不取消表单，也不传到外层", () => {
  const { onCancel, outer, press } = setup();
  for (const init of composing) press(init);
  expect(onCancel).not.toHaveBeenCalled();
  expect(outer).not.toHaveBeenCalled();
});

it("普通 Esc 取消表单，阻止默认行为，不传到外层", () => {
  const { onCancel, outer, press } = setup();
  expect(press()).toBe(false);
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(outer).not.toHaveBeenCalled();
});

it("正在保存时 Esc 不取消", () => {
  const { onCancel, press } = setup(true);
  press();
  expect(onCancel).not.toHaveBeenCalled();
});
