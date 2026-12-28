import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { workspaceCard } from "../test/workspacePage";
import { FrozenSelection } from "../workspace/frozenSelection";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import type { FolderPut } from "./putInFolder";
import { api, backend, calls, card, Harness, setupWallActions } from "./useWallActions.fixtures";

setupWallActions();

const put: FolderPut = { libraryId: "L1", folderId: "F2", name: "场景", from: "F1" };

const was = (folderId: string, addedAt: number | null) => ({ folderId, addedAt, decided: null });

it("移到文件夹：提示去了哪，清掉选择；撤销时每张图回到原来的文件夹", async () => {
  const moves = [
    { imageId: "ia", before: [was("F1", 5), was("F2", null)] },
    { imageId: "ic", before: [was("F1", 7), was("F3", 8)] },
  ];
  backend.on("workspace_move_to_folder", moves);
  backend.on("workspace_undo_move_to_folder", null);
  const onClearSelection = vi.fn();
  const onChanged = vi.fn();
  render(<Harness onClearSelection={onClearSelection} onChanged={onChanged} />);
  act(() => api.putInFolder([card("a"), card("b"), card("c")], put));

  expect(await screen.findByText("已移到「场景」")).toBeTruthy();
  expect(screen.getByText("2 张")).toBeTruthy();
  expect(onClearSelection).toHaveBeenCalledOnce();
  expect(calls("workspace_move_to_folder")[0]!.args).toMatchObject({ folderId: "F2", from: "F1" });

  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  await waitFor(() => expect(calls("workspace_undo_move_to_folder")).toHaveLength(1));
  expect(calls("workspace_undo_move_to_folder")[0]!.args).toMatchObject({
    libraryId: "L1",
    targets: [{ imageId: "ia" }, { imageId: "ic" }],
    moves,
  });
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
});

it("不在文件夹里时只加入，选择留着；已经在里面时说明，没有撤销", async () => {
  backend.on("workspace_move_to_folder", [{ imageId: "ia", before: [was("F2", null)] }]);
  const onClearSelection = vi.fn();
  render(<Harness onClearSelection={onClearSelection} />);
  act(() => api.putInFolder([card("a")], { ...put, from: null }));
  expect(await screen.findByText("已加入「场景」")).toBeTruthy();
  expect(onClearSelection).not.toHaveBeenCalled();

  backend.on("workspace_move_to_folder", []);
  act(() => api.putInFolder([card("b")], { ...put, from: null }));
  const note = await screen.findByText("已经在「场景」里");
  expect(note.closest("[data-type=info]")?.querySelector("button[class*=action]") ?? null).toBeNull();
});

it("没有做成时说明原因，不清选择", async () => {
  backend.on("workspace_move_to_folder", () => Promise.reject({ code: "unknownFolder" }));
  const onError = vi.fn();
  const onClearSelection = vi.fn();
  render(<Harness onError={onError} onClearSelection={onClearSelection} />);
  act(() => api.putInFolder([card("a")], put));
  await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringMatching(/^没有整理完：/)));
  expect(onClearSelection).not.toHaveBeenCalled();
});

it("全选的图分批移走，合成一条提示，一次撤销全部放回", async () => {
  const cards = Array.from({ length: 600 }, (_, n) => workspaceCard({ id: String(n), width: 1, height: 1 }));
  const fake = fakeBackend.typed({
    ...frozenFixture(() => cards),
    workspace_move_to_folder: ({ targets }) =>
      targets.map(({ imageId }) => ({ imageId, before: [was("F1", 1), was("F2", null)] })),
    workspace_undo_move_to_folder: null,
  });
  const owner = new FrozenSelection();
  await owner.freeze(
    {
      scope: { kind: "all" },
      conditions: { conditions: [] },
      cursor: null,
      knownPlaceholders: [],
      limit: 500,
      stackSets: false,
    },
    false,
    () => [],
    () => true,
  );
  render(<Harness frozen={owner} />);
  act(() => api.putInFolder([], put));
  expect(await screen.findByText("600 张")).toBeTruthy();
  expect(fake.calls("workspace_move_to_folder").length).toBeGreaterThan(1);
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  await waitFor(() => expect(fake.calls("workspace_undo_move_to_folder")).toHaveLength(1));
  expect(fake.calls("workspace_undo_move_to_folder")[0]!.args.targets).toHaveLength(600);
});

it("图集有一页来自异库时，写入入口也不会只移动其余页", async () => {
  const pages = [
    workspaceCard({ id: "a", width: 1, height: 1 }),
    workspaceCard({ id: "b", width: 1, height: 1 }, "L2"),
  ];
  const stack = { ...pages[0], set: { key: "pixiv:1", pages } };
  backend.on("workspace_move_to_folder", []);
  render(<Harness />);
  await act(async () => api.putInFolder([stack], put));
  expect(calls("workspace_move_to_folder")).toEqual([]);
});

it("全选后读取一批时换了范围，不能用新范围的许可继续旧写入或清掉新选择", async () => {
  const cards = [workspaceCard({ id: "a", width: 1, height: 1 })];
  const fixture = frozenFixture(() => cards);
  const pending = Promise.withResolvers<void>();
  const fake = fakeBackend.typed({
    ...fixture,
    workspace_selection_action_chunk: async (args) => {
      await pending.promise;
      return fixture.workspace_selection_action_chunk(args);
    },
    workspace_move_to_folder: [],
  });
  const owner = new FrozenSelection();
  await owner.freeze(
    {
      scope: { kind: "all" },
      conditions: { conditions: [] },
      cursor: null,
      knownPlaceholders: [],
      limit: 500,
      stackSets: false,
    },
    false,
    () => [],
    () => true,
  );
  let current = true;
  const clear = vi.fn();
  const view = render(<Harness frozen={owner} selectionIsCurrent={() => current} onClearSelection={clear} />);
  act(() => api.putInFolder([], put));
  await waitFor(() => expect(fake.calls("workspace_selection_action_chunk")).toHaveLength(1));
  current = false;
  view.rerender(<Harness frozen={owner} onClearSelection={clear} />);
  await act(async () => pending.resolve());
  expect(fake.calls("workspace_move_to_folder")).toEqual([]);
  expect(clear).not.toHaveBeenCalled();
  expect(screen.queryByText("已经在「场景」里")).toBeNull();
});
