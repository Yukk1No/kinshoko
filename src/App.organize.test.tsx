import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import { node } from "./App.folder-directory.fixtures";
import {
  library,
  page,
  clean,
  detail,
  backend,
  sent,
  side,
  selectionPanel,
  selectionBar,
  expandLibrary,
  wallPage,
} from "./App.fixtures";
import type { Args } from "./test/backend";

describe("整理", () => {
  const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;

  it("文件夹名单在查找条件改变后才读到，旧条件树还在时也不能弹出名单", async () => {
    const fake = backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const sidebar = Promise.withResolvers<typeof side>();
    const resolving = Promise.withResolvers<{ conditions: [] }>();
    fake.on("workspace_sidebar", () => sidebar.promise);
    fake.on("workspace_resolve", () => resolving.promise);
    const reads = sent("workspace_sidebar").length;
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "加入文件夹…" }));
    await waitFor(() => expect(sent("workspace_sidebar").length).toBeGreaterThan(reads));
    const input = await screen.findByRole("combobox", { name: "查找参考图" });
    fireEvent.change(input, { target: { value: "某某" } });
    await screen.findAllByRole("option");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent("workspace_resolve").length).toBeGreaterThan(0));
    await act(async () => sidebar.resolve(side));
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(document.querySelector(".selection-folder-picker")).toBeNull();
    await act(async () => resolving.resolve({ conditions: [] }));
    expect(sent("workspace_move_to_folder")).toEqual([]);
  });

  it.each(["右键", "浮条"])("%s移到同名文件夹时提示写明去处，撤销交回原来源和归属", async (entry) => {
    const folders = [
      node("F1", "人物"),
      node("city", "街景", [node("F3", "逆光")]),
      node("woods", "树林", [node("F2", "逆光")]),
    ];
    const fake = backend(library, clean, { workspace_sidebar: { ...side, folders } });
    fake.on("workspace_undo_move_to_folder", null);
    render(<App />);
    await expandLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    await waitFor(() => expect(card("b")).toBeTruthy());
    const ids = entry === "右键" ? ["a"] : ["a", "b"];
    const targets = ids.map((id) => ({ libraryId: "L1", imageId: id, contentId: id }));
    const moves = ids.map((imageId) => ({
      imageId,
      before: [
        { folderId: "F1", addedAt: 123, decided: true },
        { folderId: "F2", addedAt: null, decided: null },
      ],
    }));
    fake.on("workspace_move_to_folder", moves);
    if (entry === "右键") {
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "移到文件夹…" }));
    } else {
      fireEvent.click(card("a"));
      fireEvent.click(card("b"), { ctrlKey: true });
      const put = await screen.findByRole("button", { name: "移到文件夹" });
      await waitFor(() => expect(put).toHaveProperty("disabled", false));
      fireEvent.click(put);
    }
    fireEvent.click(await screen.findByTitle("树林 / 逆光"));
    expect((await screen.findByText(/^已移到「/)).textContent).toBe("已移到「树林 / 逆光」");
    expect(sent("workspace_move_to_folder")).toMatchObject([{ libraryId: "L1", targets, folderId: "F2", from: "F1" }]);
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() =>
      expect(sent("workspace_undo_move_to_folder")).toMatchObject([{ libraryId: "L1", targets, moves }]),
    );
  });

  it("顶层与下层文件夹同名，顶层用图库名标明去处", async () => {
    const folders = [node("F2", "逆光"), node("F1", "街景", [node("F3", "逆光")])];
    backend(library, clean, { workspace_sidebar: { ...side, folders } });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "加入文件夹…" }));
    fireEvent.click(await screen.findByTitle("逆光"));
    expect((await screen.findByText(/^已加入「/)).textContent).toBe("已加入「工作参考 / 逆光」");
    expect(sent("workspace_move_to_folder")).toMatchObject([{ libraryId: "L1", folderId: "F2", from: null }]);
  });

  it("图库与上级文件夹同名，顶层和下层的两笔加入仍能分清", async () => {
    const folders = [node("top", "逆光"), node("parent", library.name, [node("child", "逆光")])];
    backend(library, clean, { workspace_sidebar: { ...side, folders } });
    render(<App />);
    await screen.findAllByRole("img");
    for (const title of ["逆光", "工作参考 / 逆光"]) {
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "加入文件夹…" }));
      fireEvent.click(await screen.findByTitle(title));
    }
    await waitFor(() => expect(screen.getAllByText(/^已加入「/)).toHaveLength(2));
    expect(sent("workspace_move_to_folder")).toMatchObject([
      { libraryId: "L1", folderId: "top" },
      { libraryId: "L1", folderId: "child" },
    ]);
    const titles = screen.getAllByText(/^已加入「/).map((el) => el.textContent);
    expect(titles).toEqual(
      expect.arrayContaining(["已加入「工作参考 / 逆光」", "已加入「工作参考 / 工作参考 / 逆光」"]),
    );
  });

  it.each(["树林", "街景"])("两个同名图库只用可见名称确认目的地，另一库上级为%s", async (parent) => {
    const other = { ...library, id: "L2", root: "SYNTHETIC-B" };
    const current = { ...library, root: "SYNTHETIC-A" };
    backend(current, clean, {
      registered_libraries: () => [current, other].map((library) => ({ library, unavailable: null })),
      workspace_sidebar: ({ libraryId }: Args) => ({
        ...side,
        folders: [node("F1", libraryId === "L1" ? "街景" : parent, [node("F2", "逆光")])],
      }),
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "加入文件夹…" }));
    fireEvent.click(await screen.findByTitle("街景 / 逆光"));
    const title = await screen.findByText(/^已加入「/);
    expect(sent("workspace_move_to_folder")).toMatchObject([{ libraryId: "L1", folderId: "F2" }]);
    expect(title.textContent).toBe("已加入「工作参考 / 街景 / 逆光」");
  });

  it.each([
    ["延迟", "F2", "工作参考 / 发型"],
    ["过期", "F2", "工作参考 / 发型"],
    ["延迟", "literal", "工作参考 / 写生 / 四季"],
    ["延迟", "nested", "工作参考 › 写生 › 四季"],
  ])("目录未到时用已有图库名，不等待读取或另行取数（%s，%s）", async (state, folderId, name) => {
    const other = { ...library, id: "L2", name: "私人收藏", root: "SYNTHETIC-B" };
    const folders = [
      ...side.folders,
      node("literal", "写生 / 四季"),
      node("sketch", "写生", [node("nested", "四季")]),
      node("indoor", "室内", [node("another", "四季")]),
    ];
    const pending = Promise.withResolvers<never>();
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
      workspace_directories: () => (state === "延迟" ? pending.promise : Promise.reject({ code: "cursorExpired" })),
      workspace_sidebar: { ...side, folders },
    });
    render(<App />);
    await screen.findAllByRole("img");
    const reads = sent("workspace_status").length;
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "加入文件夹…" }));
    const list = await screen.findByRole("listbox", { name: "加入文件夹" });
    fireEvent.click(
      within(list)
        .getAllByRole("option")
        .find((el) => el.dataset.value === folderId)!,
    );
    expect((await screen.findByText(/^已加入「/)).textContent).toBe(`已加入「${name}」`);
    expect(sent("workspace_move_to_folder")).toMatchObject([{ libraryId: "L1", folderId }]);
    expect(sent("workspace_status")).toHaveLength(reads);
  });

  it("核对文件夹成员期间改为单选另一张，旧悬浮栏不能再移出或清空选择", async () => {
    const items = [...page.cards, { ...page.cards[0], id: "c" }];
    const fake = backend(library, clean, {
      workspace_browse: () => wallPage({ ...page, total: items.length, cards: items, nextCursor: null }),
    });
    render(<App />);
    await expandLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    await waitFor(() => expect(card("c")).toBeTruthy());
    fireEvent.click(card("a"));
    fireEvent.click(card("b"), { ctrlKey: true });
    const pending = Promise.withResolvers<void>();
    const reading: string[] = [];
    fake.on("image", async ({ imageId }) => {
      const id = String(imageId);
      if (id !== "c") {
        reading.push(id);
        await pending.promise;
      }
      return { ...detail(id, null), folders: [{ id: "F1", name: "人物" }] };
    });
    fireEvent.click(await screen.findByRole("button", { name: "移出此文件夹" }));
    await waitFor(() => expect(new Set(reading)).toEqual(new Set(["a", "b"])));
    fireEvent.click(card("c"));
    await waitFor(() => expect(selectionBar()).toBeNull());
    await act(async () => pending.resolve());
    expect(sent("edit")).toEqual([]);
    expect(card("c").getAttribute("aria-selected")).toBe("true");
  });

  it("侧栏列出全部、文件夹树与回收站及其计数，点文件夹按文件夹浏览", async () => {
    backend(library);
    render(<App />);
    expect(await screen.findByRole("button", { name: "工作参考（2 张）" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "全部图片（2 张）" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "回收站（1 张）" })).toBeTruthy();
    await expandLibrary();
    const nav = await screen.findByRole("navigation", { name: "工作参考的目录" });
    await waitFor(() => expect(nav.textContent).toContain("发型"));
    expect(screen.getByRole("button", { name: "人物（1 张）" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "发型（0 张）" }));
    await waitFor(() =>
      expect(sent("workspace_browse").at(-1)).toMatchObject({
        query: { scope: { scope: { kind: "folderTree", id: "F2" } } },
      }),
    );
    // 从文件夹也直接进入全局回收站。
    fireEvent.click(screen.getByRole("button", { name: "回收站（1 张）" }));
    await waitFor(() =>
      expect(sent("workspace_browse").at(-1)).toMatchObject({
        query: { scope: { kind: "trash" } },
      }),
    );
  });

  it("新建文件夹放在当前打开的文件夹里，双击重命名", async () => {
    backend(library);
    render(<App />);
    await expandLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    fireEvent.click(screen.getByRole("button", { name: "工作参考 的操作" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "新建文件夹" }));
    const input = screen.getByLabelText("新文件夹名称");
    fireEvent.change(input, { target: { value: "姿势" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent("create_folder")).toEqual([{ libraryId: "L1", name: "姿势", parent: "F1" }]));

    fireEvent.doubleClick(screen.getByRole("button", { name: "发型（0 张）" }));
    const rename = screen.getByLabelText("文件夹名称");
    fireEvent.change(rename, { target: { value: "发型与刘海" } });
    fireEvent.keyDown(rename, { key: "Enter" });
    await waitFor(() =>
      expect(sent("rename_folder")).toEqual([{ libraryId: "L1", folderId: "F2", name: "发型与刘海" }]),
    );
  });

  it("取消勾选后按 Delete 只删除仍选中的来源", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(card("a"), { key: " " });
    fireEvent.click(card("b"), { ctrlKey: true });
    fireEvent.click(document.querySelector('[role="checkbox"][data-wall-control="a"]')!);
    expect(card("a").getAttribute("aria-selected")).toBe("false");
    expect(card("b").getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    await waitFor(() => expect(sent("workspace_edit_sources")).toHaveLength(1));
    expect(sent("workspace_edit_sources")[0]).toMatchObject({
      targets: [{ libraryId: "L1", imageId: "b", contentId: "b" }],
      edits: [{ kind: "delete" }],
    });
  });

  it("选中多张图后批量放入文件夹、删除；回收站里只选一张时走右键菜单还原（#180）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(card("a"), { key: " " });
    expect(selectionBar()).toBeNull();
    fireEvent.click(card("b"), { ctrlKey: true });
    expect(within(selectionBar()!).getByText("已选 2 张")).toBeTruthy();

    const put = screen.getByRole("button", { name: "加入文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("option", { name: /发型/ }));
    await waitFor(() =>
      expect(sent("workspace_move_to_folder")).toMatchObject([
        { libraryId: "L1", targets: [{ imageId: "a" }, { imageId: "b" }], folderId: "F2", from: null },
      ]),
    );

    fireEvent.click(screen.getByRole("button", { name: "移到回收站，Del" }));
    await waitFor(() =>
      expect(sent("edit").at(-1)).toEqual({ libraryId: "L1", ids: ["a", "b"], edits: [{ kind: "delete" }] }),
    );
    await waitFor(() => expect(selectionPanel()).toBeNull());
    await waitFor(() => expect(selectionBar()).toBeNull());

    // 只有一个图库也使用全局入口。
    fireEvent.click(screen.getByRole("button", { name: "回收站（1 张）" }));
    await waitFor(() => expect(card("a")).toBeTruthy());
    fireEvent.keyDown(card("a"), { key: " " });
    expect(selectionBar()).toBeNull();
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "恢复" }));
    await waitFor(() =>
      expect(sent("workspace_edit_sources").at(-1)).toMatchObject({
        targets: [{ imageId: "a" }],
        edits: [{ kind: "restore" }],
      }),
    );
  });

  it("图片大小平时就是圆形按钮，悬停长出滑条；多选时右下角那一组让位，取消多选后恢复（#180）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const island = () => screen.getByRole("group", { name: "图片大小" });
    fireEvent.keyDown(card("a"), { key: " " });
    const corner = document.querySelector<HTMLElement>(".k-wall-corner")!;
    expect(corner.hasAttribute("data-collapsed")).toBe(false);
    expect(screen.queryByRole("slider", { name: "图片大小" })).toBeNull();
    fireEvent.mouseEnter(island());
    expect(screen.getByRole("slider", { name: "图片大小" })).toBeTruthy();
    fireEvent.mouseLeave(island());
    fireEvent.click(card("b"), { ctrlKey: true });
    expect(corner.hasAttribute("data-collapsed")).toBe(true);
    expect(screen.queryByRole("slider", { name: "图片大小" })).toBeNull();
    expect(within(island()).getByRole("button", { name: "图片大小" })).toBeTruthy();

    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "取消选择" }));
    await waitFor(() => expect(selectionBar()).toBeNull());
    expect(corner.hasAttribute("data-collapsed")).toBe(false);
  });

  it("多选时打开查看器，悬浮栏隐藏（#180）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(card("a"), { key: " " });
    fireEvent.click(card("b"), { ctrlKey: true });
    expect(selectionBar()).toBeTruthy();
    fireEvent.keyDown(card("b"), { key: "Enter" });
    await screen.findByRole("region", { name: "原图查看器" });
    await waitFor(() => expect(selectionBar()).toBeNull());
  });

  it("两库有同名同编号文件夹时，加入提示和请求都指向选中图片的图库（ADR-0008，#113）", async () => {
    const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(await screen.findByRole("button", { name: "私人收藏（2 张）" }));
    await waitFor(() =>
      expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { libraryId: "L2" } } }),
    );
    await waitFor(() => expect(card("a")).toBeTruthy());
    fireEvent.keyDown(card("a"), { key: " " });
    fireEvent.click(card("b"), { ctrlKey: true });
    expect(within(await waitFor(() => selectionBar()!)).getByText("已选 2 张")).toBeTruthy();

    const put = screen.getByRole("button", { name: "加入文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("option", { name: /发型/ }));
    await waitFor(() =>
      expect(sent("workspace_move_to_folder")).toMatchObject([
        { libraryId: "L2", targets: [{ imageId: "a" }, { imageId: "b" }], folderId: "F2", from: null },
      ]),
    );
    expect((await screen.findByText(/^已加入「/)).textContent).toBe("已加入「私人收藏 / 发型」");
  });

  it("在窗口打开时以外的图库里只选一张，详情面板与窗口打开的图库相同，不走来源整理（#422）", async () => {
    const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(await screen.findByRole("button", { name: "私人收藏（2 张）" }));
    await waitFor(() =>
      expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { libraryId: "L2" } } }),
    );
    await waitFor(() => expect(card("a")).toBeTruthy());
    fireEvent.keyDown(card("a"), { key: " " });

    await waitFor(() => expect(sent("image").at(-1)).toEqual({ libraryId: "L2", imageId: "a" }));
    await waitFor(() => expect(selectionPanel()).toBeTruthy());
  });

  it("回收站里永久删除：先列出受影响的参考组，过期时重新预览后再确认", async () => {
    let previews = 0;
    let stale = true;
    backend(library, clean, {
      preview_permanent_delete: (args: Args) => {
        previews += 1;
        const { ids } = args as { ids: string[] };
        return {
          imageIds: ids,
          groups: previews === 1 ? [] : [{ groupId: "G1", name: "手的参考", imageIds: ids }],
          token: `T${previews}`,
        };
      },
      permanent_delete: () => {
        if (stale) {
          stale = false;
          return Promise.reject({ code: "deletePreviewStale" });
        }
        return null;
      },
    });
    render(<App />);
    await screen.findAllByRole("img");
    // 目录与图片独立载入，先确认该库的目标控件实际就绪。
    // 回收站固定在侧栏底部（#98）。
    const trash = await screen.findByRole("button", { name: "回收站（1 张）" });
    expect(trash).toHaveProperty("disabled", false);
    fireEvent.click(trash);
    await waitFor(() => expect(card("a")).toBeTruthy());
    // 只选一张时没有悬浮栏（#180）：从右键菜单彻底删除。
    fireEvent.keyDown(card("a"), { key: " " });
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));

    // 没有受影响的参考组：直接确认。
    expect(await screen.findByText(/永久删除这 1 张图/)).toBeTruthy();
    expect(screen.queryByLabelText("受影响的参考组")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "永久删除 1 张" }));

    // 预览之后有参考组用上了这张图：被拒绝，重新列出后再确认。
    const list = await screen.findByLabelText("受影响的参考组");
    expect(within(list).getByText("手的参考")).toBeTruthy();
    expect(within(list).getByText("缺 1 张")).toBeTruthy();
    expect(screen.getByText(/刚有变化/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "永久删除 1 张" }));
    await waitFor(() =>
      expect(sent("permanent_delete")).toMatchObject([
        { libraryId: "L1", ids: ["a"], token: "T1" },
        { libraryId: "L1", ids: ["a"], token: "T2" },
      ]),
    );
    await waitFor(() => expect(selectionPanel()).toBeNull());
  });

  it("收起详情面板后，永久删除的确认仍是可见、可操作的提醒对话框", async () => {
    backend(library, clean, {
      preview_permanent_delete: (args: Args) => ({
        imageIds: (args as { ids: string[] }).ids,
        groups: [],
        token: "T1",
      }),
      permanent_delete: null,
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
    await waitFor(() => expect(card("a")).toBeTruthy());
    fireEvent.keyDown(card("a"), { key: " " });
    fireEvent.click(await screen.findByRole("button", { name: "收起详情" }));
    await waitFor(() =>
      expect(screen.getByLabelText("详情", { selector: "aside" }).getAttribute("data-collapsed")).toBe("true"),
    );
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "永久删除" });
    expect(dialog.closest("[inert], [aria-hidden='true']")).toBeNull();
    expect(dialog.closest("aside")).toBeNull();
    expect(within(dialog).getByText(/永久删除这 1 张图/)).toBeTruthy();
    const confirm = within(dialog).getByRole("button", { name: "永久删除 1 张" });
    expect(confirm.className).toContain("k-btn");
    expect(confirm.className).toContain("is-danger");
    fireEvent.click(confirm);
    await waitFor(() => expect(sent("permanent_delete")).toMatchObject([{ libraryId: "L1", ids: ["a"], token: "T1" }]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("只选一张时写备注，并能退回来源的备注", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(card("a"), { key: " " });
    expect(within(await screen.findByRole("list", { name: "所在文件夹" })).getByText("人物")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("备注"), { target: { value: "看左手" } });
    fireEvent.click(screen.getByRole("button", { name: "保存备注" }));
    await waitFor(() =>
      expect(sent("edit").at(-1)).toEqual({
        libraryId: "L1",
        ids: ["a"],
        edits: [{ kind: "setNote", text: "看左手" }],
      }),
    );
    const revert = screen.getByRole("button", { name: "改回来源备注" });
    await waitFor(() => expect((revert as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(revert);
    await waitFor(() =>
      expect(sent("edit").at(-1)).toEqual({ libraryId: "L1", ids: ["a"], edits: [{ kind: "revertNote" }] }),
    );
  });
});

describe("聚合来源操作的工作区通知", () => {
  it("已加载的同一修订通知不会取消正在整理的选择", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-id="a"]')!, { key: " " });
    expect(selectionPanel()).toBeTruthy();
    expect(selectionBar()).toBeNull();
    await act(() => emit("workspace-changed", { revision: "fixture", libraries: [{ library, unavailable: null }] }));
    expect(selectionPanel()).toBeTruthy();
    expect(selectionBar()).toBeNull();
  });

  it("新修订（例如在详情面板改了标签）保留仍然存在的选中图，详情面板保持打开", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-id="a"]')!, { key: " " });
    expect(selectionPanel()).toBeTruthy();
    expect(selectionBar()).toBeNull();
    const browses = sent("workspace_browse").length;
    await act(() =>
      emit("workspace-changed", { revision: "after-tag-edit", libraries: [{ library, unavailable: null }] }),
    );
    // 图片墙按新修订重读之后，选择仍在，详情面板仍打开。
    await waitFor(() => expect(sent("workspace_browse").length).toBeGreaterThan(browses));
    await waitFor(() => expect(document.querySelector('[data-id="a"]')?.getAttribute("aria-selected")).toBe("true"));
    expect(selectionPanel()).toBeTruthy();
    expect(selectionBar()).toBeNull();
    expect(screen.getByLabelText("详情", { selector: "aside" }).getAttribute("data-collapsed")).toBe("false");
  });

  it("新修订里已不存在的选中图（删除或移出当前范围）从选择中去掉", async () => {
    let gone = false;
    backend(library, clean, {
      workspace_browse: () =>
        gone ? wallPage({ ...page, cards: page.cards.filter((c) => c.id !== "a"), total: 1 }) : undefined,
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-id="a"]')!, { key: " " });
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-id="b"]')!, { key: " ", ctrlKey: true });
    expect(screen.getByText("已选 2 张")).toBeTruthy();
    gone = true;
    await act(() =>
      emit("workspace-changed", { revision: "after-delete", libraries: [{ library, unavailable: null }] }),
    );
    await waitFor(() => expect(document.querySelector('[data-id="a"]')).toBeNull());
    await waitFor(() => expect(selectionBar()).toBeNull());
    expect(selectionPanel()).toBeTruthy();
    expect(document.querySelector('[data-id="b"]')?.getAttribute("aria-selected")).toBe("true");
  });

  it("唯一的选中图在新修订里不存在时清空选择，详情面板随之收起", async () => {
    let gone = false;
    backend(library, clean, {
      workspace_browse: () =>
        gone ? wallPage({ ...page, cards: page.cards.filter((c) => c.id !== "a"), total: 1 }) : undefined,
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-id="a"]')!, { key: " " });
    expect(selectionPanel()).toBeTruthy();
    expect(selectionBar()).toBeNull();
    gone = true;
    await act(() =>
      emit("workspace-changed", { revision: "after-delete", libraries: [{ library, unavailable: null }] }),
    );
    await waitFor(() => expect(document.querySelector('[data-id="a"]')).toBeNull());
    await waitFor(() => expect(selectionPanel()).toBeNull());
    expect(selectionBar()).toBeNull();
  });
});
