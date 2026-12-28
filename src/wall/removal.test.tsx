import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { LibraryBatchFailure } from "../bindings/LibraryBatchFailure";
import { SelectionBar } from "../library/SelectionBar";
import { fakeBackend } from "../test/backend";
import { workspaceCard } from "../test/workspacePage";
import { FrozenSelection } from "../workspace/frozenSelection";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import { leavesView, removalIntent, removeLeaving, type RemoveCards } from "./removal";
import { api, backend, card, Harness, named, setupWallActions } from "./useWallActions.fixtures";
import type { BrowserCard, RemovalIntent } from "./wallShared";

const frozenQuery = {
  scope: { kind: "all" as const },
  conditions: { conditions: [] },
  cursor: null,
  knownPlaceholders: [],
  limit: 500,
  stackSets: false,
};

describe("removal 工具函数（#181）", () => {
  it("区分 trash、restore 与不移走卡片的整理", () => {
    expect(removalIntent([{ kind: "delete" }])).toBe("trash");
    expect(removalIntent([{ kind: "restore" }])).toBe("restore");
    expect(removalIntent([{ kind: "addToFolder", folderId: "F1" }])).toBeNull();
    expect(removalIntent([{ kind: "delete" }, { kind: "restore" }])).toBeNull();
  });

  it("按来源决定是否离开视图，并在失败时只放回仍留视图的卡片", () => {
    const shared: BrowserCard = {
      ...card("s"),
      sources: [
        { libraryId: "L1", libraryName: "L1", imageId: "i1", unavailable: null, matches: true, deleted: true },
        { libraryId: "L2", libraryName: "L2", imageId: "i2", unavailable: null, matches: true, deleted: true },
      ],
    };
    const single = named("a", "L1", "库1");
    const other = named("b", "L2", "库2");
    expect(leavesView(shared, (s) => s.libraryId === "L1")).toBe(false);
    expect(leavesView(shared, () => true)).toBe(true);

    const putBack = vi.fn();
    const removeCards = vi.fn<RemoveCards>(() => putBack);
    const settle = removeLeaving([shared, single, other], (s) => s.libraryId === "L1", "purge", removeCards);
    expect(removeCards).toHaveBeenCalledWith([single], "purge");
    settle((s) => s.libraryId === "L1");
    expect(putBack).toHaveBeenCalledWith([single]);
  });
});

describe("useWallActions 意图区分与彻底删除乐观移出（#181）", () => {
  setupWallActions();

  it("回收站恢复明确走 restore 意图，不走删除意图", async () => {
    backend.on("workspace_edit_sources", () => []);
    const putBack = vi.fn();
    const removeCards = vi.fn<RemoveCards>(() => putBack);
    render(<Harness removeCards={removeCards} />);
    const items = [named("1", "L1", "图库一")];
    act(() => api.edit(items, [{ kind: "restore" }], true));
    expect(removeCards).toHaveBeenCalledWith(items, "restore");
    await waitFor(() => expect(putBack).toHaveBeenCalledWith([]));
  });

  it("单张永久删除确认后立刻以 purge 乐观移出，后端失败时放回原位", async () => {
    const pending = Promise.withResolvers<null>();
    backend.on("preview_permanent_delete", { imageIds: ["i1"], groups: [], token: "tok" });
    backend.on("permanent_delete", () => pending.promise);
    const putBack = vi.fn();
    const removeCards = vi.fn<RemoveCards>(() => putBack);
    const onError = vi.fn();
    render(<Harness removeCards={removeCards} onError={onError} />);
    const item = named("1", "L1", "图库一");
    act(() => api.purge([item]));
    const confirm = await screen.findByRole("button", { name: "永久删除 1 张" });
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
    expect(removeCards).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    expect(removeCards).toHaveBeenCalledWith([item], "purge");
    expect(putBack).not.toHaveBeenCalled();

    await act(async () => pending.reject({ code: "message", message: "磁盘忙" }));
    await waitFor(() => expect(putBack).toHaveBeenCalledWith([item]));
    expect(onError).toHaveBeenCalled();
  });

  it("批量永久删除确认后立刻以 purge 乐观移出，只放回失败图库的卡片", async () => {
    const pending = Promise.withResolvers<Array<{ libraryId: string; error: { code: string; message: string } }>>();
    backend.on("preview_permanent_delete_batch", () => [
      { libraryId: "L1", preview: { imageIds: ["i1"], groups: [], token: "t1" }, error: null },
      { libraryId: "L2", preview: { imageIds: ["i2"], groups: [], token: "t2" }, error: null },
    ]);
    backend.on("permanent_delete_batch", () => pending.promise);
    const putBack = vi.fn();
    const removeCards = vi.fn<RemoveCards>(() => putBack);
    render(<Harness removeCards={removeCards} onError={vi.fn()} />);
    const first = named("1", "L1", "图库一");
    const second = named("2", "L2", "图库二");
    act(() => api.purge([first, second]));
    const confirm = await screen.findByRole("button", { name: "永久删除 2 张" });
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));

    fireEvent.click(confirm);
    expect(removeCards).toHaveBeenCalledWith([first, second], "purge");

    await act(async () => pending.resolve([{ libraryId: "L2", error: { code: "message", message: "库二忙" } }]));
    await waitFor(() => expect(putBack).toHaveBeenCalledWith([second]));
  });
});

