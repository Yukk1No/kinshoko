// 存为智能文件夹与编辑条件（#1191、Q113）：和新建用同一个对话框，保存一次写入名称、位置与条件。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import {
  boxConditions,
  chips,
  dialogParts,
  editDialog,
  menuItem,
  openL1,
  saveAsDialog,
  smartApp,
  smartFolder,
  smartFolders,
  smartNav,
  smartRow,
  textQuery,
  wallQuery,
} from "./App.smart-folders.fixtures";
import type { SearchInput } from "./bindings/SearchInput";
import { pickerNames, pickOption } from "./test/picker";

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
  vi.restoreAllMocks();
});

const hand = textQuery("手").conditions[0];

describe("存为智能文件夹", () => {
  it("没有查找条件时张数和菜单都不出现", async () => {
    smartApp();
    render(<App />);
    await openL1();
    await smartNav();
    expect(screen.queryByRole("button", { name: "存为智能文件夹" })).toBeNull();
  });

  it("条件带进对话框，光标在名称里；建好后打开它，查找框空出来", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    const { name, place, confirm, chips: dialogChips } = dialogParts(await saveAsDialog(fake));
    await waitFor(() => expect(document.activeElement).toBe(name));
    await waitFor(() => expect(name.value).toBe("手"));
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, 1]);
    expect(place.textContent).toBe("甲库");
    expect(dialogChips()).toEqual(["“手”"]);
    fireEvent.change(name, { target: { value: "手部" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    expect(fake.calls("create_smart_folder")[0]!.args).toEqual({
      libraryId: "L1",
      edit: {
        scope: { kind: "library" },
        name: "手部",
        parent: null,
        containingFolderId: null,
        query: { conditions: [hand], exact: false },
      },
    });
    await waitFor(() => expect(wallQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF9" }));
    expect(boxConditions(fake)).toEqual([]);
  });

  it("取消：查找框里的条件还在", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(dialogParts(await saveAsDialog(fake)).cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(chips()).toEqual(["“手”"]);
    expect(boxConditions(fake)).toHaveLength(1);
    expect(fake.calls("create_smart_folder")).toEqual([]);
  });

  it("在全部图片里连着几个图库：先挑图库，存进挑的那个", async () => {
    const fake = smartApp();
    render(<App />);
    await screen.findAllByRole("button", { name: "甲库（2 张）" });
    const { confirm } = dialogParts(await saveAsDialog(fake, 1));
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(fake.calls("create_smart_folder")[0]?.args).toMatchObject({
        libraryId: "L2",
        edit: { scope: { kind: "library" }, parent: null, query: { conditions: [hand] } },
      }),
    );
  });

  it("在文件夹里存：位置先填这个文件夹，条件不变；侧栏滚到新的那一行并选中它", async () => {
    const fake = smartApp();
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    render(<App />);
    await openL1();
    fireEvent.click(within(await smartNav()).getByRole("button", { name: "人物（1 张）" }));
    await waitFor(() => expect(wallQuery(fake).scope).toMatchObject({ scope: { kind: "folderTree", id: "P" } }));
    const { place, confirm, name } = dialogParts(await saveAsDialog(fake));
    await waitFor(() => expect(place.textContent).toBe("人物"));
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fake.setFolders([...smartFolders, smartFolder("SF9", "人物的手", null, 0, textQuery("手"), "P")]);
    fireEvent.change(name, { target: { value: "人物的手" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    expect(fake.calls("create_smart_folder")[0]!.args.edit).toMatchObject({
      scope: { kind: "folder", id: "P" },
      name: "人物的手",
      parent: null,
      containingFolderId: "P",
      query: { conditions: [hand], exact: false },
    });
    const row = await smartRow("人物的手");
    expect(row.dataset.parentFolder).toBe("P");
    await waitFor(() => expect(row.getAttribute("aria-current")).toBe("page"));
    await waitFor(() => expect(scrolled.mock.contexts).toContain(row));
  });

  it("图库托盘收着时存：存好后托盘仍展开，新的一行看得见", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click((await screen.findAllByRole("button", { name: "收起甲库" }))[0] as HTMLElement);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "展开甲库" })).toHaveLength(2));
    const { confirm } = dialogParts(await saveAsDialog(fake));
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fake.setFolders([...smartFolders, smartFolder("SF9", "手", null, 2, textQuery("手"))]);
    fireEvent.click(confirm);
    const row = await smartRow("手");
    await waitFor(() => expect(row.getAttribute("aria-current")).toBe("page"));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(row.isConnected).toBe(true);
  });

  it("在智能文件夹里存：位置先填它，建成它的下级", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(wallQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" }));
    const { confirm } = dialogParts(await saveAsDialog(fake));
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(fake.calls("create_smart_folder")[0]?.args.edit).toMatchObject({
        scope: { kind: "smartFolder", id: "SF1" },
        parent: "SF1",
        containingFolderId: null,
      }),
    );
  });
});

