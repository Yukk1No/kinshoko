// 设置 › 备份 选的备份文件在设置窗里恢复：同一个外框换页，不叠第二个对话框。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { planNames, view } from "../backup/BackupFileRestore.fixtures";
import { closeAllPackages, showPackage, usePackageRequest } from "../backup/kinshokoFile";
import { empty } from "./Backup.fixtures";
import { SettingsPanel } from "./SettingsPanel";
import { backend, resetSettingsTest, tab } from "./SettingsPanel.fixtures";

afterEach(() => {
  resetSettingsTest();
  act(() => closeAllPackages());
});

describe("从备份文件恢复是设置里的二级页", () => {
  const opened = {
    plan_restore_names: planNames(),
    pick_backup_file: "E:/备份.ksk",
    open_package: ({ path }: { path: string }) => ({ kind: "backup" as const, view: view({ path }) }),
    backup_status: empty,
  };
  async function openRestore() {
    fireEvent.click(await screen.findByRole("button", { name: "选文件" }));
    return screen.findByRole("region", { name: "恢复图库" });
  }

  it("在同一个窗里换页，不叠第二个对话框；返回后回到备份页", async () => {
    backend(opened);
    render(<SettingsPanel initialTab="backup" />);
    const page = await openRestore();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(page.closest(".k-settings")).toBeTruthy();
    const back = within(page).getByRole("button", { name: "返回备份" });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(await screen.findByRole("button", { name: "选文件" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("region", { name: "恢复图库" })).toBeNull());
  });

  it("切到别的分页或关掉设置就放弃这份备份", async () => {
    backend(opened);
    const { unmount } = render(<SettingsPanel initialTab="backup" />);
    await openRestore();
    await tab("快捷键");
    await tab("备份");
    expect(screen.queryByRole("region", { name: "恢复图库" })).toBeNull();
    await openRestore();
    unmount();
    render(<SettingsPanel initialTab="backup" />);
    expect(await screen.findByRole("button", { name: "选文件" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "恢复图库" })).toBeNull();
  });

  it.each(["切到别的分页", "关掉设置"])("还在读备份时%s，读完也不再打开，不挡住后来的文件", async (leave) => {
    let read = () => {};
    backend({
      ...opened,
      open_package: ({ path }: { path: string }) =>
        new Promise((resolve) => {
          read = () => resolve({ kind: "backup" as const, view: view({ path }) });
        }),
    });
    const { unmount } = render(<SettingsPanel initialTab="backup" />);
    fireEvent.click(await screen.findByRole("button", { name: "选文件" }));
    await waitFor(() => expect(read.toString()).toContain("resolve"));
    if (leave === "关掉设置") unmount();
    else await tab("快捷键");
    await act(async () => read());

    const later = { kind: "backup" as const, view: view({ path: "E:/另一份.ksk" }) };
    const { result } = renderHook(() => usePackageRequest("window"));
    act(() => showPackage(later));
    expect(result.current).toBe(later);
  });

  it("恢复期间不能返回、不能切走，并告诉设置窗别关", async () => {
    let finish = (_: unknown) => {};
    backend({
      ...opened,
      pick_folder: "D:/新位置",
      restore_backup_file: () =>
        new Promise((_, reject) => {
          finish = () => reject({ code: "restoreCancelled" });
        }),
    });
    window.__KINSHOKO_TEST_PICKS__ = ["D:/新位置"];
    const onBusyChange = vi.fn();
    render(<SettingsPanel initialTab="backup" onBusyChange={onBusyChange} />);
    const page = await openRestore();
    fireEvent.click(within(page).getByRole("button", { name: "选择存放位置" }));
    const start = within(page).getByRole<HTMLButtonElement>("button", { name: "恢复" });
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(true));
    expect(within(page).getByRole<HTMLButtonElement>("button", { name: "返回备份" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "快捷键" }));
    expect(screen.getByRole("region", { name: "恢复图库" })).toBeTruthy();
    await act(async () => finish(null));
    await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false));
  });
});
