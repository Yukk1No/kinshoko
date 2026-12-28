import { expect, it, onTestFinished, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CardCheck, CardMarks } from "./CardMarks";
import { MediaCardFrame } from "./MediaCardFrame";

it("标记层贴着封面：叠纸的卡片让开四周的纸边，只渲染有内容的角", () => {
  const { container } = render(
    <CardMarks
      left={10}
      top={20}
      width={200}
      height={160}
      inset={6}
      corners={{ topStart: <i>12</i>, topEnd: false, bottomEnd: <i>动作</i> }}
    />,
  );
  const layer = container.querySelector<HTMLElement>(".k-marks")!;
  const { left, top, width, height } = layer.style;
  expect([left, top, width, height]).toEqual(["16px", "26px", "188px", "148px"]);
  // 共用墙按角名让标记跟着自己的角滑动。
  expect([...layer.children].map((slot) => [slot.className, (slot as HTMLElement).dataset.wallBadge])).toEqual([
    ["k-media-corner is-topStart", "top-start"],
    ["k-media-corner is-bottomEnd", "bottom-end"],
  ]);
});

it("卡片里面的角不带角名：它随卡片一起动，不再单独滑一遍", () => {
  const { container } = render(<MediaCardFrame corners={{ bottomStart: <i>1/3</i> }} />);
  const slot = container.querySelector<HTMLElement>(".k-media-card-content > .k-media-corner")!;
  expect(slot.className).toBe("k-media-corner is-bottomStart");
  expect(slot.dataset.wallBadge).toBeUndefined();
});

it("右上角未选时显示空圈，选中才显示勾，取消后恢复空圈", () => {
  const props = { id: "a", label: "选择", onToggle: vi.fn() };
  const { rerender } = render(<CardCheck {...props} checked={false} />);
  function expectMark(checked: boolean, icon: string) {
    const button = screen.getByRole("checkbox", { name: "选择", checked });
    const icons = button.querySelectorAll("svg");
    expect(icons).toHaveLength(1);
    expect(icons[0].classList).toContain(`kubai-icon-${icon}`);
    expect(icons[0].getAttribute("aria-hidden")).toBe("true");
  }
  expectMark(false, "circle");
  rerender(<CardCheck {...props} checked />);
  expectMark(true, "check");
  rerender(<CardCheck {...props} checked={false} />);
  expectMark(false, "circle");
});

it("勾只切换选中：点击与 Enter、Space 不传到卡片和墙，也不占 Tab 位", () => {
  const onToggle = vi.fn();
  const outside = vi.fn();
  document.body.addEventListener("click", outside);
  document.body.addEventListener("keydown", outside);
  onTestFinished(() => {
    document.body.removeEventListener("click", outside);
    document.body.removeEventListener("keydown", outside);
  });
  render(<CardCheck id="a" checked label="选择" onToggle={onToggle} />);
  const check = screen.getByRole("checkbox", { name: "选择" });
  expect(check.getAttribute("aria-checked")).toBe("true");
  expect(check.tabIndex).toBe(-1);
  expect(check.dataset.wallControl).toBe("a");
  fireEvent.click(check);
  fireEvent.keyDown(check, { key: "Enter" });
  fireEvent.keyDown(check, { key: " " });
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(outside).not.toHaveBeenCalled();
  // 其余按键照常传出去：Esc、Ctrl+A 仍归墙处理。
  fireEvent.keyDown(check, { key: "Escape" });
  expect(outside).toHaveBeenCalledTimes(1);
});