describe("编辑条件", () => {
  async function edit(name: string) {
    await openL1();
    fireEvent.click(await menuItem(await smartRow(name), "编辑条件…"));
    return editDialog();
  }

  it("顶层失效范围不给全库预览，主动修复后才查询", async () => {
    const fake = smartApp({
      folders: [
        {
          ...smartFolder("lost", "旧图", null, 0, textQuery("旧")),
          scope: { kind: "folder", id: "gone" },
          scopeBase: { kind: "unavailable" },
        },
      ],
    });
    render(<App />);
    const dialog = await edit("旧图");
    // 失效范围是一枚提醒胶囊，不是单选；预览处只说先重选，不查整个图库。
    expect(within(dialog).queryAllByRole("radio")).toEqual([]);
    expect(
      within(dialog)
        .getByRole("button", { name: /原文件夹已删除/ })
        .getAttribute("aria-haspopup"),
    ).toBe("listbox");
    within(dialog).getByText("原来的来源文件夹已被删除，请先重新选择收图范围");
    expect(dialog.querySelector(".smart-folder-outcome")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "改用整个图库" }));
    await within(dialog).findByText("原 2 张 → 现 2 张");
    // 原范围已经没有了：修好后不再并排一格坏掉的范围，只剩整个图库的胶囊。
    expect(
      within(dialog)
        .getByRole("button", { name: /^整个图库/ })
        .getAttribute("aria-haspopup"),
    ).toBe("listbox");
    fireEvent.click(dialogParts(dialog).confirm);
    await waitFor(() =>
      expect(fake.calls("edit_smart_folder")[0]?.args.edit).toMatchObject({ scope: { kind: "library" } }),
    );
  });
  it("名称、位置、条件都是保存的样子，预览是它现在的图；墙不动", async () => {
    const fake = smartApp();
    render(<App />);
    const dialog = await edit("竖版");
    const { name, place, conditions, chips: dialogChips } = dialogParts(dialog);
    await waitFor(() => expect(document.activeElement).toBe(conditions));
    expect(name.value).toBe("竖版");
    await waitFor(() => expect(place.textContent).toBe("横图"));
    expect(dialogChips()).toEqual(["“竖”"]);
    await within(dialog).findByText("当前符合 2 张");
    within(dialog).getByText("之后「横图」内的新图会自动收进来");
    expect(wallQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } });
    expect(chips()).toEqual([]);
  });

  it("改条件时写出前后张数；保存一次写入名称、位置与条件，仍看着原来的地方", async () => {
    const fake = smartApp({
      // 它自己有 3 张，再加一个条件剩 1 张。
      matches: ({ scope }) => (scope.kind === "smartFolder" && scope.id === "SF1a" ? 3 : 1),
    });
    render(<App />);
    const dialog = await edit("竖版");
    await within(dialog).findByText("当前符合 3 张");
    const { name, place, write, confirm } = dialogParts(dialog);
    write("少女");
    await within(dialog).findByText("原 3 张 → 现 1 张");
    fireEvent.change(name, { target: { value: "竖版少女" } });
    await pickOption(place, "人物");
    expect(fake.calls("edit_smart_folder")).toEqual([]);
    const wall = wallQuery(fake).scope;
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fake.calls("edit_smart_folder").map((call) => call.args)).toEqual([
      {
        libraryId: "L1",
        folderId: "SF1a",
        expectedToken: "SF1a",
        edit: {
          scope: { kind: "smartFolder", id: "SF1" },
          name: "竖版少女",
          parent: null,
          containingFolderId: "P",
          query: { conditions: [textQuery("竖").conditions[0], textQuery("少女").conditions[0]], exact: false },
        },
      },
    ]);
    expect(wallQuery(fake).scope).toEqual(wall);
  });

  it("位置里没有它自己和它的下级", async () => {
    smartApp();
    render(<App />);
    const { place } = dialogParts(await edit("横图"));
    await waitFor(() => expect(place.textContent).toBe("甲库"));
    expect(await pickerNames(place)).toEqual(["甲库", "人物", "发型", "参考", "发型", "坏引用"]);
  });

  it("清空条件后不能保存，名称还是原来的；取消不写", async () => {
    const fake = smartApp();
    render(<App />);
    const dialog = await edit("竖版");
    fireEvent.click(await within(dialog).findByRole("button", { name: "去掉这个条件" }));
    const { confirm, cancel, name, conditions } = dialogParts(dialog);
    await waitFor(() => expect(confirm.disabled).toBe(true));
    expect(name.value).toBe("竖版");
    expect(document.activeElement).toBe(conditions);
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fake.calls("edit_smart_folder")).toEqual([]);
  });

  it("没存上：对话框留着，写明原因，改的都在", async () => {
    const fake = smartApp();
    fake.on("edit_smart_folder", () => Promise.reject({ code: "smartFolderCycle", detail: null }));
    render(<App />);
    const dialog = await edit("竖版");
    const { write, confirm, chips: dialogChips } = dialogParts(dialog);
    write("手");
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    expect((await within(dialog).findByRole("alert")).textContent).toBe("无法保存：智能文件夹不能移进自己或下级");
    expect(dialogChips()).toEqual(["“竖”", "“手”"]);
  });

  it("两个图库有同一文件夹编号时，按智能文件夹所在图库写名字", async () => {
    const query: SearchInput = { conditions: [{ any: [{ kind: "folder", id: "P" }], negate: false }], exact: true };
    const fake = smartApp({ folders: [{ ...smartFolders[0]!, query }] });
    fake.on("workspace_resolve", () => ({ conditions: [{ any: [], negate: false }] }));
    render(<App />);
    const { chips: dialogChips } = dialogParts(await edit("横图"));
    await waitFor(() => expect(dialogChips()).toEqual(["文件夹：人物"]));
  });

  it("文件夹、收进时间这类项写得出名字；去掉一项再保存只少这一项", async () => {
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
    const dialog = await edit("横图");
    const { confirm, chips: dialogChips } = dialogParts(dialog);
    await waitFor(() =>
      expect(dialogChips()).toEqual(["文件夹：人物", "最近 30 天收进", "来源链接含“pixiv”", "分组：手部"]),
    );
    const collected = [...dialog.querySelectorAll<HTMLElement>(".is-condition")][1] as HTMLElement;
    fireEvent.click(within(collected).getByRole("button", { name: "去掉这个条件" }));
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.calls("edit_smart_folder")).toHaveLength(1));
    expect(fake.calls("edit_smart_folder")[0]!.args.edit).toMatchObject({
      query: { conditions: [saved.conditions[0], saved.conditions[2], saved.conditions[3]], exact: true },
    });
  });
});
