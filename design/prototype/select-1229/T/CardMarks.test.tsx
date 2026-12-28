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

it("墙上未选时不用选中的勾，切换后保留同一个按钮", () => {
  const mark = (checked: boolean) => <CardCheck id="a" checked={checked} label="选择" onToggle={() => {}} />;
  const { rerender } = render(mark(false));
  const button = screen.getByRole("checkbox");
  const glyph = () => button.querySelector("svg")?.innerHTML;
  const empty = glyph();
  expect(empty).toBeTruthy();
  rerender(mark(true));
  expect(screen.getByRole("checkbox")).toBe(button);
  expect(button.getAttribute("aria-checked")).toBe("true");
  expect(glyph()).toBeTruthy();
  expect(glyph()).not.toEqual(empty);
});
