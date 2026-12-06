import { expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import legacy from "./workspaceSelection.legacy.json";
import { selectionFrame, workspaceCard } from "../test/workspacePage";
import { workspaceSelection } from "./workspaceSelection";
import { workspaceSelectionActionChunk } from "./workspace";

it("returns the permitted action page and propagates a rejected command after a channel delivery", async () => {
  const page = { targets: [{ contentId: "c", libraryId: "l", imageId: "i" }], next: "next", skipped: 1 };
  fakeBackend.typed({
    workspace_selection_action_chunk: ({ handle, safeMode, cursor, limit, onChunk }) => {
      expect([handle, safeMode, limit]).toEqual(["handle", true, 8]);
      onChunk.onmessage(page);
      if (cursor) throw new Error("expired");
      return null;
    },
  });
  await expect(workspaceSelectionActionChunk("handle", true, null, 8)).resolves.toEqual(page);
  await expect(workspaceSelectionActionChunk("handle", true, page.next, 8)).rejects.toThrow("expired");
});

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

async function cursorFrame(id: string, next: [number, number] | null) {
  const gzip = await selectionFrame([workspaceCard({ id, width: 2, height: 3 })], next);
  if (!next) return gzip;
  const prefix = new TextEncoder().encode(JSON.stringify(next) + "\n");
  const frame = new Uint8Array(prefix.length + gzip.byteLength);
  frame.set(prefix);
  frame.set(new Uint8Array(gzip), prefix.length);
  return frame.buffer;
}

it("starts only the next authorized chunk during decoding and keeps all members in wall order", async () => {
  const frames = await Promise.all([
    cursorFrame("cover", [0, 1]),
    cursorFrame("page", [1, 0]),
    cursorFrame("last", null),
  ]);
  const starts: unknown[] = [];
  fakeBackend.typed({
    workspace_selection_chunk: ({ start, leadingCursor, query: requestedQuery, safeMode }) => {
      expect(leadingCursor).toBe(true);
      expect(requestedQuery).toEqual(query);
      expect(safeMode).toBe(true);
      starts.push(start);
      return frames[starts.length - 1];
    },
  });
  const pause = Promise.withResolvers<void>();
  const read = Response.prototype.json;
  const decoder = vi.spyOn(Response.prototype, "json").mockImplementationOnce(async function (this: Response) {
    await pause.promise;
    return read.call(this);
  });
  const selection = workspaceSelection(query, true, () => true);
  try {
    await vi.waitFor(() => expect(starts).toEqual([null, [0, 1]]));
  } finally {
    pause.resolve();
    await Promise.allSettled([selection]);
    decoder.mockRestore();
  }
  expect([...(await selection)!.keys()]).toEqual(["cover", "page", "last"]);
  expect(starts).toEqual([null, [0, 1], [1, 0]]);
});

it("discards the prepared chunk when the selection changes during lookahead", async () => {
  const first = await cursorFrame("cover", [0, 1]);
  const ahead = await cursorFrame("page", [1, 0]);
  let current = true;
  const backend = fakeBackend.typed({
    workspace_selection_chunk: ({ start }) => {
      if (start === null) return first;
      current = false;
      return ahead;
    },
  });
  expect(await workspaceSelection(query, true, () => current)).toBeNull();
  expect(backend.calls("workspace_selection_chunk").map((call) => call.args.start)).toEqual([null, [0, 1]]);
});

it("propagates an expired continuation without publishing the previous chunk", async () => {
  const first = await cursorFrame("cover", [0, 1]);
  fakeBackend.typed({
    workspace_selection_chunk: ({ start }) => (start === null ? first : Promise.reject({ code: "cursorExpired" })),
  });
  await expect(workspaceSelection(query, true, () => true)).rejects.toMatchObject({ code: "cursorExpired" });
});

it("rejects a leading position that disagrees with the compressed cursor", async () => {
  const first = new Uint8Array(await cursorFrame("cover", [0, 1]));
  first.set(new TextEncoder().encode("[1,0]\n"));
  const last = await cursorFrame("last", null);
  fakeBackend.typed({ workspace_selection_chunk: ({ start }) => (start === null ? first.buffer : last) });
  await expect(workspaceSelection(query, false, () => true)).rejects.toMatchObject({ code: "invalidCursor" });
});

it("reads an empty frame from the pre-compact backend", async () => {
  fakeBackend.typed({ workspace_selection_chunk: () => legacyBytes("empty") });
  expect(await workspaceSelection(query, true, () => true)).toEqual(new Map());
});

it("keeps the complete ordered selection across two pre-compact backend frames", async () => {
  const starts: unknown[] = [];
  fakeBackend.typed({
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
  fakeBackend.typed({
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
  fakeBackend.typed({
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
