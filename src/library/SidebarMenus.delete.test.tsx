// 侧栏删除文件夹（#102、#114）：不先确认，直接删并给“撤销”；撤销时还在原处就回到刚才看的文件夹（Item #176）。
import { expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { answers, calls, inA, onError, onScope, openOn, section, settle, show } from "./SidebarMenus.fixtures";

const deleted = {
  folders: [{ id: "A-root", name: "人物", parentId: null, ord: 0, createdAt: 1 }],
  members: [],
  decisions: [],
  eagle: [],
};

/** 正在看“动作”时删掉它的上级“人物”。 */
async function deleteViewed() {
  const view = await show(inA({ kind: "folderTree", id: "A-child" }));
  answers["delete_folder"] = deleted;
  const top = within(section("A")).getByRole("button", { name: "人物（1 张）" });
  fireEvent.click(within(await openOn(top, "人物 的操作")).getByRole("menuitem", { name: "删除文件夹" }));
  await waitFor(() =>
    expect(calls).toEqual([{ command: "delete_folder", args: { libraryId: "A", folderId: "A-root" } }]),
  );
  return view;
}

it("删除文件夹不先确认，直接删并给“撤销”；正在看的文件夹被删后回到该图库的全部；撤销把删除返回的内容原样放回", async () => {
  await deleteViewed();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() => expect(onScope).toHaveBeenLastCalledWith(inA({ kind: "all" })));
  expect(await screen.findByText("已删除文件夹")).toBeTruthy();

  calls.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  await waitFor(() => expect(calls).toEqual([{ command: "restore_folder", args: { libraryId: "A", deleted } }]));
});

it("撤销时还停在这个图库的全部：放回后回到刚才看的文件夹", async () => {
  const view = await deleteViewed();
  await waitFor(() => expect(onScope).toHaveBeenLastCalledWith(inA({ kind: "all" })));
  view.update({ scope: inA({ kind: "all" }) });
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() =>
    expect(onScope).toHaveBeenLastCalledWith(
      expect.objectContaining({ libraryId: "A", scope: expect.objectContaining({ id: "A-child" }) }),
    ),
  );
});

it("删完以后去了别处再撤销：放回，但不拉回来", async () => {
  const view = await deleteViewed();
  await waitFor(() => expect(onScope).toHaveBeenLastCalledWith(inA({ kind: "all" })));
  view.update({ scope: { kind: "library", libraryId: "B", scope: { kind: "all" } } });
  const before = onScope.mock.calls.length;
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() => expect(calls.at(-1)?.command).toBe("restore_folder"));
  await settle();
  expect(onScope.mock.calls.length).toBe(before);
});

it("删完收起了这个图库、又去了别处再撤销：放回，但不拉回来", async () => {
  const view = await deleteViewed();
  await waitFor(() => expect(onScope).toHaveBeenLastCalledWith(inA({ kind: "all" })));
  view.update({ scope: inA({ kind: "all" }) });
  fireEvent.click(within(section("A")).getByRole("button", { name: "收起人物参考" }));
  // 收起动画放完，这个图库的目录拿掉了。
  await waitFor(() => expect(within(section("A")).queryByRole("navigation")).toBeNull(), { timeout: 3000 });
  view.update({ scope: { kind: "library", libraryId: "B", scope: { kind: "all" } } });
  const before = onScope.mock.calls.length;
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() => expect(calls.at(-1)?.command).toBe("restore_folder"));
  await settle();
  expect(onScope.mock.calls.length).toBe(before);
});

it("删的不是正在看的：撤销只放回", async () => {
  const view = await show(inA({ kind: "all" }));
  answers["delete_folder"] = { folders: [], members: [], decisions: [], eagle: [] };
  fireEvent.click(
    within(await openOn(within(section("A")).getByRole("button", { name: "动作（1 张）" }), "动作 的操作")).getByRole(
      "menuitem",
      { name: "删除文件夹" },
    ),
  );
  view.update({});
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() => expect(calls.at(-1)?.command).toBe("restore_folder"));
  await settle();
  expect(onScope).not.toHaveBeenCalled();
});

it("撤销失败时报错", async () => {
  await show(inA({ kind: "all" }));
  answers["delete_folder"] = { folders: [], members: [], decisions: [], eagle: [] };
  answers["restore_folder"] = new Error("放回失败");
  fireEvent.click(
    within(await openOn(within(section("A")).getByRole("button", { name: "动作（1 张）" }), "动作 的操作")).getByRole(
      "menuitem",
      { name: "删除文件夹" },
    ),
  );
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "放回失败" })));
});
