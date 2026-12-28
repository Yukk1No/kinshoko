// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BackupStatus } from "../bindings/BackupStatus";
import type { UnregisteredLibrary } from "../bindings/UnregisteredLibrary";
import { fakeBackend } from "../test/backend";
import { TipProvider } from "../ui/Tip";
import { ToastProvider } from "../ui/Toast";
import { WaitingLibraries } from "./WaitingLibraries";

afterEach(cleanup);

const library = (id: string, name: string): UnregisteredLibrary => ({
  id,
  name,
  root: `D:/恢复/${name}`,
  reason: { code: "message", message: "磁盘已满" },
});
const batch = { restoreId: "r1", libraries: [library("a", "场景"), library("b", "练习")] };
const status = (unregistered: BackupStatus["unregistered"]): BackupStatus => ({
  plan: {
    target: null,
    selection: { kind: "all" },
    lastSuccess: null,
    lastSnapshot: null,
    lastFailure: null,
    due: false,
  },
  running: null,
  lastReport: null,
  packageExport: null,
  restoring: null,
  unregistered,
});
const show = (layout?: "welcome", onError: (error: unknown) => void = () => {}) =>
  render(
    <TipProvider>
      <ToastProvider>
        <WaitingLibraries layout={layout} onError={onError} />
      </ToastProvider>
    </TipProvider>,
  );

describe("恢复好、还没加入列表的图库", () => {
  it("一个图库一行；再次失败写明原因，加入后行随状态消失", async () => {
    let attempts = 0;
    const fake = fakeBackend.typed({
      backup_status: status([batch]),
      retry_restore_registration: () => (++attempts === 1 ? batch : null),
    });
    show();
    const join = await screen.findByRole<HTMLButtonElement>("button", { name: "加入列表：场景" });
    expect(screen.getByRole("button", { name: "加入列表：练习" })).toBeTruthy();
    fireEvent.click(join);
    expect(await screen.findByText("仍未加入列表")).toBeTruthy();
    expect(screen.getAllByText(/磁盘已满/).length).toBeGreaterThan(0);
    await waitFor(() => expect(join.disabled).toBe(false));
    fireEvent.click(join);
    expect(await screen.findByText("已加入图库列表")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("仍未加入列表")).toBeNull());
    expect(fake.calls("retry_restore_registration").map((c) => c.args)).toEqual([
      { restoreId: "r1", libraryIds: ["a", "b"] },
      { restoreId: "r1", libraryIds: ["a", "b"] },
    ]);
    await act(() => emit("backup-status", status([])));
    expect(screen.queryByRole("button", { name: /^加入列表/ })).toBeNull();
  });

  it("从列表移除只移除这一个，并写明文件夹还在哪里", async () => {
    const fake = fakeBackend.typed({ backup_status: status([batch]), forget_restore_registration: null });
    show();
    fireEvent.contextMenu(await screen.findByText("练习"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "从列表移除" }));
    expect(await screen.findByText("D:/恢复/练习")).toBeTruthy();
    expect(fake.calls("forget_restore_registration").map((c) => c.args)).toEqual([{ restoreId: "r1", libraryId: "b" }]);
  });

  it("读不到备份状态时报一次，不当作没有", async () => {
    fakeBackend.typed({ backup_status: () => Promise.reject({ code: "system", detail: "backup.json 读不了" }) });
    const onError = vi.fn();
    show(undefined, onError);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  });

  it("还没有别的图库时在欢迎页写出位置与原因，也能从列表移除", async () => {
    const fake = fakeBackend.typed({ backup_status: status([batch]), forget_restore_registration: null });
    show("welcome");
    expect((await screen.findByRole("list", { name: "已恢复，还没加入列表" })).textContent).toMatch(/场景.*磁盘已满/);
    expect(screen.getAllByRole("button", { name: "加入列表" })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "从列表移除：场景" }));
    expect(await screen.findByText("D:/恢复/场景", { selector: ".k-toast *" })).toBeTruthy();
    expect(fake.calls("forget_restore_registration").map((c) => c.args)).toEqual([{ restoreId: "r1", libraryId: "a" }]);
  });
});
