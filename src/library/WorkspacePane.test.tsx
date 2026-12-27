import { empty } from "../settings/Backup.fixtures";
import { FrozenContext } from "../workspace/frozenConsumers";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import { FrozenSelection } from "../workspace/frozenSelection";
import { workspaceCard } from "../test/workspacePage";
import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { ToastProvider } from "../ui/Toast";
import { WorkspacePane } from "./WorkspacePane";
import { DRAG_IMAGE_SOURCES, DRAG_IMAGES } from "../wall/Wall";
import { directories, names, props, settle, section, arrow, expanded, inA, loaded } from "./WorkspacePane.fixtures";

/** 目录与智能文件夹的读取（含 Eagle 转换报告）：这些用例只看整理命令。 */
const READS = new Set([
  "workspace_directories",
  "safe_mode",
  "smart_folders",
  "backup_status",
  "smart_folder_counts",
  "convert_eagle_smart_folders",
]);

it("顶部“全部图片”带各库合计；每个图库一行：名称、张数，路径只在悬停提示里（方案 D）", async () => {
  await loaded();
  expect(screen.getByRole("button", { name: "全部图片（6 张）" })).toBeTruthy();
  const head = within(section("A")).getByRole("button", { name: "人物参考（3 张）" });
  fireEvent.focus(head);
  expect((await screen.findByText("D:\\A\\参考")).closest(".k-tip")).toBeTruthy();
  expect(section("A").textContent).not.toContain("D:\\A\\参考");
  expect(section("A").textContent).not.toContain("文件夹");
  fireEvent.click(head);
  expect(props.onScope).toHaveBeenLastCalledWith({ kind: "library", libraryId: "A", scope: { kind: "all" } });
});

it("选中某库内的范围时只展开该库，选“全部图片”时全部折起；箭头可临时展开别的图库", async () => {
  const view = await loaded();
  expect([expanded("A"), expanded("B")]).toEqual([false, false]);
  expect(document.querySelectorAll("[data-folder-id]")).toHaveLength(0);
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "folderTree", id: "A-root" })} />);
  expect([expanded("A"), expanded("B")]).toEqual([true, false]);
  expect(within(section("A")).getByRole("button", { name: "未归类（1 张）" })).toBeTruthy();
  fireEvent.click(arrow("B"));
  expect([expanded("A"), expanded("B")]).toEqual([true, true]);
  // 同一库内换范围不收起临时展开的图库。
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "unassigned" })} />);
  expect([expanded("A"), expanded("B")]).toEqual([true, true]);
  view.rerender(<WorkspacePane {...props} scope={{ kind: "library", libraryId: "B", scope: { kind: "all" } }} />);
  expect([expanded("A"), expanded("B")]).toEqual([false, true]);
  view.rerender(<WorkspacePane {...props} scope={{ kind: "all" }} />);
  expect([expanded("A"), expanded("B")]).toEqual([false, false]);
  fireEvent.click(arrow("A"));
  expect([expanded("A"), expanded("B")]).toEqual([true, false]);
});

