import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { workspaceCard } from "../test/workspacePage";
import { frozenFixture } from "../workspace/frozenSelection.fixtures";
import { FrozenSelection } from "../workspace/frozenSelection";
import { api, Harness } from "./useWallActions.fixtures";

const query = {
  scope: { kind: "all" as const },
  conditions: { conditions: [] },
  cursor: null,
  knownPlaceholders: [],
  limit: 500,
  stackSets: false,
};

it("pins the first twenty online targets with exactly one request", async () => {
  const cards = Array.from({ length: 40 }, (_, n) => workspaceCard({ id: String(n), width: 1, height: 1 }));
  cards[0].sources[0].unavailable = { code: "unknownImage" };
  const backend = fakeBackend.typed({ ...frozenFixture(() => cards), pin_reference: null });
  const owner = new FrozenSelection();
  await owner.freeze(
    query,
    false,
    () => ["0", "1"],
    () => true,
  );
  render(<Harness frozen={owner} />);
  act(() => api.pin([], { x: 0, y: 0 }));
  await waitFor(() => expect(backend.calls("pin_reference")).toHaveLength(20));
  expect(backend.calls("workspace_selection_action_chunk")).toMatchObject([{ args: { cursor: null, limit: 21 } }]);
  expect(backend.calls("pin_reference").map((c) => c.args.imageId)).toEqual(cards.slice(1, 21).map((c) => c.id));
});

it("starts a new group before pinning the frozen selection", async () => {
  const cards = ["A", "B"].map((id) => workspaceCard({ id, width: 1, height: 1 }));
  const backend = fakeBackend.typed({ ...frozenFixture(() => cards), new_reference_desk: null, pin_reference: null });
  const owner = new FrozenSelection();
  await owner.freeze(
    query,
    false,
    () => ["A", "B"],
    () => true,
  );
  render(<Harness frozen={owner} />);
  act(() => api.newGroup([], { x: 0, y: 0 }));
  await waitFor(() => expect(backend.calls("pin_reference")).toHaveLength(2));
  const order = backend.calls().map((c) => c.command);
  expect(order.indexOf("new_reference_desk")).toBeLessThan(order.indexOf("pin_reference"));
});

it("reconfirms only stale libraries and sends their compact delete tokens", async () => {
  const cards = ["A", "B"].map((id) => workspaceCard({ id, width: 1, height: 1 }, id));
  const preview = (libraryId: string, token: string) => ({
    libraryId,
    token,
    sampleIds: [libraryId],
    count: 1,
    groups: [],
    error: null,
  });
  const backend = fakeBackend.typed({
    ...frozenFixture(() => cards),
    workspace_selection_delete_preview: ({ libraries }) =>
      libraries ? [preview("B", "fresh")] : [preview("A", "a"), preview("B", "old")],
    workspace_selection_delete: ({ tokens }) =>
      tokens.length === 2 ? [{ libraryId: "B", error: { code: "deletePreviewStale" } }] : [],
  });
  const owner = new FrozenSelection();
  await owner.freeze(
    query,
    false,
    () => [],
    () => true,
  );
  const done = vi.fn();
  render(<Harness frozen={owner} onChanged={done} />);
  act(() => api.purge([]));
  const confirm = await screen.findByRole("button", { name: "永久删除 2 张" });
  await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
  fireEvent.click(confirm);
  await waitFor(() => expect(backend.calls("workspace_selection_delete_preview")).toHaveLength(2));
  await screen.findByRole("button", { name: "永久删除 1 张" });
  const images = screen.getByRole("alertdialog").querySelectorAll("img");
  expect(images).toHaveLength(1);
  expect(images[0].src).toContain("B/B/");
  fireEvent.click(confirm);
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(backend.calls("workspace_selection_delete").map((c) => c.args.tokens)).toEqual([
    [
      { libraryId: "A", token: "a" },
      { libraryId: "B", token: "old" },
    ],
    [{ libraryId: "B", token: "fresh" }],
  ]);
  expect(backend.calls("workspace_selection_action_chunk")).toHaveLength(0);
});
