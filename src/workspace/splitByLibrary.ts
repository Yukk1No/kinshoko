import type { BrowserCard } from "../wall/Wall";

/** 选择里只在这一个图库的图。`ids` 是留下它们时的新选择（整摞的仍是那一摞）。 */
export type LibraryShare = { libraryId: string; libraryName: string; cards: BrowserCard[]; ids: string[] };

/**
 * 把跨图库的选择按图库分开，图库按第一次出现的顺序排。一格的图都只在同一个图库时才算进那个图库；
 * 几个图库都有的算进 `several`：留下它们仍然定不下整理哪个图库。
 */
export function splitByLibrary(picked: readonly { id: string; cards: readonly BrowserCard[] }[]): {
  shares: LibraryShare[];
  several: number;
} {
  const shares = new Map<string, LibraryShare>();
  let several = 0;
  for (const { id, cards } of picked) {
    const sources = cards.map((card) => (card.sources?.length === 1 ? card.sources[0] : null));
    const first = sources[0];
    if (!first || sources.some((source) => source?.libraryId !== first.libraryId)) {
      several += cards.length;
      continue;
    }
    const share = shares.get(first.libraryId) ?? {
      libraryId: first.libraryId,
      libraryName: first.libraryName,
      cards: [],
      ids: [],
    };
    share.cards.push(...cards);
    share.ids.push(id);
    shares.set(first.libraryId, share);
  }
  return { shares: [...shares.values()], several };
}