it("拖动图片悬停在折起的图库上约 0.6 秒自动展开，离开或放下后恢复折起", async () => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, edit: [] });
  const calls = () => fake.calls().filter((call) => !READS.has(call.command));
  await loaded();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const data: Record<string, string> = {
    [DRAG_IMAGES]: JSON.stringify(["card-1"]),
    [DRAG_IMAGE_SOURCES]: JSON.stringify({ B: ["b-1"] }),
  };
  const dataTransfer = { types: Object.keys(data), getData: (type: string) => data[type] ?? "" };
  const head = within(section("B")).getByRole("button", { name: "风景参考（3 张）" });
  fireEvent.dragEnter(head, { dataTransfer });
  fireEvent.dragOver(head, { dataTransfer });
  act(() => {
    vi.advanceTimersByTime(590);
  });
  expect(expanded("B")).toBe(false);
  act(() => {
    vi.advanceTimersByTime(20);
  });
  expect(expanded("B")).toBe(true);
  fireEvent.dragLeave(section("B"), { dataTransfer });
  expect(expanded("B")).toBe(false);

  // 离开前没到时间：不展开。
  fireEvent.dragEnter(head, { dataTransfer });
  act(() => {
    vi.advanceTimersByTime(300);
  });
  fireEvent.dragLeave(section("B"), { dataTransfer });
  act(() => {
    vi.advanceTimersByTime(600);
  });
  expect(expanded("B")).toBe(false);

  fireEvent.dragEnter(head, { dataTransfer });
  act(() => {
    vi.advanceTimersByTime(600);
  });
  const folder = within(section("B")).getByRole("button", { name: "动作（1 张）" });
  fireEvent.dragOver(folder, { dataTransfer });
  fireEvent.drop(folder, { dataTransfer });
  expect(expanded("B")).toBe(false);
  vi.useRealTimers();
  await settle();
  expect(calls()).toEqual([
    { command: "edit", args: { libraryId: "B", ids: ["b-1"], edits: [{ kind: "addToFolder", folderId: "B-child" }] } },
  ]);

  // 拖动在别处结束（取消）时也恢复。
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fireEvent.dragEnter(head, { dataTransfer });
  act(() => {
    vi.advanceTimersByTime(600);
  });
  expect(expanded("B")).toBe(true);
  fireEvent(window, new Event("dragend"));
  expect(expanded("B")).toBe(false);
});

it("已展开的图库不受拖动悬停影响，放下后保持展开", async () => {
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const dataTransfer = { types: [DRAG_IMAGES], getData: () => "[]" };
  fireEvent.dragEnter(within(section("A")).getByRole("button", { name: "人物参考（3 张）" }), { dataTransfer });
  act(() => {
    vi.advanceTimersByTime(600);
  });
  fireEvent.dragLeave(section("A"), { dataTransfer });
  fireEvent(window, new Event("drop"));
  expect(expanded("A")).toBe(true);
});

it.each(["人物参考（3 张）", "动作（1 张）"])("F2 改名 %s 后键盘回到原行，移焦到别处则保留", async (name) => {
  const fake = fakeBackend.typed({
    backup_status: empty,
    workspace_directories: directories,
    rename_library: null,
    rename_folder: null,
  });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  fireEvent.click(arrow("B"));
  const row = () => within(section("A")).getByRole("button", { name });
  for (const key of ["Enter", "Escape", "blur"]) {
    row().focus();
    fireEvent.keyDown(row(), { key: "F2" });
    const input = within(section("A")).getByRole("textbox");
    expect(document.activeElement).toBe(input);
    if (key !== "blur") fireEvent.change(input, { target: { value: key === "Enter" ? "新名字" : "临时名" } });
    if (key === "blur") act(() => arrow("B").focus());
    else fireEvent.keyDown(input, { key });
    await settle();
    expect(document.activeElement === (key === "blur" ? arrow("B") : row())).toBe(true);
  }
  expect(fake.calls().filter((call) => call.command.startsWith("rename_"))).toEqual([
    name === "人物参考（3 张）"
      ? { command: "rename_library", args: { libraryId: "A", name: "新名字" } }
      : { command: "rename_folder", args: { libraryId: "A", folderId: "A-child", name: "新名字" } },
  ]);
});

