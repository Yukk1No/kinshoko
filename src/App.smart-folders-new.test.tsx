// 新建智能文件夹的对话框（Q113）：名称、位置、条件和里面的图在一屏，一次确认；取消后什么都没变。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import {
  boxConditions,
  chips,
  commonTag,
  deferred,
  dialogParts,
  menuItem,
  newDialog,
  openL1,
  previewQuery,
  resolved,
  smartApp,
  smartFolder,
  smartFolders,
  smartNav,
  smartRow,
  textQuery,
  wallQuery,
} from "./App.smart-folders.fixtures";
import { fakeBackend } from "./test/backend";
import { pickerNames, pickerRows, pickOption, pickValue } from "./test/picker";
import { ResultCountMenu } from "./workspace/SmartFolderTopbar";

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

const folderRow = async (id: string) => {
  const nav = await smartNav();
  return waitFor(() => {
    const row = nav.querySelector<HTMLButtonElement>(`button[data-folder-id="${id}"]`);
    expect(row).toBeTruthy();
    return row as HTMLButtonElement;
  });
};
const inPeople = { kind: "library", libraryId: "L1", scope: { kind: "folderTree", id: "P" } };
const wholeLibrary = { kind: "library", libraryId: "L1", scope: { kind: "all" } };

/** 在普通文件夹“人物”（P）上右键新建。 */
async function newInPeople() {
  await openL1();
  fireEvent.click(await menuItem(await folderRow("P"), "新建智能文件夹…"));
  return newDialog();
}

