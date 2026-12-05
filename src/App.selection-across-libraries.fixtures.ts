import type { WorkspaceCard } from "./bindings/WorkspaceCard";

export function review(cards: WorkspaceCard[], selectedIds?: string[]) {
  if (!selectedIds) return cards;
  const wanted = new Set(selectedIds);
  return cards.flatMap((card) => card.set?.pages ?? [card]).filter((card) => wanted.has(card.id));
}

const source = (libraryId: string, imageId: string) => ({
  libraryId,
  libraryName: libraryId,
  imageId,
  matches: true,
  unavailable: null,
  deleted: false,
});
/** 每张卡片的来源；第一份是卡片显示的那份。 */
export const sources: Record<string, ReturnType<typeof source>[]> = {
  a: [source("L1", "a")],
  b: [source("L1", "b")],
  x: [source("L2", "x")],
  m: [source("L1", "m"), source("L2", "m2")],
};
