import { expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { FrozenSelection } from "./frozenSelection";
import type { SelectionSummary } from "../bindings/SelectionSummary";

const summary: SelectionSummary = {
  handle: "one",
  revision: "r",
  count: 100_000,
  libraries: [],
  soleLibrary: null,
  hiddenBySafeMode: 0,
  stackedPages: 0,
  multiSourceCount: 0,
};
const query = {
  cursor: "next",
  scope: { kind: "all" as const },
  conditions: { conditions: [] },
  knownPlaceholders: [],
  limit: 500,
  stackSets: false,
};

it("publishes the server count with only loaded membership and releases a superseded freeze", async () => {
  const first = Promise.withResolvers<SelectionSummary>();
  const release = vi.fn(() => null);
  let calls = 0;
  fakeBackend.typed({
    workspace_selection_freeze: () => (++calls === 1 ? first.promise : summary),
    workspace_selection_release: release,
  });
  const selection = new FrozenSelection();
  const old = selection.freeze(
    query,
    false,
    () => ["a"],
    () => true,
  );
  await selection.freeze(
    query,
    false,
    () => ["b"],
    () => true,
  );
  first.resolve({ ...summary, handle: "old" });
  await old;
  expect(selection.snapshot()?.summary.count).toBe(100_000);
  expect(selection.snapshot()?.members).toEqual(new Set(["b"]));
  expect(release).toHaveBeenCalledWith(expect.objectContaining({ handle: "old" }));
});
