// 智能文件夹的手感打磨（Item #176 PR 1/2）：名字框的焦点与图标、行上悬停看条件、拖图划过变淡、存好后的焦点不画环。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import {
  boxConditions,
  openL1,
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

/** 查找框里打一个词，点张数，点菜单里的“存为智能文件夹”。 */
async function chooseSaveAs(fake: ReturnType<typeof smartApp>) {
  await type("手");
  await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
  fireEvent.click(await screen.findByRole("button", { name: "存为智能文件夹" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
}

describe("存为智能文件夹的名字框", () => {
  it("点完菜单项名字框马上拿到焦点，菜单收起也不抢走：手快打的第一个字进名字框，不进查找框", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await chooseSaveAs(fake);
    // 不等菜单收起：画师点完就打字。
    const typing = document.activeElement as HTMLElement;
    expect(typing.getAttribute("aria-label")).toBe("智能文件夹名称");
    fireEvent.change(typing, { target: { value: "侧脸" } });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    expect(document.activeElement).toBe(typing);
    fireEvent.keyDown(typing, { key: "Enter" });
    await waitFor(() => expect(fake.calls("create_smart_folder").at(-1)?.args).toMatchObject({ name: "侧脸" }));
    expect((screen.getByRole("combobox", { name: "查找参考图" }) as HTMLInputElement).value).toBe("");
  });

  it("从图库列表里挑：名字框拿到焦点，菜单收起后也不交回张数", async () => {
    const fake = smartApp();
    render(<App />);
    await screen.findAllByRole("button", { name: "甲库（2 张）" });
    await type("手");
    await waitFor(() => expect(boxConditions(fake)).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "存为智能文件夹" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "存为智能文件夹" }));
    fireEvent.click((await screen.findAllByRole("menuitem", { name: "甲库" }))[1] as HTMLElement);
    const typing = await waitFor(() => {
      expect(document.activeElement?.getAttribute("aria-label")).toBe("智能文件夹名称");
      return document.activeElement as HTMLElement;
    });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    expect(document.activeElement).toBe(typing);
  });

  it("名字框左边留着智能文件夹的图标，和一行同一种排法", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await chooseSaveAs(fake);
    const field = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    const row = field.closest(".sidebar-name") as HTMLElement;
    expect(row.querySelector(".k-row-icon .kubai-icon-folder-search")).not.toBeNull();
  });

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

  it("存好后焦点落在新行上但不画焦点环；按键之后照常画", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    await chooseSaveAs(fake);
    const field = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    fake.setFolders([...smartFolders, smartFolder("SF9", "手部", null, 2, textQuery("手"))]);
    fireEvent.change(field, { target: { value: "手部" } });
    fireEvent.keyDown(field, { key: "Enter" });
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
