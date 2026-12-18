// 查找框里的智能文件夹（#1191）：存为智能文件夹（去哪个图库、带上所在文件夹、建成下级）与编辑条件的保存、取消。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import {
  boxConditions,
  chips,
  deferred,
  menuItem,
  openL1,
  smartApp,
  smartFolder,
  smartFolders,
  smartNav,
  smartRow,
  textQuery,
  type,
  type SmartApp,
} from "./App.smart-folders.fixtures";
import type { SearchInput } from "./bindings/SearchInput";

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

const saveMenu = () => screen.findByRole("button", { name: "存为智能文件夹" });

/** 查找框里打一个词，点张数选“存为智能文件夹”，在侧栏的名字框里起名。 */
async function saveAs(fake: SmartApp, name: string, pick?: (items: HTMLElement[]) => HTMLElement) {
  await type("手");
  await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
  fireEvent.click(await saveMenu());
  if (pick) {
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
    fireEvent.click(pick(await screen.findAllByRole("menuitem", { name: "甲库" })));
  } else {
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
  }
  const field = await screen.findByRole("textbox", { name: "智能文件夹名称" });
  fireEvent.change(field, { target: { value: name } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
  return fake.calls("create_smart_folder")[0]!.args;
}

const hand = textQuery("手").conditions[0];

describe("存为智能文件夹", () => {
  it("建好还在路上时开始编辑别的：回来以后不清那边的查找框，也不拉过去", async () => {
    const fake = smartApp();
    const slow = deferred<string>();
    fake.on("create_smart_folder", () => slow.promise);
    render(<App />);
    await openL1();
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(await saveMenu());
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
    const field = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    fireEvent.change(field, { target: { value: "手部" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    fireEvent.click(await menuItem(await smartRow("坏引用"), "编辑条件"));
    await screen.findByRole("group", { name: "编辑坏引用的条件" });
    await act(async () => slow.resolve("SF9"));
    await waitFor(() => expect(fake.calls("smart_folders").length).toBeGreaterThan(1));
    expect(screen.getByRole("group", { name: "编辑坏引用的条件" })).toBeTruthy();
    expect(chips()).toEqual(["“旧”"]);
  });

  it("没有查找条件时张数和菜单都不出现", async () => {
    smartApp();
    render(<App />);
    await openL1();
    await smartNav();
    expect(screen.queryByRole("button", { name: "存为智能文件夹" })).toBeNull();
  });

  it("在图库里存：存进这个图库的顶层，打开新建的那个，查找框空出来", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    expect(await saveAs(fake, "手部")).toEqual({
      libraryId: "L1",
      name: "手部",
      parent: null,
      containingFolderId: null,
      query: { conditions: [hand], exact: false },
    });
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF9" }));
    expect(boxConditions(fake)).toEqual([]);
  });

  it("在全部图片里连着几个图库：展开成图库列表，存进挑的那个", async () => {
    const fake = smartApp();
    render(<App />);
    await screen.findAllByRole("button", { name: "甲库（2 张）" });
    const args = await saveAs(fake, "手部", (items) => {
      expect(items).toHaveLength(2);
      return items[1] as HTMLElement;
    });
    expect(args).toMatchObject({ libraryId: "L2", parent: null, query: { conditions: [hand] } });
  });

  it("在文件夹里存：直接放进这个文件夹，条件不变；侧栏滚到新的那一行并选中它", async () => {
    const fake = smartApp();
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    render(<App />);
    await openL1();
    fireEvent.click(within(await smartNav()).getByRole("button", { name: "人物（1 张）" }));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ scope: { kind: "folderTree", id: "P" } }));
    // 名字框出现在“人物”下面那一层。
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(await saveMenu());
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
    const field = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    expect(field.closest("ul")?.closest("li")?.getAttribute("aria-label")).toBe("人物");
    fake.setFolders([...smartFolders, smartFolder("SF9", "人物的手", null, 0, textQuery("手"), "P")]);
    fireEvent.change(field, { target: { value: "人物的手" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    expect(fake.calls("create_smart_folder")[0]!.args).toEqual({
      libraryId: "L1",
      name: "人物的手",
      parent: null,
      containingFolderId: "P",
      query: { conditions: [hand], exact: false },
    });
    const row = await smartRow("人物的手");
    expect(row.dataset.parentFolder).toBe("P");
    await waitFor(() => expect(row.getAttribute("aria-current")).toBe("page"));
    await waitFor(() => expect(scrolled.mock.contexts).toContain(row));
    scrolled.mockRestore();
  });

  it("图库托盘收着时存：存好后托盘仍展开，新的一行看得见", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click((await screen.findAllByRole("button", { name: "收起甲库" }))[0] as HTMLElement);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "展开甲库" })).toHaveLength(2));
    fake.setFolders([...smartFolders, smartFolder("SF9", "手部", null, 2, textQuery("手"))]);
    await saveAs(fake, "手部");
    const row = await smartRow("手部");
    await waitFor(() => expect(row.getAttribute("aria-current")).toBe("page"));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(row.isConnected).toBe(true);
    expect(screen.getAllByRole("button", { name: "收起甲库" })).toHaveLength(1);
  });

  it("在智能文件夹里存：建成它的下级", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" }));
    expect(await saveAs(fake, "横图里的手")).toMatchObject({
      libraryId: "L1",
      parent: "SF1",
      containingFolderId: null,
    });
  });

  it("侧栏收着时先打开，名字框看得见", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "收起侧栏" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "展开侧栏" })).toBeTruthy());
    fireEvent.click(await saveMenu());
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
    await screen.findByRole("textbox", { name: "智能文件夹名称" });
    // 收起后侧栏是抽屉：从把手上抽出来，盖在墙上。
    expect(screen.getByRole("button", { name: "展开侧栏" }).getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector<HTMLElement>(".sidebar-slot")?.dataset.collapsed).toBe("false");
  });
});

