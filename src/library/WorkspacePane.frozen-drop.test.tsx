import { empty } from "../settings/Backup.fixtures";
import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FrozenContext } from "../workspace/frozenConsumers";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import { FrozenSelection } from "../workspace/frozenSelection";
import { DRAG_IMAGE_SOURCES, DRAG_IMAGES } from "../wall/Wall";
import { workspaceCard } from "../test/workspacePage";
import { fakeBackend } from "../test/backend";
import type { WorkspaceSourceTarget } from "../bindings/WorkspaceSourceTarget";
import type { TypedReplies } from "../test/backend";
import { WorkspacePane } from "./WorkspacePane";
import { directories, inA, loaded, props, section, settle } from "./WorkspacePane.fixtures";

const cardsIn = (libraryId: string, count: number, from = 0) =>
  Array.from({ length: count }, (_, i) =>
    workspaceCard({ id: `${libraryId}-${from + i}`, width: 20, height: 20 }, libraryId),
  );
const folder = () => within(section("A")).getByRole("button", { name: "动作（1 张）" });
const notices = () => screen.queryAllByText(/已跳过/).map((node) => node.textContent);

/** 跨图库全选 `cards`，拖到 A 库的“动作”文件夹上放下。 */
async function dropAll(cards: ReturnType<typeof cardsIn>, edit: TypedReplies["workspace_edit_sources"] = []) {
  const backend = fakeBackend.typed({
    backup_status: empty,
    workspace_directories: directories,
    ...frozenFixture(() => cards),
    workspace_edit_sources: edit,
  });
  const owner = new FrozenSelection();
  const onError = vi.fn();
  owner.onError = onError;
  await owner.freeze(
    {
      scope: { kind: "all" },
      cursor: null,
      conditions: { conditions: [] },
      knownPlaceholders: [],
      stackSets: false,
      limit: 500,
    },
    false,
    () => cards.map((card) => card.id),
    () => true,
  );
  await loaded(
    render(
      <FrozenContext value={owner}>
        <WorkspacePane {...props} scope={inA({ kind: "all" })} />
      </FrozenContext>,
    ),
  );
  const dataTransfer = {
    types: ["application/x-kinshoko-frozen-selection"],
    getData: () => owner.snapshot()!.summary.revision,
  };
  fireEvent.drop(folder(), { dataTransfer });
  await waitFor(() => expect(owner.busy()).toBe(false));
  await act(async () => {});
  const written = backend
    .calls("workspace_edit_sources")
    .map((call) =>
      (call.args.targets as WorkspaceSourceTarget[]).map((target) => `${target.libraryId}/${target.imageId}`),
    );
  return { backend, onError, written };
}

it("跨两库全选后拖进 A 库的文件夹：分块写入 A 库的图，跳过的合计只提示一次", async () => {
  const { backend, onError, written } = await dropAll([
    ...cardsIn("B", 3),
    ...cardsIn("A", 512),
    ...cardsIn("B", 4, 3),
    ...cardsIn("A", 2, 512),
  ]);
  expect(backend.calls("workspace_selection_action_chunk")).toHaveLength(2);
  expect(written.map((chunk) => chunk.length)).toEqual([512, 2]);
  expect(written.flat()).toEqual(cardsIn("A", 514).map((card) => `A/${card.imageId}`));
  expect(notices()).toEqual(["已跳过 7 张不可用的图片"]);
  expect(onError).not.toHaveBeenCalled();
});

it("全选的图都在 A 库时照常放入，不提示跳过", async () => {
  const { written } = await dropAll(cardsIn("A", 3));
  expect(written).toEqual([["A/A-0", "A/A-1", "A/A-2"]]);
  expect(notices()).toEqual([]);
});

it("全选的图都不在 A 库时不写入，提示一次跳过几张", async () => {
  const { written, onError } = await dropAll(cardsIn("B", 5));
  expect(written).toEqual([]);
  expect(notices()).toEqual(["已跳过 5 张不可用的图片"]);
  expect(onError).not.toHaveBeenCalled();
});

it("写入失败时只报告错误，不提示不完整的跳过数量", async () => {
  const error = { code: "libraryMoveBusy" as const };
  const { onError } = await dropAll([...cardsIn("B", 3), ...cardsIn("A", 2)], [{ libraryId: "A", error }]);
  expect(onError.mock.calls).toEqual([[error]]);
  expect(notices()).toEqual([]);
});

it.each([
  { sources: { A: ["a-1"], B: ["b-1", "b-2"] }, edits: 1, notice: ["已跳过 2 张不可用的图片"] },
  { sources: { B: ["b-1", "b-2", "b-3"] }, edits: 0, notice: ["已跳过 3 张不可用的图片"] },
  { sources: { A: ["a-1", "a-2", "a-3"] }, edits: 1, notice: [] },
])("普通多选 3 张拖进 A 库的文件夹：$sources 提示 $notice", async ({ sources, edits, notice }) => {
  const fake = fakeBackend.typed({ backup_status: empty, workspace_directories: directories, edit: [] });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const data: Record<string, string> = {
    [DRAG_IMAGES]: JSON.stringify(["card-1", "card-2", "card-3"]),
    [DRAG_IMAGE_SOURCES]: JSON.stringify(sources),
  };
  fireEvent.drop(folder(), {
    dataTransfer: { types: Object.keys(data), getData: (type: string) => data[type] ?? "" },
  });
  await settle();
  expect(fake.calls("edit")).toHaveLength(edits);
  expect(notices()).toEqual(notice);
});

it("普通多选写入失败时只报告错误", async () => {
  fakeBackend.typed({
    backup_status: empty,
    workspace_directories: directories,
    edit: () => Promise.reject(new Error("drop failed")),
  });
  await loaded(render(<WorkspacePane {...props} scope={inA({ kind: "all" })} />));
  const data: Record<string, string> = {
    [DRAG_IMAGES]: JSON.stringify(["card-1", "card-2"]),
    [DRAG_IMAGE_SOURCES]: JSON.stringify({ A: ["a-1"], B: ["b-1"] }),
  };
  fireEvent.drop(folder(), {
    dataTransfer: { types: Object.keys(data), getData: (type: string) => data[type] ?? "" },
  });
  await settle();
  expect(props.onError).toHaveBeenCalledTimes(1);
  expect(notices()).toEqual([]);
});