it("每个已连接图库的目录都可以直接整理，请求带上该图库的身份（ADR-0008，#112）", async () => {
  const fake = fakeBackend.typed({
    backup_status: empty,
    workspace_directories: directories,
    create_folder: "new-folder",
    rename_folder: null,
    move_folder: null,
  });
  const calls = () => fake.calls().filter((call) => !READS.has(call.command));
  await loaded();
  // 新建文件夹在图库标题的 ⋯ 里；折起的图库随之展开。
  fireEvent.click(within(section("A")).getByRole("button", { name: "人物参考 的操作" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "新建文件夹" }));
  expect(expanded("A")).toBe(true);
  const input = within(section("A")).getByRole("textbox", { name: "新文件夹名称" });
  fireEvent.change(input, { target: { value: "姿势" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await settle();
  fireEvent.doubleClick(within(section("A")).getByRole("button", { name: "动作（1 张）" }));
  const rename = within(section("A")).getByRole("textbox", { name: "文件夹名称" });
  fireEvent.change(rename, { target: { value: "跑跳" } });
  fireEvent.keyDown(rename, { key: "Enter" });
  await settle();
  // Alt + ← 把子文件夹移到外面一层，排在原来那个父文件夹后面（#636）。
  fireEvent.keyDown(within(section("A")).getByRole("button", { name: "动作（1 张）" }), {
    key: "ArrowLeft",
    altKey: true,
  });
  await settle();
  expect(calls()).toEqual([
    { command: "create_folder", args: { libraryId: "A", name: "姿势", parent: null } },
    { command: "rename_folder", args: { libraryId: "A", folderId: "A-child", name: "跑跳" } },
    { command: "move_folder", args: { libraryId: "A", folderId: "A-child", parent: null, position: 1 } },
  ]);
  expect(props.onError).not.toHaveBeenCalled();
});

it("新建文件夹放在所选库当前打开的文件夹里", async () => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, create_folder: "new" });
  const calls = () => fake.calls().filter((call) => !READS.has(call.command));
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "folderTree", id: "A-root" })} />));
  for (const id of ["A", "B"]) {
    fireEvent.click(within(section(id)).getByRole("button", { name: `${names[id]} 的操作` }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建文件夹" }));
    const input = within(section(id)).getByRole("textbox", { name: "新文件夹名称" });
    fireEvent.change(input, { target: { value: "新" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await settle();
  }
  expect(calls().map((call) => call.args)).toEqual([
    { libraryId: "A", name: "新", parent: "A-root" },
    { libraryId: "B", name: "新", parent: null },
  ]);
});

it("每库为独立根展示完整目录，选文件夹总是连同子文件夹；没有“含子文件夹”开关（#608）", async () => {
  const view = await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const a = section("A");
  expect(within(a).getByRole("button", { name: "人物（2 张）" })).toBeTruthy();
  fireEvent.click(within(a).getByRole("button", { name: "动作（1 张）" }));
  expect(props.onScope).toHaveBeenLastCalledWith({
    kind: "library",
    libraryId: "A",
    scope: { kind: "folderTree", id: "A-child" },
  });
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "folderTree", id: "A-root" })} />);
  expect(screen.queryByRole("switch", { name: "含子文件夹" })).toBeNull();
  fireEvent.click(arrow("B"));
  fireEvent.click(within(section("B")).getByRole("button", { name: "动作（1 张）" }));
  expect(props.onScope).toHaveBeenLastCalledWith({
    kind: "library",
    libraryId: "B",
    scope: { kind: "folderTree", id: "B-child" },
  });
});

it("把图拖进任一图库的文件夹，放入的是这张图在那个图库里的来源（#112）", async () => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, edit: [] });
  const calls = () => fake.calls().filter((call) => !READS.has(call.command));
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const data: Record<string, string> = {
    [DRAG_IMAGES]: JSON.stringify(["card-1", "card-2"]),
    [DRAG_IMAGE_SOURCES]: JSON.stringify({ A: ["a-1"], B: ["b-1", "b-2"] }),
  };
  const dataTransfer = { types: Object.keys(data), getData: (type: string) => data[type] ?? "" };
  const folder = within(section("A")).getByRole("button", { name: "动作（1 张）" });
  fireEvent.dragOver(folder, { dataTransfer });
  fireEvent.drop(folder, { dataTransfer });
  await settle();
  expect(calls()).toEqual([
    { command: "edit", args: { libraryId: "A", ids: ["a-1"], edits: [{ kind: "addToFolder", folderId: "A-child" }] } },
  ]);
});

