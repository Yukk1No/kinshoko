import { expect, it } from "vitest";
import { fakeBackend } from "../test/backend";
import { selectionFrame, workspaceCard } from "../test/workspacePage";
import { workspaceSelection } from "./workspaceSelection";

it("restores ordered identities and complete provenance from compact and exceptional leaves", async () => {
  const ordinary = {
    ...workspaceCard({ id: "bytes", width: 23, height: 41, adult: true }),
    imageId: "source-row",
    sources: [
      {
        libraryId: "L1",
        libraryName: "Artists",
        imageId: "source-row",
        unavailable: null,
        matches: true,
        deleted: false,
      },
    ],
  };
  const shared = workspaceCard({ id: "shared", width: 7, height: 9 }, "L2");
  shared.sources.push({ ...ordinary.sources[0], matches: false, deleted: true });
  fakeBackend({
    workspace_selection_chunk: async ({ compact }) => {
      expect(compact).toBe(true);
      const frame = [null, [["L1", "Artists"]], [["bytes", 23, 41, true, 0, "source-row"], shared]];
      const stream = new Response(JSON.stringify(frame)).body!.pipeThrough(new CompressionStream("gzip"));
      return new Response(stream).arrayBuffer();
    },
  });
  const selected = await workspaceSelection(
    {
      scope: { kind: "all" },
      conditions: { conditions: [] },
      cursor: "q:1",
      limit: 4096,
      knownPlaceholders: [],
      stackSets: true,
    },
    true,
    () => true,
  );
  expect([...selected!.values()]).toEqual([ordinary, shared]);
});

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
