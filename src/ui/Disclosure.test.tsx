import { expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Disclosure } from "./Disclosure";

it("平时收起，点开关展开、再点收起；仍是原生 details / summary，箭头不念出来", () => {
  render(
    <Disclosure label="详情">
      <p>编号 1</p>
    </Disclosure>,
  );
  const summary = screen.getByText("详情").closest("summary")!;
  const details = summary.parentElement as HTMLDetailsElement;
  expect(details.tagName).toBe("DETAILS");
  expect(details.open).toBe(false);
  // 键盘能走到：summary 是 details 的第一个子元素，没有改掉 tabindex。
  expect(details.firstElementChild).toBe(summary);
  expect(summary.hasAttribute("tabindex")).toBe(false);
  const arrow = summary.querySelector("svg.kubai-icon-chevron-right")!;
  expect(arrow.getAttribute("aria-hidden")).toBe("true");
  expect(summary.textContent).toBe("详情");

  fireEvent.click(summary);
  expect(details.open).toBe(true);
  fireEvent.click(summary);
  expect(details.open).toBe(false);
});
