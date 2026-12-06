import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { commandFailure } from "./commandError";
import { invoke } from "./invoke";
import { lib } from "./plugins";

type Position = [row: number, page: number];
type Library = [libraryId: string, libraryName: string];
type Single = [id: string, width: number, height: number, adult: boolean, library: number, imageId: string];
type Frame =
  | [next: Position | null, leaves: WorkspaceCard[]]
  | [next: Position | null, libraries: Library[], leaves: (WorkspaceCard | Single)[]];

function selectionCard(row: WorkspaceCard | Single, libraries: Library[]): WorkspaceCard {
  if (!Array.isArray(row)) return row;
  const [id, width, height, adult, library, imageId] = row;
  const [libraryId, libraryName] = libraries[library];
  return {
    id,
    width,
    height,
    adult,
    libraryId,
    imageId,
    sources: [{ libraryId, libraryName, imageId, matches: true, deleted: false, unavailable: null }],
  };
}

async function appendCards(gzip: Uint8Array<ArrayBuffer>, cards: Map<string, WorkspaceCard>) {
  const stream = new Response(gzip).body!.pipeThrough(new DecompressionStream("gzip"));
  const payload: Frame = await new Response(stream).json();
  if (payload.length === 2) {
    for (const card of payload[1]) cards.set(card.id, card);
  } else {
    const [, libraries, leaves] = payload;
    for (const row of leaves) {
      const card = selectionCard(row, libraries);
      cards.set(card.id, card);
    }
  }
  return payload[0];
}

/** Build the atomic selection off-screen. A changed query or cancelled gesture
 * drops the partial map before it can reach any editing action. */
export async function workspaceSelection(query: WorkspaceQuery, safeMode: boolean, current: () => boolean) {
  const cards = new Map<string, WorkspaceCard>();
  const fetchChunk = (start: Position | null) =>
    invoke<ArrayBuffer>(lib("workspace_selection_chunk"), {
      query,
      safeMode,
      start,
      compact: true,
      leadingCursor: true,
    });
  if (!current()) return null;
  let frame = await fetchChunk(null);
  while (current()) {
    const bytes = new Uint8Array(frame);
    if (bytes[0] === 0x5b) {
      // '[' starts the optional JSON continuation line.
      const end = bytes.indexOf(0x0a);
      if (end === -1) throw commandFailure({ code: "invalidCursor" });
      const next: Position = JSON.parse(new TextDecoder().decode(bytes.subarray(0, end)));
      const [confirmed, ahead] = await Promise.all([appendCards(bytes.subarray(end + 1), cards), fetchChunk(next)]);
      if (!confirmed || next[0] !== confirmed[0] || next[1] !== confirmed[1]) {
        throw commandFailure({ code: "invalidCursor" });
      }
      frame = ahead;
      continue;
    }
    // Final frames and both older backends have the cursor inside the gzip.
    const next = await appendCards(bytes, cards);
    if (!current()) return null;
    if (!next) return cards;
    frame = await fetchChunk(next);
  }
  return null;
}