describe("打开新建智能文件夹的对话框", () => {
  it("普通夹右键默认全库，主动切换才限定范围", async () => {
    const fake = smartApp();
    render(<App />);
    const dialog = await newInPeople();
    // 两格分段：整个图库默认选中，第二格是右键的文件夹，长名称在段里省略。
    const segments = within(within(dialog).getByRole("radiogroup", { name: "收图范围" }));
    expect(segments.getByRole("radio", { name: "整个图库" }).getAttribute("aria-checked")).toBe("true");
    const people = await segments.findByRole("radio", { name: "仅「人物」内" });
    expect(people.getAttribute("aria-checked")).toBe("false");
    expect(people.querySelector(".k-seg-label")?.textContent).toBe("人物");
    fireEvent.click(people);
    dialogParts(dialog).write("手");
    await waitFor(() => expect(previewQuery(fake)?.scope).toEqual(inPeople));
  });
  it("空普通夹不默认限定，仍可按完整路径选择同名空夹", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await menuItem(await folderRow("PH"), "新建智能文件夹…"));
    const dialog = await newDialog();
    // 只有整个图库一个选项：不画孤零零的单选，是一枚下拉胶囊，展开整棵树。
    expect(within(dialog).queryAllByRole("radio")).toEqual([]);
    const pill = within(dialog).getByRole("button", { name: /^整个图库/ });
    await pickOption(pill, "参考 / 发型");
    expect(within(dialog).getByRole("radio", { name: "仅「发型」内" }).getAttribute("aria-checked")).toBe("true");
    dialogParts(dialog).write("手");
    await waitFor(() => expect(previewQuery(fake)?.scope).toMatchObject({ scope: { kind: "folderTree", id: "RH" } }));
  });
  it("位置先填右键的文件夹，光标在条件里，还没条件时不能新建；墙不动", async () => {
    const fake = smartApp();
    render(<App />);
    const dialog = await newInPeople();
    const { name, place, conditions, confirm } = dialogParts(dialog);
    await waitFor(() => expect(place.textContent).toBe("人物"));
    await waitFor(() => expect(document.activeElement).toBe(conditions));
    expect(name.value).toBe("");
    expect(confirm.disabled).toBe(true);
    expect(wallQuery(fake).scope).toEqual(wholeLibrary);
  });

  it("列出这个位置里常见的标签，每个带三张图和张数；点一个就加进条件，名称跟着写好", async () => {
    const fake = smartApp({ commonTags: [commonTag("红发", 3), commonTag("侧脸", 1)], matches: () => 3 });
    render(<App />);
    const dialog = await newInPeople();
    await within(dialog).findByText("整个图库里的常用标签");
    expect(fake.calls("smart_folder_common_tags").at(-1)?.args).toMatchObject({ scope: wholeLibrary, safeMode: false });
    const red = within(dialog).getByRole("button", { name: "红发 3 张" });
    expect(red.querySelectorAll("img")).toHaveLength(3);
    fireEvent.click(red);
    const { name, conditions, confirm } = dialogParts(dialog);
    expect(document.activeElement).toBe(conditions);
    await waitFor(() => expect(name.value).toBe("红发"));
    await within(dialog).findByText("当前符合 3 张");
    expect(within(dialog).getByText("之后有符合的新图会自动收进来")).toBeTruthy();
    expect(within(dialog).queryByText("整个图库里的常用标签")).toBeNull();
    expect(previewQuery(fake)).toMatchObject({
      scope: wholeLibrary,
      conditions: { conditions: [{ any: [{ kind: "tag", tag: { id: "红发" } }], negate: false }] },
    });
    expect(confirm.disabled).toBe(false);
  });

  it("打开精确查找后按精确的重新列：张数和点了以后查到的一致", async () => {
    const fake = smartApp({ commonTags: [commonTag("红发", 3)] });
    render(<App />);
    const dialog = await newInPeople();
    await within(dialog).findByText("整个图库里的常用标签");
    expect(fake.calls("smart_folder_common_tags").at(-1)?.args).toMatchObject({ exact: false });
    fireEvent.click(within(dialog).getByRole("button", { name: "精确查找" }));
    await waitFor(() =>
      expect(fake.calls("smart_folder_common_tags").at(-1)?.args).toMatchObject({ scope: wholeLibrary, exact: true }),
    );
  });

  it("常见的标签读不到：说一次原因，对话框照常能用", async () => {
    const fake = smartApp({ matches: () => 3 });
    fake.on("smart_folder_common_tags", () => Promise.reject({ code: "message", message: "读不出标签" }));
    render(<App />);
    const dialog = await newInPeople();
    await screen.findByText(/读不出标签/);
    const { conditions, confirm } = dialogParts(dialog);
    fireEvent.change(conditions, { target: { value: "红" } });
    fireEvent.keyDown(conditions, { key: "Enter" });
    await waitFor(() => expect(confirm.disabled).toBe(false));
    expect(screen.getAllByText(/读不出标签/)).toHaveLength(1);
  });

  it("零结果时查不出去掉哪个条件有图：原因只说一次，仍能新建", async () => {
    let failing = false;
    smartApp({
      matches: ({ conditions }) => {
        if (failing && conditions.conditions.length === 2) throw { code: "message", message: "读不出预览" };
        return 0;
      },
    });
    render(<App />);
    const dialog = await newInPeople();
    const { write, confirm } = dialogParts(dialog);
    write("红");
    write("蓝");
    await within(dialog).findByText("暂时没有符合条件的图，以后符合的新图会自动收进来");
    failing = true;
    write("绿");
    await screen.findByText(/读不出预览/);
    await within(dialog).findByText("暂时没有符合条件的图，以后符合的新图会自动收进来");
    expect(screen.getAllByText(/读不出预览/)).toHaveLength(1);
    expect(confirm.disabled).toBe(false);
  });

  it("这个位置里没有标签时不列，仍能写条件", async () => {
    smartApp();
    render(<App />);
    const dialog = await newInPeople();
    dialogParts(dialog).write("手");
    await within(dialog).findByText("当前符合 2 张");
    expect(dialog.querySelectorAll(".smart-folder-cards img")).toHaveLength(2);
  });

  it("智能文件夹右键：“新建智能文件夹…”在最前面，建成它的下级", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.contextMenu(await smartRow("横图"));
    const items = await screen.findAllByRole("menuitem");
    expect(items[0]!.textContent).toBe("新建智能文件夹…");
    fireEvent.click(items[0]!);
    const { place, write, confirm } = dialogParts(await newDialog());
    await waitFor(() => expect(place.textContent).toBe("横图"));
    write("手");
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

  it("图库菜单：放在图库顶层；能改放到别的文件夹或智能文件夹，预览仍查整个图库", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(screen.getAllByRole("button", { name: "甲库 的操作" })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建智能文件夹…" }));
    const dialog = await newDialog();
    const { place, write, confirm } = dialogParts(dialog);
    await waitFor(() => expect(place.textContent).toBe("甲库"));
    expect(await pickerNames(place)).toEqual(["甲库", "人物", "发型", "参考", "发型", "横图", "竖版", "坏引用"]);
    write("手");
    await within(dialog).findByText("当前符合 2 张");
    expect(previewQuery(fake).scope).toEqual(wholeLibrary);
    await pickOption(place, "竖版");
    await within(dialog).findByText("当前符合 2 张");
    expect(previewQuery(fake).scope).toEqual(wholeLibrary);
    await pickOption(place, "人物");
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(fake.calls("create_smart_folder")[0]?.args.edit).toMatchObject({
        scope: { kind: "library" },
        parent: null,
        containingFolderId: "P",
      }),
    );
  });
});

