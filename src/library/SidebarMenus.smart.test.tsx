// 智能文件夹的挡板打开时侧栏右键菜单（Item #176 P1-3）：普通文件夹在“新建子文件夹”下面多一项“新建智能文件夹”。
import { expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { SmartFolderActions } from "../workspace/useSmartFolders";
import { inA, openOn, rows, section, show } from "./SidebarMenus.fixtures";

vi.mock("../state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

/** App 给侧栏的智能文件夹动作；这里只看菜单点了什么。 */
function smartActions(): SmartFolderActions {
  return {
    safe: true,
    draft: null,
    finishDraft: vi.fn(),
    startNew: vi.fn(),
    composing: null,
    held: null,
    open: vi.fn(),
    back: vi.fn(),
    edit: vi.fn(),
    reveal: null,
    revealed: vi.fn(),
    editing: null,
    forget: vi.fn(),
    leave: vi.fn(),
  };
}

it("普通文件夹：“新建智能文件夹”在“新建子文件夹”下面，建在这个文件夹里", async () => {
  const smart = smartActions();
  await show(inA({ kind: "all" }), undefined, {}, smart);
  const top = within(section("A")).getByRole("button", { name: "人物（1 张）" });
  const menu = await openOn(top, "人物 的操作");
  expect(rows(menu)).toEqual(["新建子文件夹", "新建智能文件夹", "重命名F2", "移到顶层", "删除文件夹"]);
  fireEvent.click(within(menu).getByRole("menuitem", { name: "新建智能文件夹" }));
  expect(smart.startNew).toHaveBeenCalledWith("A", { folderId: "A-root" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
});
