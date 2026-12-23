import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { flushEffects } from "../test/hover";
import { Name } from "./Name";
import { RetryNotice } from "./RetryNotice";
import { TIP_DELAY } from "./Tip";

/**
 * 真实鼠标移进来时，`pointerover` 与 `mouseenter` 在同一次输入里紧挨着派发，中间等不到 React 的下一次渲染。
 * `fireEvent` 每派发一次就把渲染做完，看不出提示启用晚了，所以放进同一个 act。
 */
async function firstHover(el: HTMLElement) {
  flushEffects();
  await act(async () => {
    el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    el.dispatchEvent(new MouseEvent("mouseenter"));
    el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    await new Promise((done) => setTimeout(done, TIP_DELAY + 150));
  });
  return document.querySelector(".k-tip")?.textContent ?? null;
}

const size = (el: HTMLElement, sizes: Record<string, number>) => {
  for (const [key, value] of Object.entries(sizes)) Object.defineProperty(el, key, { configurable: true, value });
};

it("名字被截断：第一次悬停就给全名", async () => {
  render(<Name>委托：晴天少女</Name>);
  const name = screen.getByText("委托：晴天少女");
  size(name, { scrollWidth: 90, clientWidth: 40 });
  expect(await firstHover(name)).toBe("委托：晴天少女");
});

it("原因超过两行：第一次悬停就给全文", async () => {
  render(<RetryNotice variant="inline" reason="文件正被另一个程序占用" label="重试" />);
  const reason = screen.getByText("文件正被另一个程序占用");
  size(reason, { scrollHeight: 54, clientHeight: 36 });
  expect(await firstHover(reason)).toBe("文件正被另一个程序占用");
});

it("没有截断：悬停不弹", async () => {
  render(<Name>练习</Name>);
  const name = screen.getByText("练习");
  size(name, { scrollWidth: 40, clientWidth: 40 });
  expect(await firstHover(name)).toBeNull();
});