describe("名称", () => {
  const pair = { exact: false, conditions: ["红发", "侧脸"].flatMap((text) => textQuery(text).conditions) };

  it("新条件解析前旧名称只作展示，按钮和回车都等到当前名称才提交", async () => {
    const fake = smartApp();
    render(<App />);
    const { name, write, confirm } = dialogParts(await newInPeople());
    write("红发");
    await waitFor(() => expect(name.value).toBe("红发"));
    const pending = deferred<ReturnType<typeof resolved>>();
    fake.on("workspace_resolve", () => pending.promise);
    write("侧脸");
    expect(name.value).toBe("红发");
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    fireEvent.keyDown(name, { key: "Enter" });
    expect(fake.calls("create_smart_folder")).toEqual([]);
    pending.resolve(resolved(pair));
    await waitFor(() => expect(name.value).toBe("红发 侧脸"));
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(fake.calls("create_smart_folder")[0]?.args.edit).toMatchObject({ name: "红发 侧脸", query: pair }),
    );
  });

  it("解析失败不能沿用旧名称，手写名仍能提交，输入法选字不提交", async () => {
    const fake = smartApp();
    render(<App />);
    const dialog = await newInPeople();
    const { name, write, confirm } = dialogParts(dialog);
    write("红发");
    await waitFor(() => expect(name.value).toBe("红发"));
    fake.on("workspace_resolve", () => Promise.reject({ code: "message", message: "条件读不到" }));
    write("侧脸");
    await within(dialog).findByText(/条件读不到/);
    expect(confirm.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "主角 头像" } });
    expect(confirm.disabled).toBe(false);
    fireEvent.keyDown(name, { key: "Enter", isComposing: true });
    expect(fake.calls("create_smart_folder")).toEqual([]);
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() =>
      expect(fake.calls("create_smart_folder")[0]?.args.edit).toMatchObject({ name: "主角 头像", query: pair }),
    );
  });

  it("较早的解析晚回不会覆盖手写名", async () => {
    const fake = smartApp();
    render(<App />);
    const { name, write, confirm } = dialogParts(await newInPeople());
    const old = deferred<ReturnType<typeof resolved>>();
    fake.on("workspace_resolve", () => old.promise);
    write("红发");
    await waitFor(() => expect(fake.calls("workspace_resolve").at(-1)?.args.input).toEqual(textQuery("红发")));
    fireEvent.change(name, { target: { value: "主角" } });
    fake.on("workspace_resolve", () => resolved(pair));
    write("侧脸");
    await act(async () => old.resolve(resolved(textQuery("红发"))));
    expect(name.value).toBe("主角");
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(fake.calls("create_smart_folder")[0]?.args.edit).toMatchObject({ name: "主角", query: pair }),
    );
  });

  it("没写过时跟着条件变；写过就不动，清空后又跟着条件", async () => {
    smartApp({ commonTags: [commonTag("红发", 3)] });
    render(<App />);
    const dialog = await newInPeople();
    fireEvent.click(await within(dialog).findByRole("button", { name: "红发 3 张" }));
    const { name, write } = dialogParts(dialog);
    await waitFor(() => expect(name.value).toBe("红发"));
    write("侧脸");
    await waitFor(() => expect(name.value).toBe("红发 侧脸"));
    fireEvent.change(name, { target: { value: "主角" } });
    write("夜景");
    await waitFor(() => expect(dialogParts(dialog).chips()).toHaveLength(3));
    expect(name.value).toBe("主角");
    fireEvent.change(name, { target: { value: " " } });
    fireEvent.blur(name);
    await waitFor(() => expect(name.value).toBe("红发 侧脸 夜景"));
  });

  it("只有排除时写不成名称，用“新的智能文件夹”", async () => {
    smartApp();
    render(<App />);
    const dialog = await newInPeople();
    const { name, write } = dialogParts(dialog);
    write("草稿");
    fireEvent.click(await within(dialog).findByRole("button", { name: "排除这个条件" }));
    await waitFor(() => expect(name.value).toBe("新的智能文件夹"));
  });

  it("在名称里按回车就新建；输入法选字的回车不算", async () => {
    const fake = smartApp();
    render(<App />);
    const { name, write, confirm } = dialogParts(await newInPeople());
    write("手");
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.change(name, { target: { value: "手部" } });
    fireEvent.keyDown(name, { key: "Enter", isComposing: true });
    expect(fake.calls("create_smart_folder")).toEqual([]);
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    expect(fake.calls("create_smart_folder")[0]!.args.edit).toMatchObject({ name: "手部" });
  });
});

