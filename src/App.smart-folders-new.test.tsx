// 新建智能文件夹的草稿（Item #176 P1-2、P1-3）与编辑中的样子（P0-3）：侧栏先在落点占住一行，
// 查找框旁写明在改哪一个，“保存”后占位行原地变成名字框。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import {
  boxConditions,
  menuItem,
  openL1,
  smartApp,
  smartFolder,
  smartFolders,
  smartNav,
  smartRow,
  textQuery,
  type,
} from "./App.smart-folders.fixtures";

vi.mock("./state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const folderRow = async (id: string) => {
  const nav = await smartNav();
  return waitFor(() => nav.querySelector<HTMLButtonElement>(`button[data-folder-id="${id}"]`) as HTMLButtonElement);
};
const placeholder = () => document.querySelector<HTMLElement>(".smart-folder-placeholder");
const newBar = () => screen.findByRole("group", { name: "新建智能文件夹" });
const field = () => screen.getByRole("combobox", { name: "查找参考图" });

/** 在普通文件夹“人物”（P）上右键新建。 */
async function newInPeople() {
  await openL1();
  fireEvent.click(await menuItem(await folderRow("P"), "新建智能文件夹"));
  return newBar();
}

describe("新建智能文件夹的草稿", () => {
  it("普通文件夹右键：先打开它，占位行在它下面，查找框拿到焦点；没有条件时“保存”不能点", async () => {
    const fake = smartApp();
    render(<App />);
    const bar = await newInPeople();
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({
        kind: "library",
        libraryId: "L1",
        scope: { kind: "folderTree", id: "P" },
      }),
    );
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(within(bar).getByText("新的智能文件夹")).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "保存" }).hasAttribute("disabled")).toBe(true);
    // 占位行与将来的新行同一层：在“人物”那一支里，排在它的子文件夹后面；它不是能拖、能选的那种行。
    const row = placeholder() as HTMLElement;
    expect(row.textContent).toBe("新的智能文件夹");
    expect(row.closest('li[aria-label="人物"]')).toBeTruthy();
    expect(row.matches("button")).toBe(false);
    // 侧栏的选中留在占位行上，不在“人物”上。
    expect(row.getAttribute("aria-current")).toBe("true");
    expect((await folderRow("P")).hasAttribute("aria-current")).toBe(false);
    // 张数菜单不另给一条“存为智能文件夹”。
    await type("手");
    await waitFor(() => expect(within(bar).getByRole("button", { name: "保存" }).hasAttribute("disabled")).toBe(false));
    expect(screen.queryByRole("button", { name: "存为智能文件夹" })).toBeNull();
  });

  it("在折起的文件夹上新建：它先展开，占位行看得见", async () => {
    smartApp();
    render(<App />);
    await openL1();
    const people = await folderRow("P");
    fireEvent.click(people.querySelector(".k-fold") as HTMLElement);
    await waitFor(() => expect(people.closest("li")?.getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(await menuItem(people, "新建智能文件夹"));
    await newBar();
    await waitFor(() => expect(placeholder()).toBeTruthy());
    expect(people.closest("li")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("点“保存”：占位行原地换成名字框并拿到焦点，回车建在这个文件夹里，新行选中、不画焦点环", async () => {
    const fake = smartApp();
    render(<App />);
    const bar = await newInPeople();
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(within(bar).getByRole("button", { name: "保存" }));
    const name = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    expect(document.activeElement).toBe(name);
    expect(name.closest('li[aria-label="人物"]')).toBeTruthy();
    expect(placeholder()).toBeNull();
    expect(screen.queryByRole("group", { name: "新建智能文件夹" })).toBeNull();
    fireEvent.change(name, { target: { value: "手部" } });
    fake.setFolders([...smartFolders, smartFolder("SF9", "手部", null, 0, textQuery("手"), "P")]);
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    expect(fake.calls("create_smart_folder")[0]!.args).toMatchObject({
      libraryId: "L1",
      name: "手部",
      parent: null,
      containingFolderId: "P",
    });
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF9" }));
    const made = await smartRow("手部");
    await waitFor(() => expect(document.activeElement).toBe(made));
    expect(made.dataset.quietFocus).toBe("");
    expect(made.getAttribute("aria-current")).toBe("page");
  });

  it("智能文件夹右键：“新建智能文件夹”在最前面，建成它的下级", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.contextMenu(await smartRow("横图"));
    const items = await screen.findAllByRole("menuitem");
    expect(items[0]!.textContent).toBe("新建智能文件夹");
    fireEvent.click(items[0]!);
    await newBar();
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" }));
    expect(placeholder()?.closest('li[aria-label="横图"]')).toBeTruthy();
    await type("手");
    fireEvent.click(within(await newBar()).getByRole("button", { name: "保存" }));
    const name = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    fireEvent.change(name, { target: { value: "手部" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() =>
      expect(fake.calls("create_smart_folder")[0]?.args).toMatchObject({ parent: "SF1", containingFolderId: null }),
    );
  });

  it("点“取消”：草稿放下，查找框空出来，墙留在这个文件夹", async () => {
    const fake = smartApp();
    render(<App />);
    const bar = await newInPeople();
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(within(bar).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(placeholder()).toBeNull());
    expect(screen.queryByRole("group", { name: "新建智能文件夹" })).toBeNull();
    await waitFor(() => expect(boxConditions(fake)).toEqual([]));
    expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "folderTree", id: "P" } });
    expect(fake.calls("create_smart_folder")).toEqual([]);
  });

  it("Esc：打了一半的字先清掉，再按一次放下草稿", async () => {
    smartApp();
    render(<App />);
    await newInPeople();
    fireEvent.change(field(), { target: { value: "手" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect((field() as HTMLInputElement).value).toBe("");
    expect(placeholder()).toBeTruthy();
    fireEvent.keyDown(field(), { key: "Escape" });
    await waitFor(() => expect(placeholder()).toBeNull());
    expect(screen.queryByRole("group", { name: "新建智能文件夹" })).toBeNull();
  });

  it("侧栏收起了（窄窗口里浮起的侧栏选范围后会收起）：点“保存”时先打开，名字框看得见", async () => {
    smartApp();
    render(<App />);
    const bar = await newInPeople();
    await type("手");
    fireEvent.click(screen.getByRole("button", { name: "收起侧栏" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "展开侧栏" })).toBeTruthy());
    await waitFor(() => expect(within(bar).getByRole("button", { name: "保存" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(bar).getByRole("button", { name: "保存" }));
    await screen.findByRole("textbox", { name: "智能文件夹名称" });
    // 收起后侧栏是抽屉：从把手上抽出来，盖在墙上。
    expect(screen.getByRole("button", { name: "展开侧栏" }).getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector<HTMLElement>(".sidebar-slot")?.dataset.collapsed).toBe("false");
  });

  it("在侧栏点了别处：草稿放下", async () => {
    smartApp();
    render(<App />);
    await newInPeople();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(placeholder()).toBeNull());
    expect(screen.queryByRole("group", { name: "新建智能文件夹" })).toBeNull();
  });

  it("点墙上正看着的那一行（这个文件夹、图库标题）也算去了别处：草稿放下", async () => {
    smartApp();
    render(<App />);
    await newInPeople();
    fireEvent.click(await folderRow("P"));
    await waitFor(() => expect(placeholder()).toBeNull());
    fireEvent.click(screen.getAllByRole("button", { name: "甲库 的操作" })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建智能文件夹" }));
    await newBar();
    fireEvent.click(screen.getAllByRole("button", { name: "甲库（2 张）" })[0] as HTMLElement);
    await waitFor(() => expect(placeholder()).toBeNull());
    expect(screen.queryByRole("group", { name: "新建智能文件夹" })).toBeNull();
  });

  it("Esc 落在顶栏弹出的浮层里（标签分组）：只收起浮层，草稿还在", async () => {
    smartApp();
    render(<App />);
    await newInPeople();
    fireEvent.click(screen.getByRole("button", { name: "标签分组" }));
    const pop = await screen.findByRole("dialog", { name: "标签分组" });
    fireEvent.keyDown(pop, { key: "Escape" });
    expect(placeholder()).toBeTruthy();
    expect(screen.getByRole("group", { name: "新建智能文件夹" })).toBeTruthy();
  });

  it("图库菜单的“新建智能文件夹”：占位行在顶层最后，墙看整个图库", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(screen.getAllByRole("button", { name: "甲库 的操作" })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建智能文件夹" }));
    await newBar();
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
    );
    const row = placeholder() as HTMLElement;
    expect(row.closest("li[role=treeitem]")).toBeNull();
    // 图库标题不标选中，选中留在占位行。
    expect(screen.getAllByRole("button", { name: "甲库（2 张）" })[0]!.hasAttribute("aria-current")).toBe(false);
  });
});

describe("编辑条件时侧栏的样子", () => {
  it("改条件时按 Esc：和“取消”一样回到它，查找框空出来；打了一半的字先清掉", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await menuItem(await smartRow("竖版"), "编辑条件"));
    await screen.findByRole("group", { name: "编辑竖版的条件" });
    fireEvent.change(field(), { target: { value: "手" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(screen.getByRole("group", { name: "编辑竖版的条件" })).toBeTruthy();
    fireEvent.keyDown(field(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("group", { name: "编辑竖版的条件" })).toBeNull());
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1a" }));
    expect(boxConditions(fake)).toEqual([]);
    expect(fake.calls("update_smart_folder_query")).toEqual([]);
  });

  it("改顶层智能文件夹时点图库标题（墙正看着的范围）：这次编辑放下", async () => {
    smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await menuItem(await smartRow("横图"), "编辑条件"));
    await screen.findByRole("group", { name: "编辑横图的条件" });
    fireEvent.click(screen.getAllByRole("button", { name: "甲库（2 张）" })[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole("group", { name: "编辑横图的条件" })).toBeNull());
    expect((await smartRow("横图")).hasAttribute("data-editing")).toBe(false);
  });

  it("高亮留在被编辑的那一行，标成编辑中；墙看的上级不标选中；查找框旁写它的名字", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await menuItem(await smartRow("竖版"), "编辑条件"));
    const bar = await screen.findByRole("group", { name: "编辑竖版的条件" });
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" }));
    const edited = await smartRow("竖版");
    expect(edited.dataset.editing).toBe("true");
    expect(edited.getAttribute("aria-current")).toBe("true");
    expect((await smartRow("横图")).hasAttribute("aria-current")).toBe(false);
    expect(within(bar).getByText("竖版")).toBeTruthy();
    expect(bar.querySelector(".kubai-icon-folder-search")).toBeTruthy();
  });
});
