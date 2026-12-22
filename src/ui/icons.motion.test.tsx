import { expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Settings } from "kubai-icons-react/line";

const frames = async (count: number) => {
  for (let i = 0; i < count; i++) await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
};

// 图标的悬停动作由 kubai-icons-react 播放（design/ui-system/icons.md「悬停动效」）；升级包时靠这里守住控件上的表现。
it.each([
  ["能点", {}, true],
  ["disabled", { disabled: true }, false],
  ["aria-disabled", { "aria-disabled": true }, false],
])("%s 的按钮：悬停时图标动不动", async (_, props, moves) => {
  render(
    <button type="button" data-kubai-trigger {...props}>
      <Settings trigger="parent" />
    </button>,
  );
  const button = screen.getByRole("button");
  const still = button.innerHTML;
  fireEvent.pointerEnter(button, { pointerType: "mouse" });
  await frames(6);
  expect(button.innerHTML !== still).toBe(moves);
});