describe("编辑条件", () => {
  /** 打开“编辑条件”：墙退到上级，查找框里是保存的条件。 */
  async function edit(name: string) {
    await openL1();
    fireEvent.click(await smartRow(name));
    fireEvent.click(await menuItem(await smartRow(name), "编辑条件"));
    return screen.findByRole("group", { name: `编辑${name}的条件` });
  }

  it("点击智能文件夹清空之前的查找，点正在预览的上级也结束编辑", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(boxConditions(fake)).toEqual([]));
    fireEvent.click(await menuItem(await smartRow("竖版"), "编辑条件"));
    const bar = await screen.findByRole("group", { name: "编辑竖版的条件" });
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(bar.isConnected).toBe(false));
    expect(chips()).toEqual([]);
  });

  it("两个图库有同一文件夹编号时，编辑预览按智能文件夹所在图库查找", async () => {
    const query: SearchInput = { conditions: [{ any: [{ kind: "folder", id: "P" }], negate: false }], exact: true };
    const fake = smartApp({ folders: [{ ...smartFolders[0]!, query }] });
    fake.on("workspace_resolve", () => ({ conditions: [{ any: [], negate: false }] }));
    render(<App />);
    await edit("横图");
    await waitFor(() => expect(chips()).toEqual(["文件夹：人物"]));
    expect(boxConditions(fake)).toEqual([{ any: [{ kind: "folder", id: "P", libraryId: "L1" }], negate: false }]);
  });

  it("墙看它的上级，条件在查找框里；原样保存写回同样的条件，回到它，查找框空出来", async () => {
    const fake = smartApp();
    render(<App />);
    const bar = await edit("竖版");
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" }));
    expect(boxConditions(fake)).toHaveLength(1);
    expect(chips()).toEqual(["“竖”"]);
    fireEvent.click(within(bar).getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(fake.calls("update_smart_folder_query").at(-1)?.args).toEqual({
        libraryId: "L1",
        folderId: "SF1a",
        query: textQuery("竖"),
      }),
    );
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1a" }));
    expect(boxConditions(fake)).toEqual([]);
    expect(screen.queryByRole("group", { name: "编辑竖版的条件" })).toBeNull();
  });

  it("保存还在路上时又开始编辑别的：回来以后不清那边的查找框，也不拉回去", async () => {
    const fake = smartApp();
    const slow = deferred<null>();
    fake.on("update_smart_folder_query", () => slow.promise);
    render(<App />);
    fireEvent.click(within(await edit("竖版")).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(fake.calls("update_smart_folder_query")).toHaveLength(1));
    fireEvent.click(await menuItem(await smartRow("坏引用"), "编辑条件"));
    await screen.findByRole("group", { name: "编辑坏引用的条件" });
    await act(async () => slow.resolve(null));
    await waitFor(() => expect(fake.calls("smart_folders").length).toBeGreaterThan(1));
    expect(screen.getByRole("group", { name: "编辑坏引用的条件" })).toBeTruthy();
    expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } });
    expect(chips()).toEqual(["“旧”"]);
  });

  it("顶层的智能文件夹改条件时墙看整个图库", async () => {
    const fake = smartApp();
    render(<App />);
    await edit("横图");
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
    );
  });

  it("放在文件夹里的智能文件夹改条件时墙看那个文件夹（连同子文件夹）", async () => {
    const fake = smartApp({ folders: [...smartFolders, smartFolder("SF3", "蓝发", null, 0, textQuery("蓝"), "P")] });
    render(<App />);
    const bar = await edit("蓝发");
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({
        kind: "library",
        libraryId: "L1",
        scope: { kind: "folderTree", id: "P" },
      }),
    );
    expect(chips()).toEqual(["“蓝”"]);
    expect(bar.isConnected).toBe(true);
  });

  it("文件夹、收进时间这类项在查找框里写得出名字；去掉一项再保存只少这一项", async () => {
    const saved: SearchInput = {
      conditions: [
        { any: [{ kind: "folder", id: "P" }], negate: false },
        { any: [{ kind: "collected", withinDays: 30 }], negate: false },
        { any: [{ kind: "sourceLink", text: "pixiv" }], negate: false },
        { any: [{ kind: "group", id: "G1" }], negate: false },
      ],
      exact: true,
    };
    const fake = smartApp({ folders: [{ ...smartFolders[0]!, query: saved }] });
    fake.on("workspace_tag_groups", () => [{ id: "G1", name: "手部", namespace: null, tags: [] }]);
    render(<App />);
    await edit("横图");
    await waitFor(() => expect(chips()).toEqual(["文件夹：人物", "最近 30 天收进", "来源链接含“pixiv”", "分组：手部"]));
    const collected = [...document.querySelectorAll<HTMLElement>(".topbar .is-condition")][1] as HTMLElement;
    fireEvent.click(within(collected).getByRole("button", { name: "去掉这个条件" }));
    fireEvent.click(await screen.findByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(fake.calls("update_smart_folder_query").at(-1)?.args.query).toEqual({
        conditions: [saved.conditions[0], saved.conditions[2], saved.conditions[3]],
        exact: true,
      }),
    );
  });

  it("取消不写回，回到它，查找框空出来", async () => {
    const fake = smartApp();
    render(<App />);
    const bar = await edit("竖版");
    await type("手");
    fireEvent.click(within(bar).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1a" }));
    expect(boxConditions(fake)).toEqual([]);
    expect(fake.calls("update_smart_folder_query")).toEqual([]);
  });

  it("查找框空了不能保存；改条件时不出现“存为”", async () => {
    const fake = smartApp();
    render(<App />);
    const bar = await edit("竖版");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "存为智能文件夹" })).toBeNull();
    fireEvent.click(
      within(document.querySelector(".topbar .is-condition") as HTMLElement).getByRole("button", {
        name: "去掉这个条件",
      }),
    );
    await waitFor(() => expect(within(bar).getByRole("button", { name: "保存" }).hasAttribute("disabled")).toBe(true));
  });

  it("改条件时点“新建智能文件夹”：这次编辑放下，查找框空出来，换成新建的草稿", async () => {
    const fake = smartApp();
    render(<App />);
    await edit("竖版");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(screen.getAllByRole("button", { name: "甲库 的操作" })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建智能文件夹" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "编辑竖版的条件" })).toBeNull());
    await waitFor(() => expect(boxConditions(fake)).toEqual([]));
    const bar = await screen.findByRole("group", { name: "新建智能文件夹" });
    await type("手");
    fireEvent.click(within(bar).getByRole("button", { name: "保存" }));
    await screen.findByRole("textbox", { name: "智能文件夹名称" });
    expect(fake.calls("update_smart_folder_query")).toEqual([]);
  });

  it("改条件时删掉了它：这次编辑放下，查找框空出来，墙留在上级", async () => {
    const fake = smartApp();
    render(<App />);
    await edit("竖版");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(await menuItem(await smartRow("竖版"), "删除智能文件夹"));
    await waitFor(() => expect(screen.queryByRole("group", { name: "编辑竖版的条件" })).toBeNull());
    await waitFor(() => expect(boxConditions(fake)).toEqual([]));
    expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" });
    expect(fake.calls("update_smart_folder_query")).toEqual([]);
  });

  it("保存还在路上时删掉了它：没存上也不回到编辑里", async () => {
    const fake = smartApp();
    const slow = deferred<null>();
    fake.on("update_smart_folder_query", () => slow.promise);
    render(<App />);
    fireEvent.click(within(await edit("竖版")).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(fake.calls("update_smart_folder_query")).toHaveLength(1));
    fireEvent.click(await menuItem(await smartRow("竖版"), "删除智能文件夹"));
    await screen.findByRole("button", { name: "撤销" });
    await act(async () => slow.reject(new Error("gone")));
    expect(screen.queryByRole("group", { name: "编辑竖版的条件" })).toBeNull();
  });

  it("改条件时在侧栏点了别处：这次编辑放下", async () => {
    const fake = smartApp();
    render(<App />);
    await edit("竖版");
    fireEvent.click(await smartRow("坏引用"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF2" }));
    expect(screen.queryByRole("group", { name: "编辑竖版的条件" })).toBeNull();
  });
});