describe("冻结选区恢复意图与 FrozenDelete 乐观移出（#181）", () => {
  it("冻结选区恢复走 restore；彻底删除确认后以 purge 乐观移出并只放回失败图库", async () => {
    const cards = ["A", "B"].map((id) => workspaceCard({ id, width: 100, height: 100 }, id));
    const pendingDelete = Promise.withResolvers<LibraryBatchFailure[]>();
    fakeBackend.typed({
      ...frozenFixture(() => cards),
      workspace_edit_sources: () => [],
      workspace_selection_delete_preview: () => [
        { libraryId: "A", token: "ta", sampleIds: ["A"], count: 1, groups: [], error: null },
        { libraryId: "B", token: "tb", sampleIds: ["B"], count: 1, groups: [], error: null },
      ],
      workspace_selection_delete: () => pendingDelete.promise,
    });
    const owner = new FrozenSelection();
    await owner.freeze(
      frozenQuery,
      false,
      () => ["A", "B"],
      () => true,
    );
    const putBack = vi.fn();
    const removeCards = vi.fn<RemoveCards>(() => putBack);
    render(<Harness frozen={owner} loadedCards={cards} removeCards={removeCards} onError={vi.fn()} />);

    act(() => api.edit([], [{ kind: "restore" }], true));
    await waitFor(() => expect(removeCards).toHaveBeenCalledWith(cards, "restore"));

    removeCards.mockClear();
    putBack.mockClear();
    act(() => api.purge([]));
    const confirm = await screen.findByRole("button", { name: "永久删除 2 张" });
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
    fireEvent.click(confirm);
    await waitFor(() => expect(removeCards).toHaveBeenCalledWith(cards, "purge"));

    await act(async () => pendingDelete.resolve([{ libraryId: "B", error: { code: "message", message: "库B忙" } }]));
    await waitFor(() => expect(putBack).toHaveBeenCalledWith([cards[1]]));
  });
});

describe("单图库 SelectionBar 乐观移出与意图（#181）", () => {
  it("移入回收站走 trash、恢复走 restore、彻底删除确认后走 purge，且失败时放回", async () => {
    const trashWrite = Promise.withResolvers<ImageDetail[]>();
    const restoreWrite = Promise.withResolvers<ImageDetail[]>();
    const purgeWrite = Promise.withResolvers<null>();
    const fake = fakeBackend.typed({
      workspace_sidebar: { all: 2, trash: 2, folders: [] },
      edit: (args) => (args.edits[0].kind === "delete" ? trashWrite.promise : restoreWrite.promise),
      preview_permanent_delete: { imageIds: ["a", "b"], groups: [], token: "tok" },
      permanent_delete: () => purgeWrite.promise,
    });
    const cards = [named("a", "L1", "图库一"), named("b", "L1", "图库一")].map((c, i) => ({
      ...c,
      imageId: i === 0 ? "a" : "b",
      sources: [
        {
          libraryId: "L1",
          libraryName: "图库一",
          imageId: i === 0 ? "a" : "b",
          unavailable: null,
          matches: true,
          deleted: false,
        },
      ],
    }));
    const putBack = vi.fn();
    const removeCards = vi.fn<RemoveCards>(() => putBack);
    const removeSelected = (intent: RemovalIntent) => (gone: Parameters<typeof removeLeaving>[1]) =>
      removeLeaving(cards, gone, intent, removeCards);

    const view = render(
      <SelectionBar
        putInFolder={vi.fn()}
        libraryId="L1"
        scope={{ kind: "all" }}
        ids={["a", "b"]}
        removeSelected={removeSelected}
        onClear={vi.fn()}
        reloadKey={0}
        onError={vi.fn()}
        left={0}
        onWidth={vi.fn()}
      />,
    );
    const bar = screen.getByRole("toolbar", { name: "已选参考图操作" });
    fireEvent.click(within(bar).getByRole("button", { name: "移到回收站，Del" }));
    expect(removeCards).toHaveBeenCalledWith(cards, "trash");
    await act(async () => trashWrite.reject({ code: "message", message: "写入失败" }));
    await waitFor(() => expect(putBack).toHaveBeenCalledWith(cards));

    removeCards.mockClear();
    putBack.mockClear();
    view.rerender(
      <SelectionBar
        putInFolder={vi.fn()}
        libraryId="L1"
        scope={{ kind: "trash" }}
        ids={["a", "b"]}
        removeSelected={removeSelected}
        onClear={vi.fn()}
        reloadKey={0}
        onError={vi.fn()}
        left={0}
        onWidth={vi.fn()}
      />,
    );
    fireEvent.click(within(bar).getByRole("button", { name: "恢复" }));
    expect(removeCards).toHaveBeenCalledWith(cards, "restore");
    await act(async () => restoreWrite.resolve([]));
    await waitFor(() => expect(putBack).toHaveBeenCalledWith([]));

    removeCards.mockClear();
    putBack.mockClear();
    fireEvent.click(within(bar).getByRole("button", { name: "永久删除…" }));
    const confirm = await screen.findByRole("button", { name: "永久删除 2 张" });
    await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
    fireEvent.click(confirm);
    expect(removeCards).toHaveBeenCalledWith(cards, "purge");
    await act(async () => purgeWrite.reject({ code: "message", message: "删除失败" }));
    await waitFor(() => expect(putBack).toHaveBeenCalledWith(cards));
    expect(fake.calls("permanent_delete")).toHaveLength(1);
  });
});
