import { mixFolders, ancestors } from "./smartFolderTree";
// 子文件夹的折起（#608）：点有子文件夹的文件夹图标折起或展开，不选中这一行；← 折起、→ 展开；每个图库各记一份。
import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { tipText } from "../test/tip";
import { WorkspacePane } from "./WorkspacePane";
import { fakeBackend } from "../test/backend";
import { props, section, inA, loaded, directories, forest, pending } from "./WorkspacePane.fixtures";

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

const parentItem = () => within(section("A")).getByRole("treeitem", { name: "人物" });
/** 看得见、能操作的子文件夹行；正在收起（inert，放收起动画）的不算。 */
const child = () => {
  const row = within(section("A")).queryByRole("button", { name: "动作（1 张）" });
  return row?.closest("[inert]") ? null : row;
};

it("点图标折起、再点展开，不改正在看的范围；折起的状态记在本机", async () => {
  const view = await loaded();
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "unassigned" })} />);
  expect(parentItem().getAttribute("aria-expanded")).toBe("true");
  expect(child()).toBeTruthy();
  props.onScope.mockClear();
  fireEvent.click(parentItem().querySelector(".k-fold")!);
  expect(parentItem().getAttribute("aria-expanded")).toBe("false");
  expect(child()).toBeNull();
  expect(props.onScope).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem("kinshoko.sidebar.folded.A") ?? "[]")).toEqual(["A-root"]);
  fireEvent.click(parentItem().querySelector(".k-fold")!);
  expect(child()).toBeTruthy();
  expect(parentItem().querySelector(":scope > ul[data-manual]")).toBeTruthy();
});

it("键盘：← 折起，→ 展开；折起的分支里有选中的文件夹时，上面那一层标出来", async () => {
  const view = await loaded();
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "folder", id: "A-child" })} />);
  const row = within(parentItem()).getAllByRole("button")[0];
  expect(parentItem().hasAttribute("data-branch")).toBe(true);
  fireEvent.keyDown(row, { key: "ArrowLeft" });
  expect(child()).toBeNull();
  expect(parentItem().hasAttribute("data-branch")).toBe(true);
  fireEvent.keyDown(row, { key: "ArrowRight" });
  expect(child()).toBeTruthy();
});

it("选中的文件夹在折起的分支里时，从图库菜单新建文件夹：沿路先展开，名字输入框看得见", async () => {
  localStorage.setItem("kinshoko.sidebar.folded.A", JSON.stringify(["A-root"]));
  const view = await loaded();
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "folder", id: "A-child" })} />);
  expect(child()).toBeNull();
  fireEvent.click(within(section("A")).getByRole("button", { name: "人物参考 的操作" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "新建文件夹" }));
  expect(within(section("A")).getByRole("textbox", { name: "新文件夹名称" })).toBeTruthy();
  expect(child()).toBeTruthy();
});

it("折起时子文件夹那一块先留着放收起动画（不可操作），放完再拿掉；悬停图标写明折起还是展开", async () => {
  const view = await loaded();
  view.rerender(<WorkspacePane {...props} scope={inA({ kind: "unassigned" })} />);
  const icon = parentItem().querySelector<HTMLElement>(".k-fold")!;
  expect(await tipText(icon)).toBe("折起子文件夹");
  vi.useFakeTimers();
  fireEvent.click(icon);
  const group = parentItem().querySelector<HTMLElement>(":scope > ul")!;
  expect(group.hasAttribute("data-closing")).toBe(true);
  expect(group.hasAttribute("inert")).toBe(true);
  act(() => {
    vi.advanceTimersByTime(400);
  });
  expect(parentItem().querySelector(":scope > ul")).toBeNull();
  vi.useRealTimers();
});

it("普通行在前，智能行按各自父级排序，分支只含祖先", () => {
  const smart = (id: string, ord: number, folderId: string | null, parentId: string | null = null) => ({
    id,
    name: id,
    ord,
    folderId,
    parentId,
  });
  const { forest, parents } = mixFolders(
    [{ id: "p", name: "p", count: 0, children: [{ id: "c", name: "c", count: 0, children: [] }] }],
    [smart("b", 2, "p"), smart("a", 1, "p"), smart("d", 0, null, "a"), smart("top", 0, null)],
  );
  expect(forest.map((n) => n.id)).toEqual(["p", "top"]);
  expect(forest[0].children.map((n) => n.id)).toEqual(["c", "a", "b"]);
  expect(forest[0].children[1].children[0].id).toBe("d");
  expect(ancestors(parents, "d")).toEqual(new Set(["a", "p"]));
  expect(ancestors(parents, "c")).toEqual(new Set(["p"]));
});

it.each([false, true])("折起的祖先展开并滚到新建行，焦点已转移时不抢回（%s）", async (moved) => {
  const write = Promise.withResolvers<string>();
  fakeBackend.typed({ workspace_directories: directories, create_folder: () => write.promise });
  localStorage.setItem("kinshoko.sidebar.folded.A", JSON.stringify(["A-root", "A-child"]));
  const view = await loaded();
  const scope = inA({ kind: "folderTree", id: "A-child" });
  view.rerender(<WorkspacePane {...props} scope={scope} />);
  const menu = within(section("A")).getByRole("button", { name: "人物参考 的操作" });
  fireEvent.click(menu);
  fireEvent.click(await screen.findByRole("menuitem", { name: "新建文件夹" }));
  const input = screen.getByRole("textbox", { name: "新文件夹名称" });
  input.focus();
  fireEvent.change(input, { target: { value: "姿势" } });
  fireEvent.keyDown(input, { key: "Enter" });
  if (moved) menu.focus();
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  try {
    const data = forest();
    data.providers[0].sidebar!.folders[0].children[0].children.push({
      id: "new",
      name: "姿势",
      count: 0,
      children: [],
    });
    const refresh = async () => {
      view.rerender(<WorkspacePane {...props} scope={scope} reloadKey={1} />);
      expect(pending.length).toBeGreaterThan(1);
      await act(async () => pending.at(-1)!.resolve(data));
    };
    if (moved) await refresh();
    await act(async () => write.resolve("new"));
    if (!moved) await refresh();
    const row = section("A").querySelector("button[data-folder-id='new']");
    expect(row).toBeTruthy();
    expect(scroll.mock.contexts).toContain(row);
    scroll.mockClear();
    fireEvent(
      row!.closest("ul")!,
      Object.assign(new Event("transitionend", { bubbles: true }), { propertyName: "height" }),
    );
    expect(scroll.mock.contexts).toContain(row);
    expect(document.activeElement).toBe(moved ? menu : row);
    expect(JSON.parse(localStorage.getItem("kinshoko.sidebar.folded.A")!)).toEqual([]);
  } finally {
    scroll.mockRestore();
  }
});
