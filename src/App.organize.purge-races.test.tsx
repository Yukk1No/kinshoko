import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { App } from "./App";
import { library, page, clean, backend, sent, selectionBar, wallPage } from "./App.fixtures";
import { workspaceCard } from "./test/workspacePage";
import type { LibraryTarget } from "./bindings/LibraryTarget";

describe("整理", () => {
  const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;

  it("restores both library copies from the global trash toolbar", async () => {
    const cards = ["L1", "L2"].map((libraryId) => ({
      ...workspaceCard({ id: "same", width: 20, height: 20 }, libraryId),
      id: "copy-" + libraryId,
    }));
    const status = { revision: "fixture-0", libraries: [{ library, unavailable: null }] };
    backend(library, clean, {
      workspace_browse: () => ({ cards, total: 2, nextCursor: null, status }),
      workspace_edit_sources: () => [],
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
    await waitFor(() => expect(card("copy-L2")).toBeTruthy());
    fireEvent.click(card("copy-L1"));
    fireEvent.click(card("copy-L2"), { ctrlKey: true });
    fireEvent.click(within(selectionBar()!).getByRole("button", { name: "恢复" }));
    await waitFor(() =>
      expect(sent("workspace_edit_sources")).toEqual([
        expect.objectContaining({
          edits: [{ kind: "restore" }],
          targets: cards.map(({ libraryId, imageId, id }) => ({ libraryId, imageId, contentId: id })),
        }),
      ]),
    );
  });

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
      fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
      await waitFor(() => expect(card("c")).toBeTruthy());
      fireEvent.click(card("a"));
      fireEvent.click(card("b"), { ctrlKey: true });
      if (notice === "before") {
        fireEvent.click(within(selectionBar()!).getByRole("button", { name: "永久删除…" }));
      } else {
        fireEvent.contextMenu(card("a"));
        fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));
      }
      const confirm = await screen.findByRole("button", { name: "永久删除 2 张" });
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
      fireEvent.click(await screen.findByRole("button", { name: "回收站（1 张）" }));
      await waitFor(() => expect(card("c")).toBeTruthy());
      fireEvent.click(card("a"));
      if (batch) fireEvent.click(card("b"), { ctrlKey: true });
      fireEvent.contextMenu(card("a"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "永久删除…" }));
      const confirm = await screen.findByRole("button", { name: `永久删除 ${ids.length} 张` });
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
});
