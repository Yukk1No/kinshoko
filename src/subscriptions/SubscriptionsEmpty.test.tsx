import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SubscriptionsEmpty } from "./SubscriptionsEmpty";

it.each([false, true])("登录等待状态 %s 下窗口按钮独占右上角，拖窗带只接空白点击", (signingIn) => {
  const { container } = render(
    <SubscriptionsEmpty
      signingIn={signingIn}
      actions={{ cancel: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }}
      setFirstRun={vi.fn()}
    />,
  );
  const band = container.querySelector(".pw-dragband[data-tauri-drag-region]");
  const corner = container.querySelector(".pw-top-island.pw-corner-island");
  expect(band).toBeTruthy();
  expect(corner?.parentElement).toBe(band?.parentElement);
  expect(container.querySelectorAll(".k-win-ctrls")).toHaveLength(1);
  expect(corner?.querySelectorAll("button")).toHaveLength(3);
  expect(corner?.querySelector(".k-win-div")).toBeNull();
  for (const button of container.querySelectorAll(".k-win-btn")) {
    expect(button.closest("[inert], [data-tauri-drag-region]")).toBeNull();
    expect(corner?.contains(button)).toBe(true);
  }
});

it("取消登录后不把焦点留给同一位置的风险说明按钮", () => {
  const setFirstRun = vi.fn();
  function PendingLogin() {
    const [signingIn, setSigningIn] = useState(true);
    return (
      <SubscriptionsEmpty
        signingIn={signingIn}
        actions={{ cancel: () => setSigningIn(false), signIn: vi.fn(), signOut: vi.fn() }}
        setFirstRun={setFirstRun}
      />
    );
  }
  render(<PendingLogin />);
  const cancel = screen.getByRole("button", { name: "取消" });
  cancel.focus();
  expect(document.activeElement).toBe(cancel);
  fireEvent.click(cancel);
  const risks = screen.getByRole("button", { name: "风险说明" });
  expect(risks).not.toBe(cancel);
  expect(cancel.isConnected).toBe(false);
  expect(document.activeElement).not.toBe(risks);
  expect(setFirstRun).not.toHaveBeenCalled();
  fireEvent.click(risks);
  expect(setFirstRun).toHaveBeenCalledWith(true);
});
