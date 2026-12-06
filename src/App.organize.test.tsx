import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import {
  library,
  page,
  clean,
  detail,
  backend,
  sent,
  selectionPanel,
  selectionBar,
  expandLibrary,
  wallPage,
} from "./App.fixtures";
import type { Args } from "./test/backend";
import { selectionFrame, workspaceCard } from "./test/workspacePage";
import type { LibraryTarget } from "./bindings/LibraryTarget";

describe("整理", () => {
  const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;

  it.each([
    ["single", "loaded"],
    ["single", "pending"],
    ["single", "writing"],
    ["toolbar", "loaded"],
    ["toolbar", "pending"],
    ["toolbar", "writing"],
    ["batch", "loaded"],
    ["batch", "pending"],
  ])("drops the %s %s preview after another registered library advances its revision", async (entry, phase) => {
    const other = { ...library, id: "L2", name: "fixture-2" };
    const libraries = [library, other].map((library) => ({ library, unavailable: null }));
    let revision = "fixture-0";
    const status = () => ({ revision, libraries });
    const before = {
      imageIds: entry === "single" ? ["a"] : ["a", "b"],
      groups: [{ groupId: "g", name: "fixture-group", imageIds: ["a"] }],
      token: "before",
    };
    const first = Promise.withResolvers<typeof before>();
    const fresh = Promise.withResolvers<typeof before>();
    const write = Promise.withResolvers<null>();
    const read = () => (revision === "fixture-0" ? first.promise : fresh.promise);
    backend(library, clean, {
      workspace_status: status,
      workspace_browse: () => ({ ...wallPage({ ...page, nextCursor: null }), status: status() }),
      preview_permanent_delete: read,
      preview_permanent_delete_batch: async () => [{ libraryId: "L1", preview: await read(), error: null }],
      permanent_delete: () => write.promise,
    });
    render(<App />);
    await expandLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    fireEvent.click(await screen.findByRole("button", { name: "回收站（工作参考，1 张）" }));
    await waitFor(() => expect(card("b")).toBeTruthy());
    fireEvent.click(card("a"));
    if (entry !== "single") fireEvent.click(card("b"), { ctrlKey: true });
    if (entry === "toolbar") {
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "永久删除…" }));
    } else {
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));
    }
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "确认永久删除" });
    if (phase !== "pending") {
      await act(async () => first.resolve(before));
      await waitFor(() => expect(dialog.textContent).toContain("fixture-group"));
    }
    if (phase === "writing") fireEvent.click(confirm);
    revision = "after-L2-tagging";
    await act(() => emit("workspace-changed", status()));
    expect(screen.queryByRole("alertdialog")).toBe(dialog);
    expect(screen.queryByText(/fixture-group/)).toBeNull();
    expect(dialog.textContent).not.toContain("永久删除这");
    expect(confirm).toHaveProperty("disabled", true);
    if (phase === "writing") {
      expect(sent("preview_permanent_delete")).toHaveLength(1);
      expect(sent("permanent_delete")).toEqual([{ libraryId: "L1", ids: before.imageIds, token: "before" }]);
      await act(async () => write.resolve(null));
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(card("a").getAttribute("aria-selected")).toBe("false");
      return;
    }
    await act(async () => fresh.resolve({ imageIds: [entry === "single" ? "a" : "b"], groups: [], token: "after" }));
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
    await act(async () => first.resolve(before));
    expect(dialog.textContent).toContain("这 1 张图");
    expect(screen.queryByText(/fixture-group/)).toBeNull();
    expect(sent("permanent_delete")).toEqual([]);
    expect(sent("permanent_delete_batch")).toEqual([]);
  });

  it("changing the wall filter retires a pending context-menu preview", async () => {
    const response = Promise.withResolvers<{ imageIds: string[]; groups: []; token: string }>();
    backend(library, clean, { preview_permanent_delete: () => response.promise });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "回收站（全部图库，1 张）" }));
    const search = await screen.findByRole("combobox", { name: "查找参考图" });
    await waitFor(() => expect(card("a")).toBeTruthy());
    fireEvent.click(card("a"));
    fireEvent.contextMenu(card("a"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    fireEvent.change(search, { target: { value: "new-filter" } });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() =>
      expect(sent("workspace_resolve").at(-1)).toMatchObject({
        input: { conditions: [expect.objectContaining({})] },
      }),
    );
    await act(async () => response.resolve({ imageIds: ["a"], groups: [], token: "preview" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(sent("permanent_delete")).toEqual([]);
  });

  it.each(["complete", "fail"])("starting paged select-all supersedes older folder work (%s)", async (result) => {
    const cards = Array.from({ length: 501 }, (_, i) =>
      workspaceCard({ id: ["a", "b"][i] ?? `page-${i}`, width: 100, height: 100 }),
    );
    const selection = Promise.withResolvers<typeof cards>();
    const older = Promise.withResolvers<void>();
    const fake = backend(library, clean, {
      workspace_browse: () => ({
        cards: cards.slice(0, 500),
        total: cards.length,
        nextCursor: "next",
        status: { revision: "fixture-0", libraries: [] },
      }),
      workspace_selection_chunk: () => selectionFrame(selection.promise),
      edit: () => older.promise,
    });
    render(<App />);
    await expandLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    await waitFor(() => expect(card("b")).toBeTruthy());
    fireEvent.click(card("a"));
    fireEvent.click(card("b"), { shiftKey: true });
    if (result === "complete") {
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "移到回收站，Del" }));
      await waitFor(() => expect(sent("edit")).toHaveLength(1));
    } else {
      const reading = new Set<string>();
      fake.on("image", async ({ imageId }) => {
        reading.add(String(imageId));
        await older.promise;
        return { ...detail(String(imageId), null), folders: [{ id: "F1", name: "人物" }] };
      });
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "移出此文件夹" }));
      await waitFor(() => expect(reading).toEqual(new Set(["a", "b"])));
    }
    fireEvent.keyDown(card("a"), { key: "a", ctrlKey: true });
    await waitFor(() => expect(sent("workspace_selection_chunk")).toHaveLength(1));
    expect(within(selectionBar()!).getByText("已选 2 张")).toBeTruthy();
    if (result === "fail") await act(async () => selection.reject({ code: "unknownImage" }));
    await act(async () => older.resolve());
    if (result === "complete") {
      await act(async () => selection.resolve(cards));
      expect(await screen.findByText("已选 501 张")).toBeTruthy();
    } else {
      expect(sent("edit")).toEqual([]);
      expect(within(selectionBar()!).getByText("已选 2 张")).toBeTruthy();
    }
  });

  it.each(["before", "after"])(
    "reselecting the same range supersedes the toolbar purge %s confirmation",
    async (when) => {
      const response = Promise.withResolvers<void>();
      backend(library, clean, {
        workspace_browse: () => wallPage({ ...page, nextCursor: null }),
        preview_permanent_delete: { imageIds: ["a", "b"], groups: [], token: "original" },
        permanent_delete: () => response.promise,
      });
      render(<App />);
      await expandLibrary();
      fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
      fireEvent.click(await screen.findByRole("button", { name: "回收站（工作参考，1 张）" }));
      await waitFor(() => expect(card("b")).toBeTruthy());
      fireEvent.click(card("a"));
      fireEvent.click(card("b"), { shiftKey: true });
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "永久删除…" }));
      const confirm = await screen.findByRole("button", { name: "确认永久删除" });
      await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
      if (when === "after") {
        fireEvent.click(confirm);
        await waitFor(() => expect(sent("permanent_delete")).toHaveLength(1));
      }
      fireEvent.click(card("b"), { shiftKey: true });
      if (when === "before") fireEvent.click(confirm);
      await act(async () => response.resolve());
      expect(sent("permanent_delete")).toHaveLength(when === "after" ? 1 : 0);
      expect(card("a").getAttribute("aria-selected")).toBe("true");
      expect(card("b").getAttribute("aria-selected")).toBe("true");
    },
  );

  it.each(["subset before retry", "clear before retry", "subset after retry"])(
    "keeps an artist's new selection when duplicate sources survive a partial stack purge (%s)",
    async (change) => {
      const image = (id: string, libraryId: string, imageId: string) => {
        const local = workspaceCard({ id: imageId, width: 20, height: 20 }, libraryId);
        const source = { ...local.sources[0], deleted: true };
        const copy = { ...source, libraryId: "copies", libraryName: "copies", imageId: id };
        return { ...local, id, sources: id === "b" ? [source] : [source, copy] };
      };
      let refreshed = false;
      const first = image("a", "L1", "same-local-id");
      const inner = image("b", "L2", "same-local-id");
      const single = image("c", "L3", "c-local");
      const survivor = (item: typeof first) =>
        refreshed ? { ...item, libraryId: "copies", imageId: item.id, sources: item.sources.slice(1) } : item;
      const status = () => ({
        revision: refreshed ? "partial" : "fixture-0",
        libraries: [{ library, unavailable: null }],
      });
      let reads = 0;
      const retry = Promise.withResolvers<[]>();
      backend(library, clean, {
        workspace_browse: () => ({
          cards: [{ ...survivor(first), set: { key: "stack", pages: [survivor(first), inner] } }, survivor(single)],
          images: 3,
          total: 2,
          nextCursor: null,
          status: status(),
        }),
        preview_permanent_delete_batch: ({ targets }: { targets: LibraryTarget[] }) => {
          reads++;
          return targets.map(({ libraryId, imageId }) => ({
            libraryId,
            preview: { imageIds: [imageId], groups: [], token: `${libraryId}-${reads}` },
            error: null,
          }));
        },
        permanent_delete_batch: () =>
          reads === 1 ? [{ libraryId: "L2", error: { code: "deletePreviewStale" } }] : retry.promise,
      });
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "回收站（全部图库，1 张）" }));
      await waitFor(() => expect(card("a")).toBeTruthy());
      fireEvent.click(card("a"));
      fireEvent.click(card("c"), { ctrlKey: true });
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: /永久删除/ }));
      const confirm = await screen.findByRole("button", { name: "确认永久删除" });
      await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
      fireEvent.click(confirm);
      await waitFor(() =>
        expect(sent("preview_permanent_delete_batch").at(-1)).toEqual({
          targets: [{ libraryId: "L2", imageId: "same-local-id" }],
        }),
      );
      refreshed = true;
      await act(() => emit("workspace-changed", status()));
      await waitFor(() => {
        expect(card("a").getAttribute("aria-selected")).toBe("true");
        expect(card("c").getAttribute("aria-selected")).toBe("true");
        expect(confirm).toHaveProperty("disabled", false);
      });
      if (change === "subset after retry") {
        fireEvent.click(confirm);
        await waitFor(() => expect(sent("permanent_delete_batch")).toHaveLength(2));
      }
      fireEvent.click(card("c"));
      if (change === "clear before retry") fireEvent.click(card("c"), { ctrlKey: true });
      const selected = change !== "clear before retry";
      expect(card("c").getAttribute("aria-selected")).toBe(String(selected));
      if (change !== "subset after retry") fireEvent.click(confirm);
      await act(async () => retry.resolve([]));
      expect(sent("permanent_delete_batch")).toHaveLength(change === "subset after retry" ? 2 : 1);
      expect(card("c").getAttribute("aria-selected")).toBe(String(selected));
    },
  );

  it.each([
    { notice: "before", replaceSelection: false },
    { notice: "after", replaceSelection: false },
    { notice: "after", replaceSelection: true },
  ])(
    "retries only the stale library after a partial purge (notice $notice write reply, replace selection=$replaceSelection)",
    async ({ notice, replaceSelection }) => {
      const image = (id: string, libraryId: string) => {
        const source = workspaceCard({ id: "local-id", width: 20, height: 20 }, libraryId);
        return { ...source, id };
      };
      let cards = [image("a", "L1"), image("b", "L2"), image("c", "L3")];
      let revision = "fixture-0";
      const status = () => ({ revision, libraries: [{ library, unavailable: null }] });
      const firstWrite = Promise.withResolvers<{ libraryId: string; error: { code: string } }[]>();
      let writes = 0;
      backend(library, clean, {
        workspace_browse: () => ({ cards, total: cards.length, nextCursor: null, status: status() }),
        workspace_select_all: ({ selectedIds }: { selectedIds: string[] }) =>
          cards.filter((item) => selectedIds.includes(item.id)),
        preview_permanent_delete_batch: ({ targets }: { targets: LibraryTarget[] }) => {
          return targets.map(({ libraryId, imageId }) => ({
            libraryId,
            preview: { imageIds: [imageId], groups: [], token: `${libraryId}:${revision}` },
            error: null,
          }));
        },
        permanent_delete_batch: () => (++writes === 1 ? firstWrite.promise : []),
      });
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "回收站（全部图库，1 张）" }));
      await waitFor(() => expect(card("c")).toBeTruthy());
      fireEvent.click(card("a"));
      fireEvent.click(card("b"), { ctrlKey: true });
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));
      const confirm = await screen.findByRole("button", { name: "确认永久删除" });
      await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
      fireEvent.click(confirm);
      const partial = [{ libraryId: "L2", error: { code: "deletePreviewStale" } }];
      if (notice === "after") {
        await act(async () => firstWrite.resolve(partial));
        await waitFor(() => expect(sent("preview_permanent_delete_batch")).toHaveLength(2));
      }
      cards = cards.slice(1);
      revision = "after-partial-purge";
      await act(() => emit("workspace-changed", status()));
      if (notice === "before") {
        expect(sent("preview_permanent_delete_batch")).toHaveLength(1);
        await act(async () => firstWrite.resolve(partial));
      }
      await waitFor(() => {
        expect(card("a")).toBeNull();
        expect(card("b").getAttribute("aria-selected")).toBe("true");
        expect(selectionBar()).toBeNull();
        expect(confirm).toHaveProperty("disabled", false);
      });
      const retries = sent("preview_permanent_delete_batch").slice(1);
      expect(retries.length).toBeGreaterThan(0);
      for (const retry of retries) expect(retry).toEqual({ targets: [{ libraryId: "L2", imageId: "local-id" }] });
      if (replaceSelection) fireEvent.click(card("c"));
      fireEvent.click(confirm);
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      const remaining = { libraryId: "L2", imageIds: ["local-id"], token: "L2:after-partial-purge" };
      expect(sent("permanent_delete_batch").slice(1)).toEqual(replaceSelection ? [] : [{ groups: [remaining] }]);
      if (replaceSelection) expect(card("c").getAttribute("aria-selected")).toBe("true");
      else expect(card("b").getAttribute("aria-selected")).toBe("false");
    },
  );

  it.each([
    { batch: false, when: "before" },
    { batch: false, when: "after" },
    { batch: true, when: "before" },
    { batch: true, when: "after" },
  ])(
    "keeps the replacement selection when it changes $when a context-menu purge is confirmed (batch=$batch)",
    async ({ batch, when }) => {
      const items = [...page.cards, { ...page.cards[0], id: "c" }];
      const ids = batch ? ["a", "b"] : ["a"];
      const response = Promise.withResolvers<null | []>();
      const preview = { imageIds: ids, groups: [], token: "preview" };
      const command = batch ? "permanent_delete_batch" : "permanent_delete";
      backend(library, clean, {
        workspace_browse: () => wallPage({ ...page, total: items.length, cards: items, nextCursor: null }),
        preview_permanent_delete: preview,
        preview_permanent_delete_batch: [{ libraryId: "L1", preview, error: null }],
        [command]: () => response.promise,
      });
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "回收站（全部图库，1 张）" }));
      await waitFor(() => expect(card("c")).toBeTruthy());
      fireEvent.click(card("a"));
      if (batch) fireEvent.click(card("b"), { ctrlKey: true });
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));
      const confirm = await screen.findByRole("button", { name: "确认永久删除" });
      await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
      if (when === "after") {
        fireEvent.click(confirm);
        await waitFor(() => expect(sent(command)).toHaveLength(1));
      }
      fireEvent.click(card("c"));
      await waitFor(() => expect(card("c").getAttribute("aria-selected")).toBe("true"));
      if (when === "before") fireEvent.click(confirm);
      await act(async () => response.resolve(batch ? [] : null));
      expect(sent(command)).toHaveLength(when === "after" ? 1 : 0);
      expect(card("c").getAttribute("aria-selected")).toBe("true");
    },
  );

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
    expect(screen.getByRole("button", { name: "回收站（全部图库，1 张）" })).toBeTruthy();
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
    // 选中了这个图库的文件夹：回收站是它的。
    fireEvent.click(screen.getByRole("button", { name: "回收站（工作参考，1 张）" }));
    await waitFor(() =>
      expect(sent("workspace_browse").at(-1)).toMatchObject({
        query: { scope: { scope: { kind: "trash" } } },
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

  it("选中多张图后批量放入文件夹、删除；回收站里只选一张时走右键菜单还原（#180）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(card("a"), { key: " " });
    expect(selectionBar()).toBeNull();
    fireEvent.click(card("b"), { ctrlKey: true });
    expect(within(selectionBar()!).getByText("已选 2 张")).toBeTruthy();

    const put = screen.getByRole("button", { name: "移到文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("menuitem", { name: /发型/ }));
    await waitFor(() =>
      expect(sent("edit")).toEqual([
        { libraryId: "L1", ids: ["a", "b"], edits: [{ kind: "addToFolder", folderId: "F2" }] },
      ]),
    );

    fireEvent.click(screen.getByRole("button", { name: "移到回收站，Del" }));
    await waitFor(() =>
      expect(sent("edit").at(-1)).toEqual({ libraryId: "L1", ids: ["a", "b"], edits: [{ kind: "delete" }] }),
    );
    await waitFor(() => expect(selectionPanel()).toBeNull());
    await waitFor(() => expect(selectionBar()).toBeNull());

    // 只有一个图库：“全部图片”下的回收站直接打开它。
    fireEvent.click(screen.getByRole("button", { name: "回收站（全部图库，1 张）" }));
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

  it("多选时右下角那一组收成圆形按钮让位，取消多选后恢复（#180）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const island = () => screen.getByRole("group", { name: "图片大小" });
    fireEvent.keyDown(card("a"), { key: " " });
    expect(island().hasAttribute("data-collapsed")).toBe(false);
    fireEvent.click(card("b"), { ctrlKey: true });
    expect(island().hasAttribute("data-collapsed")).toBe(true);
    expect(screen.queryByRole("slider", { name: "图片大小" })).toBeNull();
    expect(within(island()).getByRole("button", { name: "图片大小" })).toBeTruthy();

    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "取消选择" }));
    await waitFor(() => expect(selectionBar()).toBeNull());
    expect(island().hasAttribute("data-collapsed")).toBe(false);
    expect(screen.getByRole("slider", { name: "图片大小" })).toBeTruthy();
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

  it("在窗口打开时以外的图库里多选，详情面板照样批量整理，请求带上那个图库（ADR-0008，#113）", async () => {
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

    const put = screen.getByRole("button", { name: "移到文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("menuitem", { name: /发型/ }));
    await waitFor(() =>
      expect(sent("edit")).toEqual([
        { libraryId: "L2", ids: ["a", "b"], edits: [{ kind: "addToFolder", folderId: "F2" }] },
      ]),
    );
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
    // 回收站固定在侧栏底部（#98），跟随所选图库（#113）。
    const trash = await screen.findByRole("button", { name: "回收站（全部图库，1 张）" });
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
    fireEvent.click(screen.getByRole("button", { name: "确认永久删除" }));

    // 预览之后有参考组用上了这张图：被拒绝，重新列出后再确认。
    const list = await screen.findByLabelText("受影响的参考组");
    expect(within(list).getByText("手的参考（1 张）")).toBeTruthy();
    expect(screen.getByText(/刚有变化/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认永久删除" }));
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
    fireEvent.click(await screen.findByRole("button", { name: "回收站（全部图库，1 张）" }));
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
    const confirm = within(dialog).getByRole("button", { name: "确认永久删除" });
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
    expect(within(await screen.findByRole("region", { name: "所在文件夹" })).getByText("人物")).toBeTruthy();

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
