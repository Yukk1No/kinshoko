import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FirstRunDialog } from "./FirstRunDialog";

it("首次说明先讲账号风险，保留警告图标", () => {
  render(<FirstRunDialog open signedIn={false} onClose={vi.fn()} onSignIn={vi.fn()} />);
  expect(screen.getByText(/把新作收进图库/)).toBeTruthy();
  expect(screen.getByText("暂不支持动图")).toBeTruthy();
  const first = screen.getAllByRole("listitem")[0];
  expect(first.textContent).toContain("账号可能被警告或停用");
  expect(first.textContent).toContain("建议注册一个小号，专门给 Kinshoko 用。");
  expect(first.querySelector("svg")).toBeTruthy();
});
