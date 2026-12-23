import { expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MoreHorizontal, Settings } from "kubai-icons-react/line";
import base from "../styles/base.css?raw";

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

it("播过动作的按钮变成不可用后，悬停时逐段明暗的图标仍由样式画实，不露出停住的淡色", async () => {
  const view = (disabled: boolean) => (
    <button type="button" data-kubai-trigger disabled={disabled}>
      <MoreHorizontal trigger="parent" />
    </button>
  );
  const { rerender } = render(view(false));
  const button = screen.getByRole("button");
  fireEvent.pointerEnter(button, { pointerType: "mouse" });
  await frames(8);
  fireEvent.pointerLeave(button, { pointerType: "mouse" });
  const parts = [...button.querySelectorAll("[data-vc]")];
  // 动作按真实时间播完再停住，空闲的机器上也要 3 秒多；默认的 5 秒在机器忙时不够。
  await waitFor(() => expect(parts.at(-1)!.getAttribute("opacity")).toBe("0.25"), { timeout: 15_000 });
  // jsdom 模拟不了 :hover：去掉这个条件，就是“正悬停着”。能点时交还给库，不可用时由样式画实。
  const selector = /(\.kubai-line:not\(.*\) \[data-vc\]) \{/.exec(base)![1].replace(":is(:hover, :focus-visible)", "");
  expect(parts.some((part) => part.matches(selector))).toBe(false);
  rerender(view(true));
  expect(parts.every((part) => part.matches(selector))).toBe(true);
});
