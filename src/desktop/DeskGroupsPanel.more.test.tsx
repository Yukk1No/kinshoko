import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  bad,
  changed,
  DAY,
  desk,
  focused,
  group,
  hair,
  ipc,
  lists,
  member,
  NOV_18,
  openSwitcher,
  pane,
  press,
  pressed,
  settle,
  setupPanel,
  show,
} from "./DeskGroupsPanel.fixtures";

// 参考组的菜单（页标题下的“⋯”、名单里一行的“⋯”与右键）与导入参考组包（#592）。
vi.mock("../ipc", async () => (await import("./DeskGroupsPanel.fixtures")).ipcModule);
setupPanel();

const ON_DESK = ["重命名", "收藏", "复制", "移出不在桌面上的", "导出参考组包", "删除"];
const names = async () => (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
const pageMore = () => within(pane()).getByRole("button", { name: "头发 的更多操作" });
/** 页标题下“⋯”里的一项。 */
async function menu(item: string) {
  await press(pageMore());
  await press(await screen.findByRole("menuitem", { name: item }));
}
/** 名单里一行“⋯”里的一项。 */
async function rowMenu(box: HTMLElement, name: string, item: string) {
  await press(within(box).getByRole("button", { name: `${name} 的更多操作` }));
  await press(await screen.findByRole("menuitem", { name: item }));
}

describe("参考组的菜单", () => {
  it("桌面上那组：页标题下的“⋯”、名单里的“⋯”与右键是同一组；跨几天时多一项按天分开", async () => {
    desk.members = [member("m1", { addedAt: NOV_18 }), member("m2", { addedAt: NOV_18 + DAY })];
    await show();
    await press(pageMore());
    expect(await names()).toEqual([...ON_DESK.slice(0, 3), "按天分开", ...ON_DESK.slice(3)]);
    desk.members = [member("m1")];
    await changed();
    await waitFor(async () => expect(await names()).toEqual(ON_DESK));
  });

  it("名单里：桌面上那组同一组菜单，别的组没有移出与按天分开", async () => {
    await show(lists({ recent: [hair, group("g2", "手部")] }));
    const box = await openSwitcher();
    fireEvent.contextMenu(within(box).getByRole("button", { name: "头发" }));
    expect(await names()).toEqual(ON_DESK);
    fireEvent.keyDown(await screen.findByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // Esc 只收菜单，名单还在。
    expect(screen.getByRole("dialog", { name: "参考组" })).toBe(box);
    await press(within(box).getByRole("button", { name: "手部 的更多操作" }));
    expect(await names()).toEqual(["重命名", "收藏", "复制", "导出参考组包", "删除"]);
  });

  it("收藏、取消收藏；复制出的叫“某某 副本”", async () => {
    await show(lists({ favorites: [group("g2", "手部")] }));
    await menu("收藏");
    expect(ipc.favorite).toHaveBeenCalledWith("g1", true);
    await menu("复制");
    expect(ipc.duplicate).toHaveBeenCalledWith("g1", "头发 副本");
    await rowMenu(await openSwitcher(), "手部", "取消收藏");
    expect(ipc.favorite).toHaveBeenLastCalledWith("g2", false);
  });

  it("重命名桌面上那组：在标题处改，保存后收起，焦点回到页标题；留空也能保存（#588）", async () => {
    await show();
    await menu("重命名");
    fireEvent.change(screen.getByLabelText("参考组名称"), { target: { value: "头发 2" } });
    await pressed("保存");
    expect(ipc.rename).toHaveBeenCalledWith("g1", "头发 2");
    expect(screen.queryByLabelText("参考组名称")).toBeNull();
    await settle();
    expect(focused()).toBe("头发");
    await menu("重命名");
    fireEvent.change(screen.getByLabelText("参考组名称"), { target: { value: "" } });
    await pressed("保存");
    expect(ipc.rename).toHaveBeenLastCalledWith("g1", "");
  });

  it("重命名名单里别的组：就在那一行里改，名单不收起，焦点回到那一行", async () => {
    await show(lists({ recent: [hair, group("g2", "手部")] }));
    const box = await openSwitcher();
    await rowMenu(box, "手部", "重命名");
    fireEvent.change(within(box).getByLabelText("参考组名称"), { target: { value: "手" } });
    await press(within(box).getByRole("button", { name: "保存" }));
    expect(ipc.rename).toHaveBeenCalledWith("g2", "手");
    await waitFor(async () => {
      await settle();
      expect(focused()).toBe("手部");
    });
    expect(box.contains(document.activeElement)).toBe(true);
  });

  it("删除不先确认，给带“撤销”的提示；撤销把参考组放回", async () => {
    await show();
    await menu("删除");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(ipc.remove).toHaveBeenCalledWith("g1");
    await press(await screen.findByRole("button", { name: "撤销" }));
    expect(ipc.restore).toHaveBeenCalledWith({ groupId: "g1", name: "g1", unlinkedPins: [] });
    expect(ipc.purge).not.toHaveBeenCalled();
  });

  it("删除后直接关闭提示，清理暂放的参考组", async () => {
    await show();
    await menu("删除");
    await press(await screen.findByRole("button", { name: "关闭提示" }));
    await waitFor(() => expect(ipc.purge).toHaveBeenCalledWith("g1"));
    expect(ipc.restore).not.toHaveBeenCalled();
  });

  it("删除后撤销写不进，错误提示能用同一份参考组重试，期间不清理", async () => {
    const pending = Promise.withResolvers<void>();
    ipc.restore.mockReturnValueOnce(pending.promise);
    await show();
    await menu("删除");
    const deleted = await ipc.remove.mock.results[0].value;
    await press(await screen.findByRole("button", { name: "撤销" }));
    expect(ipc.restore.mock.calls[0][0]).toBe(deleted);
    expect(ipc.purge).not.toHaveBeenCalled();

    await act(async () => pending.reject({ code: "message", message: "写不进" }));
    const error = (await screen.findByText("写不进", { selector: ".k-toast-title" })).closest<HTMLElement>(".k-toast")!;
    expect(ipc.purge).not.toHaveBeenCalled();
    await press(within(error).getByRole("button", { name: "撤销", hidden: true }));
    expect(ipc.restore).toHaveBeenCalledTimes(2);
    expect(ipc.restore.mock.calls[1][0]).toBe(deleted);
    expect(ipc.remove).toHaveBeenCalledTimes(1);
    expect(ipc.purge).not.toHaveBeenCalled();
  });

  it("在名单里删除桌面上那组：桌面空了，焦点到空桌面的第一组；之后再开出一组，名单不会自己弹开", async () => {
    const hands = group("g2", "手部");
    await show(lists({ recent: [hair, hands] }));
    await rowMenu(await openSwitcher(), "头发", "删除");
    expect(ipc.remove).toHaveBeenCalledWith("g1");
    await changed(lists({ onDesk: null, recent: [hands] }));
    await settle();
    expect(focused()).toBe("手部");
    expect(pane().contains(document.activeElement)).toBe(true);
    await changed(lists({ onDesk: "g2", recent: [hands] }));
    expect(screen.queryByRole("dialog", { name: "参考组" })).toBeNull();
  });

  it("导出参考组包", async () => {
    await show();
    await menu("导出参考组包");
    expect(ipc.exportPackage).toHaveBeenCalledWith("g1");
    expect(await screen.findByText("已导出参考组包：D:/导出/头发.kinshoko-group")).toBeTruthy();
  });

  it("读不懂的参考组照样列出、写明原因，点了不换，只能删除", async () => {
    await show(lists({ recent: [hair, bad] }));
    const box = await openSwitcher();
    expect(within(box).getByText("参考组文件已损坏：不是 Kinshoko 参考组")).toBeTruthy();
    fireEvent.click(within(box).getByText("bad"));
    expect(ipc.switchTo).not.toHaveBeenCalled();
    expect(ipc.group).not.toHaveBeenCalledWith("bad");
    await press(within(box).getByRole("button", { name: "bad 的更多操作" }));
    expect(await names()).toEqual(["删除"]);
  });
});

describe("导入参考组包", () => {
  it("一组都没有时：标题写“参考组”，说明怎样开始，底边能导入", async () => {
    await show(lists({ onDesk: null, recent: [] }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("参考组");
    expect(screen.getByText("还没有参考组。")).toBeTruthy();
    expect(screen.getByText(/按 P 钉住.*换个词查找/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "导入参考组包" })).toBeTruthy();
  });

  it("按导入入口预填；选文件时取消不记，真的导入了才记住（#149）", async () => {
    await show(lists({ onDesk: null, recent: [] }));
    const importOnce = async () => {
      fireEvent.click(screen.getByRole("button", { name: "导入参考组包" }));
      const dialog = await screen.findByRole("dialog", { name: "导入参考组包" });
      const confirm = within(dialog).getByRole("button", { name: "选择参考组包并导入" });
      await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
      await press(confirm);
    };
    ipc.importPackage.mockResolvedValueOnce(null);
    await importOnce();
    expect(ipc.importPackage).toHaveBeenLastCalledWith("lib-a", { libraryId: "lib-a", folderId: null });
    expect(ipc.rememberImport).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "导入参考组包" })).toBeNull();
    await importOnce();
    expect(ipc.rememberImport).toHaveBeenCalledWith({ libraryId: "lib-a", folderId: null });
  });

  it("名单里的“导入参考组包”：名单收起，打开同一个对话框", async () => {
    await show();
    await press(within(await openSwitcher()).getByRole("button", { name: "导入参考组包" }));
    expect(await screen.findByRole("dialog", { name: "导入参考组包" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "参考组" })).toBeNull());
  });
});

it("Esc cancels only the row rename and restores its focus after composition", async () => {
  await show(lists({ recent: [hair, group("g2", "手部")] }));
  const box = await openSwitcher();
  await rowMenu(box, "手部", "重命名");
  const input = within(box).getByRole("textbox");
  fireEvent.keyDown(input, { key: "Escape", isComposing: true });
  expect(input.isConnected).toBe(true);
  fireEvent.keyDown(input, { key: "Escape" });
  await waitFor(async () => {
    await settle();
    expect(focused()).toBe("手部");
  });
  expect(box.contains(document.activeElement)).toBe(true);
  expect(ipc.rename).not.toHaveBeenCalled();
});