it("resolves an opaque drag in the destination library and ignores a retired drag", async () => {
  const source = workspaceCard({ id: "shared", width: 20, height: 20 }, "B");
  source.sources.push({ ...source.sources[0], libraryId: "A", imageId: "copy-in-a" });
  const backend = fakeBackend.typed({
    backup_status: empty,
    workspace_directories: directories,
    workspace_edit_sources: [],
    ...frozenFixture(() => [source]),
  });
  const owner = new FrozenSelection();
  await owner.freeze(
    {
      scope: { kind: "all" },
      cursor: null,
      conditions: { conditions: [] },
      knownPlaceholders: [],
      stackSets: false,
      limit: 500,
    },
    false,
    () => ["shared"],
    () => true,
  );
  await loaded(
    render(
      <FrozenContext value={owner}>
        <WorkspacePane {...props} scope={inA({ kind: "all" })} />
      </FrozenContext>,
    ),
  );
  const folder = within(section("A")).getByRole("button", { name: "动作（1 张）" });
  const dataTransfer = {
    types: ["application/x-kinshoko-frozen-selection"],
    getData: () => owner.snapshot()!.summary.revision,
  };
  fireEvent.drop(folder, { dataTransfer: { ...dataTransfer, getData: () => "retired" } });
  fireEvent.drop(folder, { dataTransfer });
  await settle();
  expect(backend.calls("workspace_selection_action_chunk")).toHaveLength(1);
  expect(backend.calls("workspace_edit_sources")).toMatchObject([
    {
      args: {
        targets: [{ contentId: "shared", imageId: "copy-in-a", libraryId: "A" }],
        edits: [{ kind: "addToFolder", folderId: "A-child" }],
      },
    },
  ]);
});

it.each([{ ids: ["a-1"] }, { ids: ["a-1", "a-2"] }])("把选中的图片 $ids 拖进嵌套文件夹", async ({ ids }) => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, edit: [] });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const data: Record<string, string> = {
    [DRAG_IMAGES]: JSON.stringify(ids),
    [DRAG_IMAGE_SOURCES]: JSON.stringify({ A: ids }),
  };
  const dataTransfer = { types: Object.keys(data), getData: (type: string) => data[type] ?? "" };
  const folder = within(section("A")).getByRole("button", { name: "动作（1 张）" });
  fireEvent.dragOver(folder, { dataTransfer });
  expect(folder.getAttribute("data-drop")).toBe("true");
  fireEvent.drop(folder, { dataTransfer });
  await settle();
  expect(folder.hasAttribute("data-drop")).toBe(false);
  expect(fake.calls("edit")).toEqual([
    { command: "edit", args: { libraryId: "A", ids, edits: [{ kind: "addToFolder", folderId: "A-child" }] } },
  ]);
});

it.each([{}, { B: ["b-1"] }])("空拖放或只有其他图库的来源时不整理", async (sources) => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, edit: [] });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const data: Record<string, string> = {
    [DRAG_IMAGES]: JSON.stringify(["b-1"]),
    [DRAG_IMAGE_SOURCES]: JSON.stringify(sources),
  };
  const dataTransfer = { types: Object.keys(data), getData: (type: string) => data[type] ?? "" };
  const folder = within(section("A")).getByRole("button", { name: "动作（1 张）" });
  fireEvent.dragOver(folder, { dataTransfer });
  fireEvent.drop(folder, { dataTransfer });
  await settle();
  expect(fake.calls("edit")).toEqual([]);
  expect(props.onError).not.toHaveBeenCalled();
});

it("拖入文件夹的整理失败交给 onError", async () => {
  fakeBackend.typed({
    backup_status: empty,
    workspace_directories: directories,
    edit: () => Promise.reject(new Error("drop failed")),
  });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const data: Record<string, string> = {
    [DRAG_IMAGES]: JSON.stringify(["a-1"]),
    [DRAG_IMAGE_SOURCES]: JSON.stringify({ A: ["a-1"] }),
  };
  const dataTransfer = { types: Object.keys(data), getData: (type: string) => data[type] ?? "" };
  fireEvent.drop(within(section("A")).getByRole("button", { name: "动作（1 张）" }), { dataTransfer });
  await settle();
  expect(props.onError).toHaveBeenCalledTimes(1);
});

