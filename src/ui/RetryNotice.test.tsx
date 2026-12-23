import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { flushEffects, hover } from "../test/hover";
import { tipText } from "../test/tip";
import { RetryNotice } from "./RetryNotice";
import { TIP_DELAY } from "./Tip";

const LONG = "无法读取 E:\\素材\\参考\\2026\\人物\\hands.ksk：文件正被另一个程序占用";

it("两档都是一整块提醒：原因用共用的报错字形，按钮点了就重试", () => {
  const retry = vi.fn();
  const { rerender } = render(<RetryNotice variant="inline" reason="读不出" label="重试" onRetry={retry} />);
  const notice = screen.getByRole("alert");
  expect(notice.className).toBe("k-retry is-inline");
  expect(screen.getByText("读不出").classList.contains("k-error-text")).toBe(true);
  const button = screen.getByRole("button", { name: "重试" });
  expect(button.className).toBe("k-btn is-sm");
  expect(button.getAttribute("aria-describedby")).toBe(screen.getByText("读不出").id);
  fireEvent.click(button);
  expect(retry).toHaveBeenCalledTimes(1);

  rerender(<RetryNotice variant="block" reason="读不出" label="重试" onRetry={retry} />);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("alert").className).toBe("k-retry is-block");
  expect(screen.getByRole("button", { name: "重试" }).className).toBe("k-btn");
});

it("原因上面可以有一行说做成了哪些，一起在提醒里；忙的时候不能再点", () => {
  render(<RetryNotice variant="inline" lead="图库已恢复" reason="设置被占用" label="重试设置" busy />);
  expect(screen.getByRole("alert").textContent).toBe("图库已恢复设置被占用重试设置");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "重试设置" }).disabled).toBe(true);
});

it("两行放得下时悬停不弹，放不下时提示给全文；文字本身一直是全的", async () => {
  render(<RetryNotice variant="inline" reason={LONG} label="重试" />);
  const reason = screen.getByText(LONG);
  flushEffects();
  hover(reason);
  await act(() => new Promise((done) => setTimeout(done, TIP_DELAY + 100)));
  expect(document.querySelector(".k-tip")).toBeNull();
  Object.defineProperty(reason, "scrollHeight", { configurable: true, value: 54 });
  Object.defineProperty(reason, "clientHeight", { configurable: true, value: 36 });
  expect(await tipText(reason)).toBe(LONG);
});

it("提示弹出后留着：原因的 id 由触发器登记，按钮仍用它指向原因", async () => {
  render(<RetryNotice variant="inline" reason={LONG} label="重试" />);
  const reason = screen.getByText(LONG);
  Object.defineProperty(reason, "scrollHeight", { configurable: true, value: 54 });
  Object.defineProperty(reason, "clientHeight", { configurable: true, value: 36 });
  expect(await tipText(reason)).toBe(LONG);
  await act(() => new Promise((done) => setTimeout(done, 100)));
  expect(document.querySelector(".k-tip")?.textContent).toBe(LONG);
  expect(screen.getByRole("button", { name: "重试" }).getAttribute("aria-describedby")).toBe(reason.id);
});
