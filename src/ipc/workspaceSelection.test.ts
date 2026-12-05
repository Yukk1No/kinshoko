import { expect, it } from "vitest";
import { fakeBackend } from "../test/backend";
import { selectionFrame, workspaceCard } from "../test/workspacePage";
import { workspaceSelection } from "./workspaceSelection";

it("reads every selection chunk in order and stops fetching a superseded query", async () => {
  const card = (id: string) => workspaceCard({ id, width: 1, height: 1 });
  const query = {
    scope: { kind: "all" as const },
    conditions: { conditions: [] },
    cursor: "query:500",
    limit: 500,
    knownPlaceholders: [],
    stackSets: true,
  };
  let current = true;
  let cancelDuringRead = false;
  const calls: unknown[] = [];
  fakeBackend({
    workspace_selection_chunk: async ({ start }) => {
      calls.push(start);
      if (cancelDuringRead) current = false;
      return selectionFrame([card(start === null ? "a" : "b")], start === null ? [1, 0] : null);
    },
  });
  expect([...(await workspaceSelection(query, false, () => current))!.keys()]).toEqual(["a", "b"]);
  expect(calls).toEqual([null, [1, 0]]);
  calls.length = 0;
  cancelDuringRead = true;
  expect(await workspaceSelection(query, false, () => current)).toBeNull();
  expect(calls).toEqual([null]);
});