it("无效的图片拖放数据交给 onError", async () => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, edit: [] });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const dataTransfer = {
    types: [DRAG_IMAGES, DRAG_IMAGE_SOURCES],
    getData: (type: string) => (type === DRAG_IMAGE_SOURCES ? "{" : ""),
  };
  fireEvent.drop(within(section("A")).getByRole("button", { name: "动作（1 张）" }), { dataTransfer });
  expect(props.onError).toHaveBeenCalledWith(expect.any(SyntaxError));
  expect(fake.calls("edit")).toEqual([]);
});

it("Alt 加别的修饰键再按方向键：按键被吃掉，文件夹不动也不折起（#839 K-3）", async () => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, move_folder: null });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "folderTree", id: "A-root" })} />));
  const parent = within(section("A")).getByRole("button", { name: /^人物（/ });
  expect(fireEvent.keyDown(parent, { key: "ArrowLeft", altKey: true, ctrlKey: true })).toBe(false);
  const child = within(section("A")).getByRole("button", { name: "动作（1 张）" });
  expect(fireEvent.keyDown(child, { key: "ArrowUp", altKey: true, shiftKey: true })).toBe(false);
  await settle();
  expect(within(section("A")).getByRole("button", { name: "动作（1 张）" })).toBeTruthy();
  expect(fake.calls("move_folder")).toEqual([]);
});

const child = inA({ kind: "folderTree", id: "A-child" });
const parent = inA({ kind: "folder", id: "A-root" });
const allA = inA({ kind: "all" });

async function deletingChild(initial: WorkspaceScope) {
  const late = Promise.withResolvers<void>();
  const fake = fakeBackend.typed({
    backup_status: empty,
    workspace_directories: directories,
    delete_folder: async () => {
      await late.promise;
      return { folders: [], members: [], decisions: [], eagle: [], smartRoots: [] };
    },
    restore_folder: () => null,
  });
  const pane = (scope: WorkspaceScope) => (
    <ToastProvider>
      <WorkspacePane {...props} scope={scope} />
    </ToastProvider>
  );
  const view = await loaded(render(pane(initial)));
  fireEvent.contextMenu(within(section("A")).getByRole("button", { name: "动作（1 张）" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "删除文件夹" }));
  await waitFor(() => expect(fake.calls("delete_folder")).toHaveLength(1));
  return {
    visit: (scope: WorkspaceScope) => view.rerender(pane(scope)),
    finish: async () => {
      late.resolve();
      await screen.findByRole("button", { name: "撤销" });
    },
    undo: async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
      await settle();
      expect(fake.calls("restore_folder")).toHaveLength(1);
    },
  };
}

it.each([parent, { kind: "library", libraryId: "B", scope: { kind: "all" } } as const])(
  "删除回执前切到 %j，完成时不跳转，自己回到全部再撤销也不跳转",
  async (next) => {
    const pending = await deletingChild(child);
    pending.visit(next);
    await pending.finish();
    expect(props.onScope).not.toHaveBeenCalled();
    pending.visit(allA);
    await pending.undo();
    expect(props.onScope).not.toHaveBeenCalled();
  },
);

it("删除回执前才进入被删文件夹，完成时退回该库全部，撤销回到该文件夹", async () => {
  const pending = await deletingChild(parent);
  pending.visit(child);
  await pending.finish();
  expect(props.onScope).toHaveBeenCalledWith(allA);
  pending.visit(allA);
  await pending.undo();
  expect(props.onScope).toHaveBeenLastCalledWith(child);
});

it("删除退回全部后另选文件夹又回全部，撤销只放回文件夹", async () => {
  const pending = await deletingChild(child);
  await pending.finish();
  pending.visit(allA);
  pending.visit(parent);
  pending.visit(allA);
  await pending.undo();
  expect(props.onScope).toHaveBeenCalledTimes(1);
});

it("删除回执前收起图库并卸载目录，完成和撤销都不跳转", async () => {
  const pending = await deletingChild(child);
  fireEvent.click(arrow("A"));
  await waitFor(() => expect(section("A").querySelector("nav")).toBeNull());
  await pending.finish();
  await pending.undo();
  expect(props.onScope).not.toHaveBeenCalled();
});
