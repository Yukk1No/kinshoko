import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { ToastProvider } from "../ui/Toast";
import { WorkspacePane } from "./WorkspacePane";
import { fakeBackend } from "../test/backend";
import { tipText } from "../test/tip";
import {
  actions,
  answers,
  calls,
  enabled,
  forest,
  inA,
  onError,
  onMessage,
  onScope,
  openOn,
  registrations,
  rows,
  section,
  settle,
  show,
} from "./SidebarMenus.fixtures";

it("图库标题：右键与 ⋯ 是同一组菜单项；未连接时多出“重新连接”", async () => {
  const offline = forest();
  offline.providers[1].registration.unavailable = { code: "system", detail: "图库暂时无法连接：移动盘没插" };
  offline.providers[1].sidebar = null;
  await show({ kind: "all" }, offline, { onRecheck: vi.fn() });
  const head = within(section("A")).getByRole("button", { name: "人物参考（3 张）" });
  const viaRightClick = await openOn(head, "人物参考 的操作");
  expect(rows(viaRightClick)).toEqual(["新建文件夹", "重命名F2", "在资源管理器中显示", "导出图库…", "从列表移除"]);
  expect(within(viaRightClick).getAllByRole("separator")).toHaveLength(1);
  fireEvent.keyDown(viaRightClick, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(within(section("A")).getByRole("button", { name: "人物参考 的操作" }));
  expect(rows(await screen.findByRole("menu", { name: "人物参考 的操作" }))).toEqual([
    "新建文件夹",
    "重命名F2",
    "在资源管理器中显示",
    "导出图库…",
    "从列表移除",
  ]);
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

  const off = await openOn(within(section("B")).getByRole("button", { name: "风景参考（未连接）" }), "风景参考 的操作");
  expect(rows(off)).toEqual(["新建文件夹", "重命名F2", "在资源管理器中显示", "导出图库…", "重新连接", "从列表移除"]);
  expect(enabled(off, "新建文件夹")).toBe(false);
  expect(enabled(off, "重命名F2")).toBe(false);
});

it("图库标题：重命名可从菜单、双击或按 F2；回车改名，Esc 或名字没变不改", async () => {
  await show({ kind: "all" });
  const head = () => within(section("A")).getByRole("button", { name: "人物参考（3 张）" });
  fireEvent.click(within(await openOn(head(), "人物参考 的操作")).getByRole("menuitem", { name: /^重命名/ }));
  const input = await within(section("A")).findByRole("textbox", { name: "图库名称" });
  expect((input as HTMLInputElement).value).toBe("人物参考");
  fireEvent.change(input, { target: { value: "  人体参考 " } });
  fireEvent.keyDown(input, { key: "Enter" });
  await settle();

  fireEvent.doubleClick(head());
  const unchanged = within(section("A")).getByRole("textbox", { name: "图库名称" });
  fireEvent.keyDown(unchanged, { key: "Enter" });
  await settle();

  fireEvent.keyDown(head(), { key: "F2" });
  const cancelled = within(section("A")).getByRole("textbox", { name: "图库名称" });
  fireEvent.change(cancelled, { target: { value: "不要" } });
  fireEvent.keyDown(cancelled, { key: "Escape" });
  await settle();
  expect(within(section("A")).queryByRole("textbox")).toBeNull();
  expect(calls).toEqual([{ command: "rename_library", args: { libraryId: "A", name: "人体参考" } }]);
});

it("图库标题：改名失败照常报错", async () => {
  answers["rename_library"] = new Error("图库暂时无法连接");
  await show({ kind: "all" });
  fireEvent.keyDown(within(section("A")).getByRole("button", { name: "人物参考（3 张）" }), { key: "F2" });
  const input = within(section("A")).getByRole("textbox", { name: "图库名称" });
  fireEvent.change(input, { target: { value: "人体参考" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(onError).toHaveBeenCalled());
});

it("图库标题：导出图库成功是成功提示，不走出错的消息", async () => {
  onMessage.mockClear();
  answers["share_export_preview"] = { libraryName: "人物参考", imageCount: 3, totalBytes: 1024, skippedSections: [] };
  answers["pick_share_export_path"] = "D:\人物参考.ksk";
  await show({ kind: "all" });
  const head = within(section("A")).getByRole("button", { name: "人物参考（3 张）" });
  fireEvent.click(within(await openOn(head, "人物参考 的操作")).getByRole("menuitem", { name: "导出图库…" }));
  const dialog = await screen.findByRole("dialog", { name: "导出图库" });
  const choose = () => within(dialog).getByRole("button", { name: "选择位置…" });
  await waitFor(() => expect((choose() as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(choose());
  const done = await screen.findByText("图库已导出");
  expect(done.closest(".k-toast")?.getAttribute("data-tone")).toBe("success");
  expect(onMessage).not.toHaveBeenCalled();
});

it("图库标题：在资源管理器中显示、重新连接与从列表移除", async () => {
  const offline = forest();
  offline.providers[1].registration.unavailable = { code: "system", detail: "未连接" };
  offline.providers[1].sidebar = null;
  const onRecheck = vi.fn();
  const onRemoved = vi.fn();
  await show({ kind: "all" }, offline, { onRecheck, onRemoved });
  const headA = within(section("A")).getByRole("button", { name: "人物参考（3 张）" });
  fireEvent.click(within(await openOn(headA, "人物参考 的操作")).getByRole("menuitem", { name: "在资源管理器中显示" }));
  await settle();
  expect(calls).toEqual([{ command: "reveal_library", args: { libraryId: "A" } }]);

  answers["reveal_library"] = new Error("图库暂时无法连接：D:\\A\\参考");
  fireEvent.click(within(await openOn(headA, "人物参考 的操作")).getByRole("menuitem", { name: "在资源管理器中显示" }));
  await waitFor(() => expect(onMessage).toHaveBeenCalledWith("无法在资源管理器中显示：图库暂时无法连接：D:\\A\\参考"));

  const headB = within(section("B")).getByRole("button", { name: "风景参考（未连接）" });
  fireEvent.click(within(await openOn(headB, "风景参考 的操作")).getByRole("menuitem", { name: "重新连接" }));
  expect(onRecheck).toHaveBeenCalledTimes(1);

  calls.length = 0;
  fireEvent.click(within(await openOn(headB, "风景参考 的操作")).getByRole("menuitem", { name: "从列表移除" }));
  await waitFor(() => expect(onRemoved).toHaveBeenCalledWith("B"));
  expect(calls).toEqual([{ command: "unregister_library", args: { libraryId: "B" } }]);
});

it("移除当前范围所在的图库后回到“全部图片”；移除别的图库或移除失败时范围不变", async () => {
  const onRemoved = vi.fn();
  await show(inA({ kind: "folderTree", id: "A-root" }), forest(), { onRemoved });
  const headB = within(section("B")).getByRole("button", { name: "风景参考（3 张）" });
  fireEvent.click(within(await openOn(headB, "风景参考 的操作")).getByRole("menuitem", { name: "从列表移除" }));
  await waitFor(() => expect(onRemoved).toHaveBeenCalledWith("B"));
  expect(onScope).not.toHaveBeenCalled();

  const headA = within(section("A")).getByRole("button", { name: "人物参考（3 张）" });
  answers["unregister_library"] = new Error("还有导入在进行");
  fireEvent.click(within(await openOn(headA, "人物参考 的操作")).getByRole("menuitem", { name: "从列表移除" }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "还有导入在进行" })));
  expect(onScope).not.toHaveBeenCalled();

  delete answers["unregister_library"];
  fireEvent.click(within(await openOn(headA, "人物参考 的操作")).getByRole("menuitem", { name: "从列表移除" }));
  await waitFor(() => expect(onRemoved).toHaveBeenCalledWith("A"));
  expect(onScope).toHaveBeenCalledWith({ kind: "all" });
});

it("从列表移除后轻提示里可撤销：按原位置重新登记", async () => {
  const onRestore = vi.fn(() => Promise.resolve());
  fakeBackend.typed({ workspace_directories: forest(), ...actions() });
  render(
    <ToastProvider>
      <WorkspacePane
        status={{ revision: "r", libraries: registrations }}
        scope={inA({ kind: "all" })}
        safeMode
        reloadKey={0}
        onScope={onScope}
        onError={onError}
        onRestore={onRestore}
      />
    </ToastProvider>,
  );
  await settle();
  await settle();
  const headB = within(section("B")).getByRole("button", { name: "风景参考（3 张）" });
  fireEvent.click(within(await openOn(headB, "风景参考 的操作")).getByRole("menuitem", { name: "从列表移除" }));
  expect(await screen.findByText("已从列表移除")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  expect(onRestore).toHaveBeenCalledWith(registrations[1].library.root);
});

it("文件夹：菜单项与表一致，顶层文件夹不能“移到顶层”；菜单键打开同一菜单", async () => {
  await show(inA({ kind: "all" }));
  const top = within(section("A")).getByRole("button", { name: "人物（1 张）" });
  const menu = await openOn(top, "人物 的操作");
  expect(rows(menu)).toEqual(["新建子文件夹", "重命名F2", "移到顶层", "删除文件夹"]);
  expect(within(menu).getAllByRole("separator")).toHaveLength(2);
  expect(enabled(menu, "移到顶层")).toBe(false);
  const danger = within(menu)
    .getAllByRole("menuitem")
    .filter((item) => item.className.includes("is-danger"));
  expect(danger.map((item) => item.textContent)).toEqual(["删除文件夹"]);
  fireEvent.keyDown(menu, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

  const child = within(section("A")).getByRole("button", { name: "动作（1 张）" });
  fireEvent.keyDown(child, { key: "F10", shiftKey: true });
  const childMenu = await screen.findByRole("menu", { name: "动作 的操作" });
  fireEvent.click(within(childMenu).getByRole("menuitem", { name: "移到顶层" }));
  await settle();
  expect(calls).toEqual([
    { command: "move_folder", args: { libraryId: "A", folderId: "A-child", parent: null, position: 2 ** 31 } },
  ]);
});

it("文件夹：新建子文件夹建在它里面；重命名可从菜单或按 F2", async () => {
  await show(inA({ kind: "all" }));
  const top = () => within(section("A")).getByRole("button", { name: "人物（1 张）" });
  fireEvent.click(within(await openOn(top(), "人物 的操作")).getByRole("menuitem", { name: "新建子文件夹" }));
  const input = await within(section("A")).findByRole("textbox", { name: "新文件夹名称" });
  fireEvent.change(input, { target: { value: "姿势" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await settle();

  fireEvent.click(within(await openOn(top(), "人物 的操作")).getByRole("menuitem", { name: /^重命名/ }));
  const rename = await within(section("A")).findByRole("textbox", { name: "文件夹名称" });
  fireEvent.change(rename, { target: { value: "角色" } });
  fireEvent.keyDown(rename, { key: "Enter" });
  await settle();

  fireEvent.keyDown(within(section("A")).getByRole("button", { name: "动作（1 张）" }), { key: "F2" });
  const again = within(section("A")).getByRole("textbox", { name: "文件夹名称" });
  fireEvent.change(again, { target: { value: "跑跳" } });
  fireEvent.keyDown(again, { key: "Enter" });
  await settle();
  expect(calls).toEqual([
    { command: "create_folder", args: { libraryId: "A", name: "姿势", parent: "A-root" } },
    { command: "rename_folder", args: { libraryId: "A", folderId: "A-root", name: "角色" } },
    { command: "rename_folder", args: { libraryId: "A", folderId: "A-child", name: "跑跳" } },
  ]);
});

it("删除文件夹不先确认，直接删并给“撤销”；正在看的文件夹被删后回到该图库的全部；撤销把删除返回的内容原样放回", async () => {
  await show(inA({ kind: "folderTree", id: "A-child" }));
  const deleted = {
    folders: [{ id: "A-root", name: "人物", parentId: null, ord: 0, createdAt: 1 }],
    members: [],
    decisions: [],
    eagle: [],
  };
  answers["delete_folder"] = deleted;
  const top = within(section("A")).getByRole("button", { name: "人物（1 张）" });
  fireEvent.click(within(await openOn(top, "人物 的操作")).getByRole("menuitem", { name: "删除文件夹" }));
  await waitFor(() =>
    expect(calls).toEqual([{ command: "delete_folder", args: { libraryId: "A", folderId: "A-root" } }]),
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() => expect(onScope).toHaveBeenLastCalledWith(inA({ kind: "all" })));
  expect(await screen.findByText("已删除文件夹")).toBeTruthy();

  calls.length = 0;
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  await waitFor(() => expect(calls).toEqual([{ command: "restore_folder", args: { libraryId: "A", deleted } }]));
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

it("回收站：清空回收站先列出将永久删除的张数，确认后按预览的令牌删除", async () => {
  answers["preview_empty_trash"] = {
    imageIds: ["x", "y"],
    groups: [{ groupId: "g", name: "光影", imageIds: ["x"] }],
    token: "t",
  };
  await show(inA({ kind: "all" }));
  const trash = screen.getByRole("button", { name: "回收站（人物参考，2 张）" });
  // 同一行既有悬停提示又有右键菜单：提示包在右键菜单的触发器外面。
  expect(await tipText(trash)).toBe("人物参考");
  const menu = await openOn(trash, "回收站的操作");
  expect(rows(menu)).toEqual(["清空回收站…"]);
  expect(within(menu).getByRole("menuitem").className).toContain("is-danger");
  fireEvent.click(within(menu).getByRole("menuitem"));
  const dialog = await screen.findByRole("alertdialog", { name: "清空回收站" });
  await waitFor(() => expect(dialog.textContent).toContain("永久删除「人物参考」回收站里的 2 张图？"));
  expect(within(dialog).getByRole("list", { name: "受影响的参考组" }).textContent).toContain("光影（1 张）");
  expect(calls).toEqual([{ command: "preview_empty_trash", args: { libraryId: "A" } }]);
  fireEvent.click(within(dialog).getByRole("button", { name: "清空回收站" }));
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      command: "permanent_delete",
      args: { libraryId: "A", ids: ["x", "y"], token: "t" },
    }),
  );
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it.each(["safe mode", "library", "close window"])("retires an open trash preview on a change of %s", async (change) => {
  const scope = inA({ kind: "all" });
  const view = await show(scope, forest(), { safeMode: false });
  const pending = Promise.withResolvers<{ imageIds: string[]; groups: []; token: string }>();
  answers["preview_empty_trash"] = pending.promise;
  const menu = await openOn(screen.getByRole("button", { name: "回收站（人物参考，2 张）" }), "回收站的操作");
  fireEvent.click(within(menu).getByRole("menuitem"));
  const dialog = await screen.findByRole("alertdialog");
  if (change === "safe mode") {
    await act(async () => pending.resolve({ imageIds: ["x"], groups: [], token: "preview" }));
    await waitFor(() => expect(dialog.textContent).toContain("1 张图"));
    view.update({ safeMode: true });
  } else {
    if (change === "library") view.update({ scope: { kind: "library", libraryId: "B", scope: { kind: "all" } } });
    else view.unmount();
    await act(async () => pending.resolve({ imageIds: ["x"], groups: [], token: "preview" }));
  }
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(calls.map(({ command }) => command)).toEqual(["preview_empty_trash"]);
});

it.each([
  { phase: "loaded", first: "status" },
  { phase: "pending", first: "status" },
  { phase: "loaded", first: "directories" },
  { phase: "pending", first: "directories" },
])("drops a $phase trash preview when registered content changes ($first observed first)", async ({ phase, first }) => {
  const preview = {
    imageIds: ["x", "y"],
    groups: [{ groupId: "g", name: "fixture-group", imageIds: ["y"] }],
    token: "before",
  };
  const response = Promise.withResolvers<typeof preview>();
  const refreshed = Promise.withResolvers<typeof preview>();
  answers.preview_empty_trash = response.promise;
  const view = await show(inA({ kind: "all" }));
  const trash = screen.getByRole("button", { name: "回收站（人物参考，2 张）" });
  const menu = await openOn(trash, "回收站的操作");
  fireEvent.click(within(menu).getByRole("menuitem"));
  const dialog = await screen.findByRole("alertdialog");
  if (phase === "loaded") {
    await act(async () => response.resolve(preview));
    await waitFor(() => expect(dialog.textContent).toContain("fixture-group"));
  }
  const next = forest();
  next.status.revision = "r-next";
  next.providers[0].sidebar!.trash = 1;
  answers.preview_empty_trash = refreshed.promise;
  if (first === "status") view.update({ status: next.status });
  else {
    view.backend.on("workspace_directories", next);
    await act(() => emit("workspace-changed", next.status));
    await waitFor(() => expect(trash.getAttribute("aria-label")).toBe("回收站（人物参考，1 张）"));
  }
  expect(screen.queryByRole("alertdialog")).toBe(dialog);
  const confirm = within(dialog).getByRole("button", { name: "清空回收站" });
  expect(confirm).toHaveProperty("disabled", true);
  expect(dialog.textContent).not.toContain("fixture-group");
  await act(async () => refreshed.resolve({ imageIds: ["x"], groups: [], token: "current" }));
  await act(async () => response.resolve(preview));
  expect(dialog.textContent).toContain("回收站里的 1 张图");
  expect(dialog.textContent).not.toContain("fixture-group");
  fireEvent.click(confirm);
  expect(calls.at(-1)).toEqual({ command: "permanent_delete", args: { libraryId: "A", ids: ["x"], token: "current" } });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it.each(["error", "stale"])(
  "handles a pending empty-trash write after an import notification (%s)",
  async (outcome) => {
    const preview = { imageIds: ["x"], groups: [], token: "before" };
    const write = Promise.withResolvers<null>();
    answers.preview_empty_trash = preview;
    answers.permanent_delete = write.promise;
    const view = await show(inA({ kind: "all" }));
    const menu = await openOn(screen.getByRole("button", { name: "回收站（人物参考，2 张）" }), "回收站的操作");
    fireEvent.click(within(menu).getByRole("menuitem"));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "清空回收站" });
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
    fireEvent.click(confirm);
    answers.preview_empty_trash = { ...preview, token: "after" };
    view.update({ status: { revision: "after-import", libraries: registrations } });
    expect(screen.queryByRole("alertdialog")).toBe(dialog);
    expect(confirm).toHaveProperty("disabled", true);
    expect(calls.map(({ command }) => command)).toEqual(["preview_empty_trash", "permanent_delete"]);
    await act(async () =>
      write.reject(outcome === "stale" ? { code: "deletePreviewStale" } : { code: "system", detail: "write failed" }),
    );
    if (outcome === "error") expect(onMessage).toHaveBeenCalledWith(expect.stringContaining("write failed"));
    else expect(dialog.textContent).toContain("刚有变化");
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
    expect(calls.map(({ command }) => command)).toEqual([
      "preview_empty_trash",
      "permanent_delete",
      "preview_empty_trash",
    ]);
    answers.permanent_delete = null;
    fireEvent.click(confirm);
    expect(calls.at(-1)).toEqual({ command: "permanent_delete", args: { libraryId: "A", ids: ["x"], token: "after" } });
    await settle();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  },
);

it("回收站：空的回收站不能清空；“全部图片”下按图库各给一项", async () => {
  const value = forest();
  value.providers[1].sidebar!.trash = 0;
  await show({ kind: "all" }, value);
  const menu = await openOn(screen.getByRole("button", { name: "回收站（全部图库，2 张）" }), "回收站的操作");
  expect(rows(menu)).toEqual(["清空「人物参考」的回收站…", "清空「风景参考」的回收站…"]);
  expect(enabled(menu, "清空「人物参考」的回收站…")).toBe(true);
  expect(enabled(menu, "清空「风景参考」的回收站…")).toBe(false);
});
