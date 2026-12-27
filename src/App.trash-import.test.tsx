import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import { backend, clean, confirmImport, importAction, library, push, sent } from "./App.fixtures";
import type { ImportReport } from "./bindings/ImportReport";
import { dropFiles } from "./test/fileDrop";
import { pickOption } from "./test/picker";

/** 回收站里不能发起新的导入，接着之前导入的操作照常（ADR-0016）。 */
describe("回收站范围下的导入", () => {
  const paths = ["D:\\参考\\a.png"];
  const tick = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const menuItem = (name: RegExp) => screen.getByRole("menuitem", { name });
  const disabled = (item: HTMLElement) =>
    item.hasAttribute("data-disabled") || item.getAttribute("aria-disabled") === "true";

  async function openWorkspace(override?: Parameters<typeof backend>[2]) {
    backend(library, clean, override);
    render(<App />);
    await screen.findAllByRole("img");
    // 拖放监听异步注册：等它就绪。
    await tick();
  }

  async function inTrash(override?: Parameters<typeof backend>[2]) {
    await openWorkspace(override);
    await enterTrash();
  }

  async function enterTrash() {
    fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
    await waitFor(() => expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { kind: "trash" } } }));
    await tick();
  }

  it("导入按钮的图片、文件夹、Eagle 和图库文件都禁用", async () => {
    await inTrash();
    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    for (const name of [/^图片/, /^文件夹/, /从 Eagle 导入/, /^图库文件/])
      expect(disabled(await screen.findByRole("menuitem", { name }))).toBe(true);
  });

  it("离开回收站后导入按钮恢复", async () => {
    await inTrash();
    fireEvent.click(screen.getByRole("button", { name: "全部图片（2 张）" }));
    await waitFor(() => expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { kind: "all" } } }));
    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    expect(disabled(await screen.findByRole("menuitem", { name: /^图片/ }))).toBe(false);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: /^图片/ }), { key: "Escape" });
    fireEvent.dragEnter(window, { dataTransfer: { types: ["Files"] } });
    expect(await screen.findByRole("img", { name: /松开即可导入到/ })).toBeTruthy();
    expect(document.querySelector(".k-drop-hint")!.textContent).toBe(library.name);
  });

  it("离开回收站后 Ctrl V 恢复", async () => {
    await inTrash({
      stage_clipboard_import: () => {
        throw "剪贴板里没有图片";
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "全部图片（2 张）" }));
    await waitFor(() => expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { kind: "all" } } }));
    fireEvent.keyDown(document, { key: "v", ctrlKey: true });
    await waitFor(() => expect(sent("stage_clipboard_import")).toHaveLength(1));
  });

  it("图片墙右键菜单的导入项和从剪贴板导入都禁用", async () => {
    await inTrash();
    fireEvent.contextMenu(document.querySelector<HTMLElement>(".wall")!);
    expect(disabled(await screen.findByRole("menuitem", { name: /^导入/ }))).toBe(true);
    expect(disabled(menuItem(/从剪贴板导入/))).toBe(true);
  });

  it("Ctrl O 和 Ctrl V 没有反应", async () => {
    await inTrash();
    fireEvent.keyDown(document, { key: "o", ctrlKey: true });
    fireEvent.keyDown(document, { key: "v", ctrlKey: true });
    await tick();
    expect(sent("pick_files")).toEqual([]);
    expect(sent("stage_clipboard_import")).toEqual([]);
    expect(screen.queryByRole("dialog", { name: "导入图片" })).toBeNull();
  });

  it("Ctrl V 暂存图片时进入回收站，迟到的图片不预检也不打开导入计划", async () => {
    const staged = Promise.withResolvers<string>();
    await openWorkspace({ stage_clipboard_import: () => staged.promise });
    fireEvent.keyDown(document, { key: "v", ctrlKey: true });
    await waitFor(() => expect(sent("stage_clipboard_import")).toHaveLength(1));
    await enterTrash();

    await act(async () => staged.resolve("D:\\参考\\剪贴板.png"));
    expect.soft(sent("import_backups")).toEqual([]);
    expect.soft(sent("import_contains_eagle")).toEqual([]);
    expect(screen.queryByRole("dialog", { name: "导入图片" })).toBeNull();
    expect(sent("start_import")).toEqual([]);
  });

  it.each([
    { item: /^图片/, command: "pick_files", result: paths },
    { item: /^文件夹/, command: "pick_folder", result: "D:\\参考" },
    { item: /^图库文件/, command: "pick_share_package_path", result: "D:\\参考.ksk" },
    { item: /从 Eagle 导入/, command: "discover_eagle_libraries", result: [] },
  ])("$command 返回前进入回收站，不再检查路径或打开对话框", async ({ item, command, result }) => {
    const picked = Promise.withResolvers<typeof result>();
    await openWorkspace({ [command]: () => picked.promise });
    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    await waitFor(() => expect(sent(command)).toHaveLength(1));
    await enterTrash();

    await act(async () => picked.resolve(result));
    expect(sent("import_backups")).toEqual([]);
    expect(sent("open_package")).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent("start_import")).toEqual([]);
  });

  it("拖入的图片还在预检时进入回收站，不再打开计划，离开后可以重新导入", async () => {
    const inspected = Promise.withResolvers<boolean>();
    await openWorkspace({ import_contains_eagle: () => inspected.promise });
    await dropFiles()(paths);
    await waitFor(() => expect(sent("import_contains_eagle")).toHaveLength(1));
    await enterTrash();

    await act(async () => inspected.resolve(false));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent("start_import")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "全部图片（2 张）" }));
    await waitFor(() => expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { kind: "all" } } }));
    await dropFiles()(paths);
    await confirmImport();
    await waitFor(() => expect(sent("start_import")).toMatchObject([{ source: { paths } }]));
  });

  it("回收站内松手后切回图片页，不接收那一批路径", async () => {
    await inTrash();
    const reply = dropFiles();
    fireEvent.click(screen.getByRole("button", { name: "全部图片（2 张）" }));
    await waitFor(() => expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { kind: "all" } } }));
    await reply(paths);
    expect(sent("import_backups")).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("拖入的图库文件还在读取时进入回收站，不打开确认也不继续读下一份", async () => {
    const files = ["D:\\参考.ksk", "D:\\素材.ksk"];
    const opened = Promise.withResolvers<{ kind: "library"; path: string }>();
    await openWorkspace({ import_backups: files, open_package: () => opened.promise });
    await dropFiles()(files);
    await waitFor(() => expect(sent("open_package")).toHaveLength(1));
    await enterTrash();

    await act(async () => opened.resolve({ kind: "library", path: files[0] }));
    expect(sent("open_package")).toEqual([{ path: files[0] }]);
    expect(sent("inspect_share_package")).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("选图片返回时已有拖入计划，保留拖入的图片和手选的保存目标", async () => {
    const picked = Promise.withResolvers<string[]>();
    await openWorkspace({ pick_files: () => picked.promise, remember_import_destination: null });
    fireEvent.click(importAction("导入文件…"));
    await waitFor(() => expect(sent("pick_files")).toHaveLength(1));
    await dropFiles()(paths);
    const dialog = await screen.findByRole("dialog", { name: "导入图片" });
    await pickOption(within(dialog).getByRole("combobox", { name: "文件夹" }), "人物");

    await act(async () => picked.resolve(["D:\\迟到.png"]));
    expect(sent("import_backups")).toEqual([{ source: { paths } }]);
    await confirmImport();
    const destination = { libraryId: "L1", folderId: "F1" };
    await waitFor(() => expect(sent("start_import")).toMatchObject([{ source: { paths }, destination }]));
    await waitFor(() => expect(sent("remember_import_destination")).toEqual([{ destination }]));
  });

  it("预检期间收到已有任务的进度，停止新导入并保留原任务", async () => {
    const backups = Promise.withResolvers<string[]>();
    await openWorkspace({ import_backups: () => backups.promise, pick_folder: "D:\\参考" });
    fireEvent.click(importAction("导入文件夹…"));
    await waitFor(() => expect(sent("import_backups")).toHaveLength(1));
    await push({ kind: "taskProgress", libraryId: "L1", taskId: "T1", progress: { done: 1, total: 3 } });
    await act(async () => backups.resolve([]));

    expect(sent("import_contains_eagle")).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByRole("progressbar", { name: "导入进度" })).toHaveProperty("value", 1);
    expect(sent("cancel_import")).toEqual([]);
  });

  it("进入回收站后，未返回的拖入预检不吞掉中断任务的重新导入", async () => {
    const pending = Promise.withResolvers<string[]>();
    const interrupted = ["D:\\参考\\中断.png"];
    let calls = 0;
    await openWorkspace({
      recovery: { ...clean, interrupted },
      import_backups: () => (++calls === 1 ? pending.promise : []),
    });
    await dropFiles()(paths);
    await waitFor(() => expect(sent("import_backups")).toHaveLength(1));
    await enterTrash();

    fireEvent.click(await screen.findByRole("button", { name: "重新导入" }));
    await screen.findByRole("dialog", { name: "导入图片" });
    await act(async () => pending.resolve([]));
    await confirmImport();
    await waitFor(() => expect(sent("start_import")).toMatchObject([{ source: { paths: interrupted } }]));
  });

  it("拖入时不显示松开即可导入；松开后不导入，只发一条不是错误的通知", async () => {
    await inTrash();
    fireEvent.dragEnter(window, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByRole("img", { name: /松开即可导入/ })).toBeNull();

    await dropFiles()(paths);

    const notice = await screen.findByText("回收站内无法导入");
    expect(notice.getAttribute("data-type")).not.toBe("error");
    expect(screen.queryByRole("alert")).toBeNull();
    await tick();
    expect(sent("import_contains_eagle")).toEqual([]);
    expect(sent("start_import")).toEqual([]);
    expect(screen.queryByRole("dialog", { name: "导入图片" })).toBeNull();
  });

  it.each(["任务快照", "结束事件"])("回收站内从%s的结果卡重试，沿用原目标或预填未归类", async (via) => {
    const report: ImportReport = {
      cancelled: false,
      fromEagle: false,
      sealedDuplicates: false,
      privateSummary: false,
      trashDuplicates: false,
      eagleMissing: 0,
      eagleRelocations: [],
      items: [
        { path: "D:\\参考\\成功.png", outcome: { kind: "imported", imageId: "a" } },
        { path: "D:\\参考\\坏.png", outcome: { kind: "readFailed", reason: { code: "system", detail: "被占用" } } },
      ],
    };
    const destination = { libraryId: "L1", folderId: via === "任务快照" ? "F1" : null };
    const task = {
      taskId: "T0",
      destination,
      libraryName: library.name,
      folderName: "人物",
      progress: { done: 2, total: 2 },
      finishing: false,
      warnings: [],
      report,
    };
    await inTrash({ import_tasks: via === "任务快照" ? [task] : [] });
    if (via === "结束事件") await push({ kind: "taskFinished", libraryId: "L1", taskId: "T0", report });

    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /导入任务/ }));
    const card = await screen.findByRole("region", { name: "导入结果" });
    fireEvent.click(within(card).getByRole("button", { name: "重试失败的 1 项" }));

    await confirmImport();
    const source = { paths: ["D:\\参考\\坏.png"] };
    await waitFor(() => expect(sent("start_import")).toMatchObject([{ source, destination }]));
    expect(sent("remember_import_destination")).toEqual([]);
  });
});