describe("新建", () => {
  it("建在选的位置，打开它，焦点落在侧栏的新行上", async () => {
    const fake = smartApp();
    render(<App />);
    const { write, confirm } = dialogParts(await newInPeople());
    write("手");
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fake.setFolders([...smartFolders, smartFolder("SF9", "手", null, 0, textQuery("手"), "P")]);
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    expect(fake.calls("create_smart_folder")[0]!.args).toEqual({
      libraryId: "L1",
      edit: { scope: { kind: "library" }, name: "手", parent: null, containingFolderId: "P", query: textQuery("手") },
    });
    await waitFor(() => expect(wallQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF9" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const made = await smartRow("手");
    await waitFor(() => expect(document.activeElement).toBe(made));
    expect(made.getAttribute("aria-current")).toBe("page");
    expect(made.dataset.quietFocus).toBe("");
  });

  it("现在一张也没有：指出去掉哪个条件就有图，照样能新建", async () => {
    // 条件里有“夜景”就没有图。
    const fake = smartApp({
      matches: ({ conditions }) => (JSON.stringify(conditions).includes("夜景") ? 0 : 1),
    });
    render(<App />);
    const dialog = await newInPeople();
    const { write, confirm, chips: dialogChips } = dialogParts(dialog);
    write("红发");
    write("夜景");
    await within(dialog).findByText("暂时没有符合条件的图，以后符合的新图会自动收进来");
    const without = await within(dialog).findByRole("button", { name: "去掉“夜景”，有 1 张" });
    expect(within(dialog).queryByRole("button", { name: /去掉“红发”/ })).toBeNull();
    expect(confirm.disabled).toBe(false);
    fireEvent.click(without);
    await within(dialog).findByText("当前符合 1 张");
    expect(dialogChips()).toEqual(["“红发”"]);
    write("夜景");
    await within(dialog).findByText("暂时没有符合条件的图，以后符合的新图会自动收进来");
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
  });

  it("没建成：对话框留着，写明原因，填的都在，能再试", async () => {
    const fake = smartApp();
    fake.on("create_smart_folder", () => Promise.reject({ code: "smartFolderCycle", detail: null }));
    render(<App />);
    const dialog = await newInPeople();
    const { write, confirm, name, chips: dialogChips } = dialogParts(dialog);
    write("手");
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    expect((await within(dialog).findByRole("alert")).textContent).toBe("无法新建：智能文件夹不能移进自己或下级");
    expect(name.value).toBe("手");
    expect(dialogChips()).toEqual(["“手”"]);
    fake.on("create_smart_folder", () => "SF9");
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("侧栏收起了：建好后先打开，新的一行看得见", async () => {
    const fake = smartApp();
    render(<App />);
    const dialog = await newInPeople();
    const { write, confirm } = dialogParts(dialog);
    write("手");
    fireEvent.click(document.querySelector('button[aria-label="收起侧栏"]') as HTMLElement);
    await waitFor(() => expect(document.querySelector('button[aria-label="展开侧栏"]')).toBeTruthy());
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.calls("create_smart_folder")).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('button[aria-label="展开侧栏"]')).toBeNull());
  });

  it("对话框开着时打开安全模式：之前的图立即不见，新的读到以前不露出来", async () => {
    const fake = smartApp();
    fake.on("set_safe_mode", (args) => !!args.on);
    render(<App />);
    const dialog = await newInPeople();
    dialogParts(dialog).write("手");
    await waitFor(() => expect(dialog.querySelectorAll(".smart-folder-cards img")).toHaveLength(2));
    fake.on("workspace_browse", () => new Promise<never>(() => {}));
    fireEvent.keyDown(window, { key: "S", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(dialog.querySelectorAll(".smart-folder-thumb")).toHaveLength(0));
    expect(screen.queryByRole("dialog")).toBe(dialog);
    expect(dialogParts(dialog).conditions).toBeTruthy();
  });

  it("正在自动加标签时写明还有几张，现在的张数可能还会变", async () => {
    const fake = smartApp();
    fake.on("tagging_status", () => ({
      state: "running",
      model: "m",
      device: "cpu",
      gpu: null,
      tagged: 3,
      done: 3,
      remaining: 12,
    }));
    render(<App />);
    const dialog = await newInPeople();
    dialogParts(dialog).write("手");
    await within(dialog).findByText("还有 12 张正在自动加标签");
  });
});

describe("取消", () => {
  it("点“取消”：什么都没写，墙、查找框和侧栏都是原样", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(wallQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" }));
    fireEvent.click(await menuItem(await folderRow("P"), "新建智能文件夹…"));
    const dialog = await newDialog();
    const walls = fake.calls("workspace_browse").length;
    const { write, cancel } = dialogParts(dialog);
    write("手");
    await within(dialog).findByText("当前符合 2 张");
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fake.calls("create_smart_folder")).toEqual([]);
    expect(wallQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" });
    expect(boxConditions(fake)).toEqual([]);
    expect(chips()).toEqual([]);
    expect((await smartRow("横图")).getAttribute("aria-current")).toBe("page");
    // 期间只有对话框自己的预览，墙没有重新查。
    const since = fake.calls("workspace_browse").slice(walls);
    expect(since.every((call) => (call.args.query as { limit: number }).limit === 12)).toBe(true);
    // 再打开是空的，不带上一次填的。
    fireEvent.click(await menuItem(await folderRow("P"), "新建智能文件夹…"));
    expect(dialogParts(await newDialog()).chips()).toEqual([]);
  });

  it("Esc：打了一半的字先清掉，再按一次才关", async () => {
    smartApp();
    render(<App />);
    const dialog = await newInPeople();
    const { conditions } = dialogParts(dialog);
    fireEvent.change(conditions, { target: { value: "手" } });
    fireEvent.keyDown(conditions, { key: "Escape" });
    expect(conditions.value).toBe("");
    expect(screen.queryByRole("dialog")).toBe(dialog);
    fireEvent.keyDown(conditions, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("所选范围里一张也没有", () => {
  const scoped = (scope: unknown) => JSON.stringify(scope) === JSON.stringify(inPeople);

  it("整个图库里有时，给一颗按钮切到整个图库，条件不动", async () => {
    const fake = smartApp({ matches: ({ scope }) => (scoped(scope) ? 0 : 4) });
    render(<App />);
    const dialog = await newInPeople();
    fireEvent.click(await within(dialog).findByRole("radio", { name: "仅「人物」内" }));
    dialogParts(dialog).write("手");
    await within(dialog).findByText("这里暂时没有符合的图");
    fireEvent.click(await within(dialog).findByRole("button", { name: "整个图库有 4 张，切到整个图库" }));
    await waitFor(() => expect(previewQuery(fake).scope).toEqual(wholeLibrary));
    await within(dialog).findByText("当前符合 4 张");
    expect(previewQuery(fake).conditions.conditions).toHaveLength(1);
  });

  it("读不出整个图库的预览时说一次原因，不出切换按钮", async () => {
    smartApp({
      matches: ({ scope }) => {
        if (!scoped(scope)) throw { code: "message", message: "读不出全库" };
        return 0;
      },
    });
    render(<App />);
    const dialog = await newInPeople();
    fireEvent.click(await within(dialog).findByRole("radio", { name: "仅「人物」内" }));
    dialogParts(dialog).write("手");
    await screen.findByText(/读不出全库/);
    expect(within(dialog).queryByRole("button", { name: /切到整个图库/ })).toBeNull();
    expect(screen.getAllByText(/读不出全库/)).toHaveLength(1);
  });
});

describe("存为智能文件夹时挑图库", () => {
  const library = (i: number) => ({ id: `L${i}`, name: i > 6 ? "速写" : `图库 ${i}`, root: `D:/参考/${i}/速写/库` });
  function show(count: number) {
    const libraries = Array.from({ length: count }, (_, i) => library(i));
    fakeBackend.typed({ registered_libraries: () => libraries.map((l) => ({ library: l, unavailable: null })) });
    const saveAs = vi.fn();
    const targets = libraries.map((l) => ({ libraryId: l.id, name: l.name }));
    render(<ResultCountMenu save={{ here: null, targets, saveAs }}>9 张</ResultCountMenu>);
    const trigger = screen.getByRole("button", { name: "存为智能文件夹" });
    trigger.focus();
    fireEvent.click(trigger);
    return { saveAs, trigger };
  }

  it("图库多时关掉菜单，在能查找、能滚的浮层里按 id 选；同名的写出位置，焦点回到张数按钮", async () => {
    const { saveAs, trigger } = show(9);
    const open = async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹…" }));
      const search = await screen.findByRole("combobox", { name: "查找图库" });
      await waitFor(() => expect(document.activeElement).toBe(search));
      return search;
    };
    const search = await open();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(search);
    expect(pickerRows()).toHaveLength(9);
    await waitFor(() => expect(document.querySelectorAll(".k-picker-detail")).toHaveLength(2));
    const [one, other] = [...document.querySelectorAll(".k-picker-detail")].map((detail) => detail.textContent);
    expect(one).not.toBe(other);
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(saveAs).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    await pickValue(await open(), "L8");
    expect(saveAs).toHaveBeenCalledExactlyOnceWith("L8");
  });

  it("图库不多时仍在子菜单里挑", async () => {
    const { saveAs } = show(3);
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "图库 1" }));
    expect(saveAs).toHaveBeenCalledExactlyOnceWith("L1");
  });
});
