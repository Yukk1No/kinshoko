import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NameInput } from "./NameInput";

it("轻提示不挡重命名，Esc 只放弃这一层，输入法和已处理的 Esc 不取消重命名", () => {
  const done = vi.fn();
  const outer = vi.fn();
  render(
    <div role="dialog" onKeyDown={outer}>
      <NameInput label="名称" initial="原名" onDone={done} />
      <div role="dialog" className="k-toast" />
    </div>,
  );
  const input = screen.getByRole("textbox");
  fireEvent.keyDown(input, { key: "Escape", isComposing: true });
  fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
  input.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(done).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(input, { key: "Escape" })).toBe(false);
  expect(done).toHaveBeenCalledExactlyOnceWith(null);
  expect(outer).not.toHaveBeenCalled();
});

it.each(["menu", "dialog"])("焦点尚在输入框时让上层 %s 先处理 Esc", (role) => {
  const done = vi.fn();
  render(
    <>
      <NameInput label="名称" initial="原名" onDone={done} />
      <div role={role} />
    </>,
  );
  expect(fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" })).toBe(true);
  expect(done).not.toHaveBeenCalled();
});
