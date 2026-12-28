// 智能文件夹的手感打磨（Item #176 PR 1/2）：名字框的图标、行上悬停看条件、拖图划过变淡、存好后的焦点不画环。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import {
  boxConditions,
  deferred,
  dialogParts,
  menuItem,
  openL1,
  saveAsDialog,
  smartApp,
  smartFolder,
  smartFolders,
  smartNav,
  smartRow,
  textQuery,
  type,
} from "./App.smart-folders.fixtures";
import { tipText } from "./test/tip";
import { DRAG_IMAGES } from "./wall/Wall";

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

describe("侧栏的名字框", () => {
  it("新建文件夹与改名的名字框也带这一行的图标", async () => {
    smartApp();
    render(<App />);
    await openL1();
    fireEvent.click((await screen.findAllByRole("button", { name: "甲库 的操作" }))[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建文件夹" }));
    const fresh = await screen.findByRole("textbox", { name: "新文件夹名称" });
    expect(fresh.closest(".sidebar-name")?.querySelector(".kubai-icon-folder")).not.toBeNull();
    fireEvent.keyDown(fresh, { key: "Escape" });
    fireEvent.keyDown(await smartRow("横图"), { key: "F2" });
    const rename = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    expect(rename.closest(".sidebar-name")?.querySelector(".kubai-icon-folder-search")).not.toBeNull();
  });
});

describe("侧栏的智能文件夹行", () => {
  it("名字上悬停列出它保存的条件，每个条件一行", async () => {
    smartApp({
      folders: [
        smartFolder("SF1", "横图", null, 0, {
          conditions: [...textQuery("横").conditions, { ...textQuery("草稿").conditions[0]!, negate: true }],
          exact: false,
        }),
      ],
    });
    render(<App />);
    await openL1();
    const name = (await smartRow("横图")).querySelector(".k-name") as HTMLElement;
    await waitFor(async () => expect(await tipText(name)).toBe("“横”不要“草稿”"));
    const lines = [...document.querySelectorAll(".k-tip .smart-folder-query > *")].map((line) => line.textContent);
    expect(lines).toEqual(["“横”", "不要“草稿”"]);
  });

  it("行尾提醒图标的悬停提示照旧只写原因", async () => {
    smartApp();
    render(<App />);
    await openL1();
    const warn = (await smartRow("坏引用")).querySelector(".smart-folder-warn") as HTMLElement;
    expect(await tipText(warn)).toBe("有条件用到的标签或文件夹已不在");
  });

  it("图片拖过时这一行变淡、不高亮，离开或放下后复原", async () => {
    smartApp();
    render(<App />);
    await openL1();
    const images = { types: [DRAG_IMAGES], getData: () => JSON.stringify(["i1"]), dropEffect: "move" };
    const row = await smartRow("横图");
    fireEvent.dragOver(row, { dataTransfer: images });
    expect(images.dropEffect).toBe("none");
    expect(row.hasAttribute("data-refuse")).toBe(true);
    expect(row.hasAttribute("data-drop")).toBe(false);
    fireEvent.dragLeave(row, { dataTransfer: images });
    expect(row.hasAttribute("data-refuse")).toBe(false);
    fireEvent.dragOver(row, { dataTransfer: images });
    fireEvent.drop(row, { dataTransfer: images });
    expect(row.hasAttribute("data-refuse")).toBe(false);
    // 普通文件夹照旧接住。
    const folder = within(await smartNav()).getByRole("button", { name: "人物（1 张）" });
    fireEvent.dragOver(folder, { dataTransfer: images });
    expect(folder.hasAttribute("data-refuse")).toBe(false);
  });

  it("外部文件经过智能文件夹时撤掉虚位和高亮，移回墙面或普通夹立即恢复", async () => {
    smartApp();
    render(<App />);
    await openL1();
    const nav = within(await smartNav());
    const people = nav.getByRole("button", { name: "人物（1 张）" });
    const other = nav.getByRole("button", { name: "参考（1 张）" });
    const smart = await smartRow("横图");
    const name = smart.querySelector(".k-name")!;
    const files = { dataTransfer: { types: ["Files"], dropEffect: "copy" } };
    fireEvent.click(people);
    await waitFor(() => expect(people.getAttribute("aria-current")).toBe("page"));
    fireEvent.dragEnter(window, files);
    expect(people.dataset.drop).toBe("files");
    expect(document.querySelector(".wall-drop")).toBeTruthy();
    fireEvent.dragEnter(name, files);
    expect(smart.dataset.refuse).toBe("");
    expect(document.querySelector(".wall-drop, .k-drop-hint")).toBeNull();
    expect(people.dataset.drop).toBeUndefined();
    fireEvent.dragOver(name, files);
    expect(files.dataTransfer.dropEffect).toBe("none");
    expect(smart.dataset.refuse).toBe("");
    fireEvent.dragOver(window, files);
    expect(smart.dataset.refuse).toBeUndefined();
    expect(people.dataset.drop).toBe("files");
    expect(document.querySelector(".wall-drop")).toBeTruthy();
    fireEvent.dragOver(name, files);
    expect(people.dataset.drop).toBeUndefined();
    fireEvent.dragOver(other, files);
    expect(other.dataset.drop).toBe("files");
    expect(document.querySelector(".wall-drop")?.textContent).toContain("参考");
    fireEvent.dragOver(name, files);
    expect(other.dataset.drop).toBeUndefined();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(smart.dataset.refuse).toBeUndefined();
    expect(document.querySelector(".wall-drop, .k-drop-hint")).toBeNull();
  });

  it("文件从智能文件夹直接进入窗口时也不显示导入提示卡", async () => {
    smartApp();
    render(<App />);
    await openL1();
    const smart = await smartRow("横图");
    const files = { dataTransfer: { types: ["Files"] } };
    fireEvent.dragEnter(smart, files);
    expect(document.querySelector(".k-drop-hint")).toBeNull();
    fireEvent.dragOver(window, files);
    expect(document.querySelector(".k-drop-hint")).toBeTruthy();
    fireEvent.dragEnd(window);
  });

  it("存好后焦点落在新行上但不画焦点环；按键之后照常画", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    const { name, confirm } = dialogParts(await saveAsDialog(fake));
    await waitFor(() => expect(confirm.disabled).toBe(false));
    fake.setFolders([...smartFolders, smartFolder("SF9", "手部", null, 2, textQuery("手"))]);
    fireEvent.change(name, { target: { value: "手部" } });
    fireEvent.keyDown(name, { key: "Enter" });
    const row = await smartRow("手部");
    await waitFor(() => expect(document.activeElement).toBe(row));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF9" }));
    expect(row.hasAttribute("data-quiet-focus")).toBe(true);
    fireEvent.keyDown(row, { key: "Tab" });
    expect(row.hasAttribute("data-quiet-focus")).toBe(false);
  });
});

describe("删除正在看的智能文件夹后撤销", () => {
  async function deleteViewed(fake: ReturnType<typeof smartApp>) {
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" }));
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.contextMenu(await smartRow("横图"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除智能文件夹" }));
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
    );
  }

  it("还停在图库的全部：放回后回到它，查找框里的条件照旧", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await deleteViewed(fake);
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("restore_smart_folder")).toHaveLength(1));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1" }));
    expect(boxConditions(fake)).toHaveLength(1);
  });

  it("删完去了别处再撤销：放回，但不拉回来", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await deleteViewed(fake);
    fireEvent.click(await smartRow("坏引用"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF2" }));
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(fake.calls("restore_smart_folder")).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 50));
    expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF2" });
  });
});

it("删除普通文件夹期间进入其智能后代，退回本库全部后撤销回到该后代", async () => {
  const nested = smartFolder("SF3", "蓝发", null, 0, textQuery("蓝"), "P");
  const fake = smartApp({ folders: [...smartFolders, nested] });
  const late = deferred<void>();
  fake.on("delete_folder", async () => {
    await late.promise;
    return { folders: [], members: [], decisions: [], eagle: [], smartRoots: [["SF3", 0]] };
  });
  render(<App />);
  await openL1();
  const people = within(await smartNav()).getByRole("button", { name: "人物（1 张）" });
  fireEvent.click(await menuItem(people, "删除文件夹"));
  await waitFor(() => expect(fake.calls("delete_folder")).toHaveLength(1));
  fireEvent.click(await smartRow("蓝发"));
  const target = { kind: "smartFolder", libraryId: "L1", id: "SF3" };
  await waitFor(() => expect(lastQuery(fake).scope).toEqual(target));
  late.resolve();
  await waitFor(() =>
    expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() => expect(lastQuery(fake).scope).toEqual(target));
});
