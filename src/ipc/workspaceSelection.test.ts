import { expect, it } from "vitest";
import { fakeBackend } from "../test/backend";
import legacy from "./workspaceSelection.legacy.json";
import { selectionFrame, workspaceCard } from "../test/workspacePage";
import { workspaceSelection } from "./workspaceSelection";

const query = {
  scope: { kind: "all" as const },
  conditions: { conditions: [] },
  cursor: "query:500",
  limit: 500,
  knownPlaceholders: [],
  stackSets: true,
};

// Gzip bytes produced by SelectionChunk::encode() before compact frames existed.
function legacyBytes(frame: keyof typeof legacy) {
  return Uint8Array.from(atob(legacy[frame]), (character) => character.charCodeAt(0)).buffer;
}

it("reads an empty frame from the pre-compact backend", async () => {
  fakeBackend({ workspace_selection_chunk: () => legacyBytes("empty") });
  expect(await workspaceSelection(query, true, () => true)).toEqual(new Map());
});

it("keeps the complete ordered selection across two pre-compact backend frames", async () => {
  const starts: unknown[] = [];
  fakeBackend({
    workspace_selection_chunk: ({ start }) => {
      starts.push(start);
      return legacyBytes(start === null ? "first" : "last");
    },
  });
  const leaf = (id: string, libraryId: string, width: number, adult: boolean) => {
    const card = workspaceCard({ id, width, height: 27, adult }, libraryId);
    card.imageId = `source-${id}`;
    card.sources[0].imageId = card.imageId;
    card.sources[0].libraryName = `Library ${libraryId}`;
    return card;
  };
  const cover = leaf("cover", "L1", 13, false);
  const shared = leaf("shared", "L2", 31, true);
  shared.sources.push({ ...cover.sources[0], imageId: "source-other", matches: false, deleted: true });
  const selected = await workspaceSelection(query, false, () => true);
  expect(starts).toEqual([null, [2, 1]]);
  expect([...selected!.entries()]).toEqual([
    ["cover", cover],
    ["shared", shared],
    ["last", leaf("last", "L2", 19, false)],
  ]);
});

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
