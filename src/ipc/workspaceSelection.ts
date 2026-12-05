import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { invoke } from "./invoke";
import { lib } from "./plugins";

type Position = [row: number, page: number];

/** Build the atomic selection off-screen. A changed query or cancelled gesture
 * drops the partial map before it can reach any editing action. */
export async function workspaceSelection(query: WorkspaceQuery, safeMode: boolean, current: () => boolean) {
  const cards = new Map<string, WorkspaceCard>();
  let start: Position | null = null;
  do {
    if (!current()) return null;
    const frame: ArrayBuffer = await invoke(lib("workspace_selection_chunk"), { query, safeMode, start });
    if (!current()) return null;
    const stream = new Response(frame).body!.pipeThrough(new DecompressionStream("gzip"));
    const [next, leaves]: [Position | null, WorkspaceCard[]] = await new Response(stream).json();
    for (const card of leaves) cards.set(card.id, card);
    start = next;
  } while (start);
  return current() ? cards : null;
}
