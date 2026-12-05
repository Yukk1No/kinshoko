import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { invoke } from "./invoke";
import { lib } from "./plugins";

type Position = [row: number, page: number];
type Library = [libraryId: string, libraryName: string];
type Single = [id: string, width: number, height: number, adult: boolean, library: number, imageId: string];
type Frame = [next: Position | null, libraries: Library[], leaves: (WorkspaceCard | Single)[]];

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

/** Build the atomic selection off-screen. A changed query or cancelled gesture
 * drops the partial map before it can reach any editing action. */
export async function workspaceSelection(query: WorkspaceQuery, safeMode: boolean, current: () => boolean) {
  const cards = new Map<string, WorkspaceCard>();
  let start: Position | null = null;
  do {
    if (!current()) return null;
    const frame: ArrayBuffer = await invoke(lib("workspace_selection_chunk"), {
      query,
      safeMode,
      start,
      compact: true,
    });
    if (!current()) return null;
    const stream = new Response(frame).body!.pipeThrough(new DecompressionStream("gzip"));
    const [next, libraries, leaves]: Frame = await new Response(stream).json();
    for (const row of leaves) {
      const card = selectionCard(row, libraries);
      cards.set(card.id, card);
    }
    start = next;
  } while (start);
  return current() ? cards : null;
}
