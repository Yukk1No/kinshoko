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

it("移到文件夹：提示去了哪，清掉选择；撤销时每张图回到原来的文件夹", async () => {
  backend.on("workspace_move_to_folder", [
    { imageId: "ia", added: true, left: ["F1"] },
    { imageId: "ib", added: true, left: ["F1"] },
    { imageId: "ic", added: false, left: ["F1", "F3"] },
  ]);
  backend.on("workspace_edit_sources", []);
  const onClearSelection = vi.fn();
  const onChanged = vi.fn();
  render(<Harness onClearSelection={onClearSelection} onChanged={onChanged} />);
  act(() => api.putInFolder([card("a"), card("b"), card("c")], put));

  expect(await screen.findByText("已移到「场景」")).toBeTruthy();
  expect(screen.getByText("3 张")).toBeTruthy();
  expect(onClearSelection).toHaveBeenCalledOnce();
  expect(calls("workspace_move_to_folder")[0]!.args).toMatchObject({ folderId: "F2", from: "F1" });

  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  await waitFor(() => expect(calls("workspace_edit_sources")).toHaveLength(2));
  expect(calls("workspace_edit_sources").map((call) => call.args)).toMatchObject([
    {
      targets: [{ imageId: "ia" }, { imageId: "ib" }],
      edits: [
        { kind: "addToFolder", folderId: "F1" },
        { kind: "removeFromFolder", folderId: "F2" },
      ],
    },
    {
      targets: [{ imageId: "ic" }],
      edits: [
        { kind: "addToFolder", folderId: "F1" },
        { kind: "addToFolder", folderId: "F3" },
      ],
    },
  ]);
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
});

it("不在文件夹里时只加入，选择留着；已经在里面时说明，没有撤销", async () => {
  backend.on("workspace_move_to_folder", [{ imageId: "ia", added: true, left: [] }]);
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
    workspace_move_to_folder: ({ targets }) => targets.map(({ imageId }) => ({ imageId, added: true, left: ["F1"] })),
    workspace_edit_sources: [],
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
  await waitFor(() => expect(fake.calls("workspace_edit_sources")).toHaveLength(1));
  expect(fake.calls("workspace_edit_sources")[0]!.args.targets).toHaveLength(600);
});
