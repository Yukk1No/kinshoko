import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import { library, page, clean, detail, backend, sent, selectionBar, expandLibrary, wallPage } from "./App.fixtures";
import { frozenFixture } from "./workspace/frozenSelection.fixtures";
import { workspaceCard } from "./test/workspacePage";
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
    fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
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
    const confirm = within(dialog).getByRole("button", { name: "永久删除" });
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
      if (entry === "toolbar") {
        expect(card("a")).toBeNull();
        await waitFor(() => expect(selectionBar()).toBeNull());
      } else {
        expect(card("a").getAttribute("aria-selected")).toBe("false");
      }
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
    fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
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
      ...frozenFixture(() => selection.promise),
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
    fireEvent.keyDown(card("a") ?? card("page-2"), { key: "a", ctrlKey: true });
    await waitFor(() => expect(sent("workspace_selection_freeze")).toHaveLength(1));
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
    "changing or reselecting the range supersedes the toolbar purge %s confirmation",
    async (when) => {
      const items = [...page.cards, { ...page.cards[0], id: "c" }];
      const response = Promise.withResolvers<void>();
      backend(library, clean, {
        workspace_browse: () => wallPage({ ...page, total: items.length, cards: items, nextCursor: null }),
        preview_permanent_delete: { imageIds: ["a", "b"], groups: [], token: "original" },
        permanent_delete: () => response.promise,
      });
      render(<App />);
      await expandLibrary();
      fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
      fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
      await waitFor(() => expect(card("c")).toBeTruthy());
      fireEvent.click(card("a"));
      fireEvent.click(card("b"), { shiftKey: true });
      fireEvent.click(within(selectionBar()!).getByRole("button", { name: "永久删除…" }));
      const confirm = await screen.findByRole("button", { name: "永久删除 2 张" });
      await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
      if (when === "after") {
        fireEvent.click(confirm);
        await waitFor(() => expect(sent("permanent_delete")).toHaveLength(1));
        expect(card("a")).toBeNull();
        expect(card("b")).toBeNull();
        fireEvent.click(card("c"));
      } else {
        fireEvent.click(card("b"), { shiftKey: true });
        fireEvent.click(confirm);
      }
      await act(async () => response.resolve());
      expect(sent("permanent_delete")).toHaveLength(when === "after" ? 1 : 0);
      if (when === "after") {
        expect(card("c").getAttribute("aria-selected")).toBe("true");
      } else {
        expect(card("a").getAttribute("aria-selected")).toBe("true");
        expect(card("b").getAttribute("aria-selected")).toBe("true");
      }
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
      fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
      await waitFor(() => expect(card("a")).toBeTruthy());
      fireEvent.click(card("a"));
      fireEvent.click(card("c"), { ctrlKey: true });
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: /永久删除/ }));
      const confirm = await screen.findByRole("button", { name: "永久删除 3 张" });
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
      expect(confirm.textContent).toBe("永久删除 1 张");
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
});
