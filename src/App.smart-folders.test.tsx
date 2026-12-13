// 侧栏的智能文件夹（#1191、#1184）：和文件夹同一棵树、选中进墙、改名、挪动、删除加撤销、拖放规则、提醒标记、新建入口。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { lastQuery } from "./App.folder-directory.fixtures";
import {
  boxConditions,
  chips,
  counts,
  deferred,
  menuItem,
  openL1,
  smartApp,
  smartNav,
  smartFolder,
  smartFolders,
  smartRow,
  textQuery,
} from "./App.smart-folders.fixtures";
import type { SmartFolderCount } from "./bindings/SmartFolderCount";
import { DRAG_IMAGES } from "./wall/Wall";

vi.mock("./state/smartFolders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./state/smartFolders")>()),
  SMART_FOLDERS_VISIBLE: true,
}));

/** 放在普通文件夹“人物”（P）里的智能文件夹。 */
const inPeople = smartFolder("SF3", "蓝发", null, 0, textQuery("蓝"), "P");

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

describe("侧栏的智能文件夹", () => {
  it("和文件夹同在一棵树里：每一层普通文件夹在前、智能文件夹在后，下级缩进，张数算好再填", async () => {
    const late = deferred<SmartFolderCount[]>();
    const fake = smartApp({ folders: [...smartFolders, inPeople], countsReply: () => late.promise });
    render(<App />);
    await openL1();
    const nav = await smartNav();
    await smartRow("蓝发");
    // 托盘里只有一个目录导航，智能文件夹不另成一组。
    const tray = nav.closest(".lib-fold") as HTMLElement;
    expect(tray.querySelectorAll("nav.sidebar")).toHaveLength(1);
    const order = [...nav.querySelectorAll<HTMLButtonElement>("button[data-folder-id]")].map((b) => [
      b.dataset.folderId,
      b.dataset.depth,
      b.dataset.smart === undefined ? "" : "smart",
    ]);
    expect(order).toEqual([
      ["P", "0", ""],
      ["PH", "1", ""],
      ["SF3", "1", "smart"],
      ["R", "0", ""],
      ["RH", "1", ""],
      ["SF1", "0", "smart"],
      ["SF1a", "1", "smart"],
      ["SF2", "0", "smart"],
    ]);
    expect((await smartRow("蓝发")).dataset.parentFolder).toBe("P");
    // 张数没到时空着。
    expect((await smartRow("横图")).querySelector(".sidebar-count")?.textContent).toBe("");
    await act(async () => late.resolve(counts));
    await screen.findByRole("button", { name: "横图（3 张）" });
    expect(fake.calls("smart_folder_counts").at(-1)?.args).toEqual({ libraryId: "L1", safeMode: false });
  });

  it("点一行进墙：浏览这个智能文件夹，查找框空着", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("竖版"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF1a" }));
    expect(boxConditions(fake)).toEqual([]);
    expect(chips()).toEqual([]);
    expect((await smartRow("竖版")).getAttribute("aria-current")).toBe("page");
  });

  it("没有图符合条件：图片墙说没有符合条件的参考图，不给导入入口", async () => {
    smartApp({ cards: [] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("竖版"));
    expect(await screen.findByText("没有符合条件的参考图。")).toBeTruthy();
    expect(screen.queryByText("图库里还没有参考图。")).toBeNull();
    expect(screen.queryByRole("button", { name: "导入图片" })).toBeNull();
    expect(screen.queryByRole("button", { name: "清除条件" })).toBeNull();
  });

  it("图片拖过智能文件夹不高亮、放不进；文件夹照旧能放", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    const images = { types: [DRAG_IMAGES], getData: () => JSON.stringify(["i1"]), dropEffect: "move" };
    const over = (target: HTMLElement) => fireEvent.dragOver(target, { dataTransfer: images });
    const smart = await smartRow("横图");
    // fireEvent 返回 false 表示落点接住了（调了 preventDefault）。
    expect(over(smart)).toBe(true);
    expect(images.dropEffect).toBe("none");
    expect(smart.hasAttribute("data-drop")).toBe(false);
    fireEvent.drop(smart, { dataTransfer: images });
    const folders = await smartNav();
    expect(over(within(folders).getByRole("button", { name: "人物（1 张）" }))).toBe(false);
    expect(fake.calls("edit")).toEqual([]);
  });

  it("F2 改名，改完重读这个图库的智能文件夹", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.keyDown(await smartRow("横图"), { key: "F2" });
    const field = await screen.findByRole("textbox", { name: "智能文件夹名称" });
    fireEvent.change(field, { target: { value: "宽幅" } });
    const reads = fake.calls("smart_folders").length;
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(fake.calls("rename_smart_folder").at(-1)?.args).toEqual({
        libraryId: "L1",
        folderId: "SF1",
        name: "宽幅",
      }),
    );
    await waitFor(() => expect(fake.calls("smart_folders").length).toBeGreaterThan(reads));
  });

  it("删除不先确认：正在看的没了回到图库的全部，轻提示里能撤销", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" }));
    fireEvent.click(await menuItem(await smartRow("横图"), "删除智能文件夹"));
    await waitFor(() =>
      expect(fake.calls("delete_smart_folder").at(-1)?.args).toEqual({ libraryId: "L1", folderId: "SF1" }),
    );
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() =>
      expect(fake.calls("restore_smart_folder").at(-1)?.args).toEqual({
        libraryId: "L1",
        deleted: { libraryId: "L1", id: "SF1", deletedAt: 7 },
      }),
    );
  });

  it("删除途中点了别的：删完不拉回图库的全部", async () => {
    const fake = smartApp();
    const slow = deferred<{ libraryId: string; id: string; deletedAt: number }>();
    fake.on("delete_smart_folder", () => slow.promise);
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("横图"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" }));
    fireEvent.click(await menuItem(await smartRow("横图"), "删除智能文件夹"));
    fireEvent.click(await smartRow("坏引用"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF2" }));
    await act(async () => slow.resolve({ libraryId: "L1", id: "SF1", deletedAt: 7 }));
    await screen.findByRole("button", { name: "撤销" });
    expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L1", id: "SF2" });
  });

  it("移到顶层与 Alt + 方向键照文件夹挪", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await menuItem(await smartRow("竖版"), "移到顶层"));
    await waitFor(() =>
      expect(fake.calls("move_smart_folder").at(-1)?.args).toEqual({
        libraryId: "L1",
        folderId: "SF1a",
        parent: null,
        containingFolderId: null,
        position: 2 ** 31,
      }),
    );
    // 顶层第一个不能再移到顶层。
    expect((await menuItem(await smartRow("横图"), "移到顶层")).getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.keyDown(await smartRow("坏引用"), { key: "ArrowUp", altKey: true });
    await waitFor(() =>
      expect(fake.calls("move_smart_folder").at(-1)?.args).toMatchObject({
        folderId: "SF2",
        parent: null,
        position: 0,
      }),
    );
    // Alt + → 放进上面那一个的最后。
    fireEvent.keyDown(await smartRow("坏引用"), { key: "ArrowRight", altKey: true });
    await waitFor(() =>
      expect(fake.calls("move_smart_folder").at(-1)?.args).toMatchObject({
        folderId: "SF2",
        parent: "SF1",
        containingFolderId: null,
      }),
    );
  });

  it("智能文件夹能放进上面的普通文件夹，也能从文件夹里移到顶层", async () => {
    const fake = smartApp({ folders: [...smartFolders, inPeople] });
    render(<App />);
    await openL1();
    // 顶层第一个智能文件夹上面是普通文件夹“参考”：Alt + → 放进它。
    fireEvent.keyDown(await smartRow("横图"), { key: "ArrowRight", altKey: true });
    await waitFor(() =>
      expect(fake.calls("move_smart_folder").at(-1)?.args).toEqual({
        libraryId: "L1",
        folderId: "SF1",
        parent: null,
        containingFolderId: "R",
        position: 2 ** 31,
      }),
    );
    // Alt + ← 从“人物”里出来，排在顶层智能文件夹的最前面。
    fireEvent.keyDown(await smartRow("蓝发"), { key: "ArrowLeft", altKey: true });
    await waitFor(() =>
      expect(fake.calls("move_smart_folder").at(-1)?.args).toMatchObject({
        folderId: "SF3",
        parent: null,
        containingFolderId: null,
        position: 0,
      }),
    );
    fireEvent.click(await menuItem(await smartRow("蓝发"), "移到顶层"));
    await waitFor(() => expect(fake.calls("move_smart_folder")).toHaveLength(3));
  });

  it("普通文件夹用 Alt + → 只进普通文件夹，不进智能文件夹", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    const folders = await smartNav();
    fireEvent.keyDown(within(folders).getByRole("button", { name: "参考（1 张）" }), {
      key: "ArrowRight",
      altKey: true,
    });
    await waitFor(() => expect(fake.calls("move_folder").at(-1)?.args).toMatchObject({ folderId: "R", parent: "P" }));
    expect(fake.calls("move_smart_folder")).toEqual([]);
  });

  it("删掉装着智能文件夹的文件夹：正在看的智能文件夹没了，回到图库的全部", async () => {
    const fake = smartApp({ folders: [...smartFolders, inPeople] });
    render(<App />);
    await openL1();
    fireEvent.click(await smartRow("蓝发"));
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF3" }));
    const reads = fake.calls("smart_folders").length;
    const people = within(await smartNav()).getByRole("button", { name: "人物（1 张）" });
    fireEvent.click(await menuItem(people, "删除文件夹"));
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
    );
    await waitFor(() => expect(fake.calls("smart_folders").length).toBeGreaterThan(reads));
  });

  it("条件里有已删除的标签：行尾一个提醒图标，读屏念出原因", async () => {
    smartApp();
    render(<App />);
    await openL1();
    const broken = await smartRow("坏引用");
    expect(broken.querySelector(".smart-folder-warn")).toBeTruthy();
    expect(broken.getAttribute("aria-description")).toBe("有条件用到的标签或文件夹已不在");
    expect((await smartRow("横图")).querySelector(".smart-folder-warn")).toBeNull();
  });

  it("图库菜单的“新建智能文件夹”进入这个图库，把光标放进查找框", async () => {
    const fake = smartApp();
    render(<App />);
    await screen.findAllByRole("button", { name: "甲库（2 张）" });
    const more = screen.getAllByRole("button", { name: "甲库 的操作" })[1] as HTMLElement;
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建智能文件夹" }));
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L2", scope: { kind: "all" } }),
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "查找参考图" })));
    expect(fake.calls("create_smart_folder")).toEqual([]);
  });

  it("在这个图库的未归类里点“新建智能文件夹”：先进图库的全部（未归类不能存）", async () => {
    const fake = smartApp();
    render(<App />);
    await openL1();
    fireEvent.click(await screen.findByRole("button", { name: "未归类（0 张）" }));
    await waitFor(() =>
      expect(lastQuery(fake).scope).toMatchObject({ libraryId: "L1", scope: { kind: "unassigned" } }),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "甲库 的操作" })[0] as HTMLElement);
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建智能文件夹" }));
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
    );
  });
});
