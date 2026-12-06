import type { SelectionCursor } from "../bindings/SelectionCursor";
import type { WorkspaceSourceTarget } from "../bindings/WorkspaceSourceTarget";
import type { FrozenView } from "./frozenSelection";
import { workspaceSelectionActionChunk } from "../ipc/workspace";

export const ACTION_CHUNK_SIZE = 512;

export async function consumeSelection(
  handle: string,
  safe: boolean,
  current: () => boolean,
  consume: (targets: WorkspaceSourceTarget[]) => Promise<void>,
  libraryId?: string,
) {
  let cursor: SelectionCursor | null = null;
  let skipped = 0;
  do {
    if (!current()) break;
    const page = await workspaceSelectionActionChunk(handle, safe, cursor, ACTION_CHUNK_SIZE, libraryId);
    if (!current()) break;
    skipped += page.skipped;
    if (page.targets.length) await consume(page.targets);
    cursor = page.next;
  } while (cursor !== null);
  return skipped;
}

export const shownSource = (card: { id: string; libraryId: string; imageId: string }) => ({
  contentId: card.id,
  libraryId: card.libraryId,
  imageId: card.imageId,
});

export const fromStart = (view: FrozenView) => ({ ...view.query, cursor: null, knownPlaceholders: [] });
