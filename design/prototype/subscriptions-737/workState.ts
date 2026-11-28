import type { BrowserCard } from "../../../src/wall/Wall";
import { parseWorkPageId } from "./artwork";
import type { ProtoLibrary, ProtoWork, SelectionTarget, WorkBusy } from "./types";

export type WorkCoverage = "none" | "partial" | "full" | "unsupported";
export type PrimaryIntent = "favoriteAndCollect" | "bookmarkOnly" | "collectOnly" | null;

export type CollectedLibrarySummary = {
  id: string;
  name: string;
  pages: number[];
};

export type WorkActionModel = {
  workId: string;
  coverage: WorkCoverage;
  collectedPages: ReadonlySet<number>;
  collectedCount: number;
  totalPages: number;
  missingPages: number[];
  missingCount: number;
  collectedLibraries: CollectedLibrarySummary[];
  bookmarked: boolean;
  isMultiPage: boolean;
  isAnimation: boolean;
  primaryIntent: PrimaryIntent;
  primaryLabel: string;
  cardBottomEndMode: "none" | "heartOnly" | "collectAndHeart";
  cardTooltip: string;
  canCollectOnly: boolean;
  canBookmarkOnly: boolean;
  canUnbookmark: boolean;
  canCollectAgain: boolean;
  canCollectElsewhere: boolean;
  canViewInLibrary: boolean;
  busyBookmark: boolean;
  busyUnbookmark: boolean;
  busyCollect: boolean;
  busyAny: boolean;
};

export type PageActionModel = {
  workId: string;
  pageIndex: number;
  totalPages: number;
  isPageCollected: boolean;
  pageLibraries: { id: string; name: string }[];
  canCollectThisPage: boolean;
  canCollectThisPageAgain: boolean;
  canViewInLibrary: boolean;
  busyCollect: boolean;
};

export type SelectionModel =
  | { mode: "empty" }
  | { mode: "singleWork"; work: ProtoWork }
  | { mode: "singleTrayPage"; work: ProtoWork; pageIndex: number }
  | {
      mode: "multiPages";
      work: ProtoWork;
      pageIndices: number[];
      uncollectedIndices: number[];
      allAlreadyCollected: boolean;
    }
  | {
      mode: "multiWorks";
      works: ProtoWork[];
      collectedCount: number;
      bookmarkedCount: number;
      animationCount: number;
      actionableForFavorite: number;
      actionableForCollect: number;
    };

export function deriveWorkModel(
  work: ProtoWork,
  busy: WorkBusy | undefined,
  libraries: readonly ProtoLibrary[],
): WorkActionModel {
  const isAnimation = work.kind === "animation";
  const totalPages = work.pages.length;
  const isMultiPage = !isAnimation && totalPages > 1;

  const collectedPagesSet = new Set<number>();
  const collectedLibraries: CollectedLibrarySummary[] = [];

  for (const [libId, pageList] of Object.entries(work.collectedByLibrary)) {
    const uniquePages = [...new Set(pageList)].filter((p) => p >= 0 && p < totalPages).sort((a, b) => a - b);
    if (uniquePages.length === 0) continue;
    for (const p of uniquePages) collectedPagesSet.add(p);
    const libName = libraries.find((l) => l.id === libId)?.name ?? libId;
    collectedLibraries.push({ id: libId, name: libName, pages: uniquePages });
  }

  const collectedCount = isAnimation ? 0 : collectedPagesSet.size;
  const missingPages: number[] = [];
  if (!isAnimation) {
    for (let i = 0; i < totalPages; i++) {
      if (!collectedPagesSet.has(i)) missingPages.push(i);
    }
  }
  const missingCount = missingPages.length;

  const coverage: WorkCoverage = isAnimation
    ? "unsupported"
    : collectedCount === 0
      ? "none"
      : collectedCount >= totalPages
        ? "full"
        : "partial";

  const bookmarked = work.bookmarked;

  let primaryIntent: PrimaryIntent = null;
  if (!bookmarked) {
    primaryIntent = coverage === "full" || coverage === "unsupported" ? "bookmarkOnly" : "favoriteAndCollect";
  } else if (coverage === "none" || coverage === "partial") {
    primaryIntent = "collectOnly";
  }

  let primaryLabel = "";
  if (primaryIntent === "favoriteAndCollect") {
    primaryLabel = coverage === "partial" ? `补收其余 ${missingCount} 页并收藏` : "收藏";
  } else if (primaryIntent === "bookmarkOnly") {
    primaryLabel = "在 pixiv 收藏";
  } else if (primaryIntent === "collectOnly") {
    primaryLabel = coverage === "partial" ? `补收其余 ${missingCount} 页` : "收进图库";
  }

  const cardBottomEndMode: WorkActionModel["cardBottomEndMode"] =
    !bookmarked
      ? "heartOnly"
      : coverage === "none" || coverage === "partial"
        ? "collectAndHeart"
        : "heartOnly";

  let cardTooltip = "";
  if (!bookmarked) {
    if (isAnimation) cardTooltip = "在 pixiv 收藏";
    else if (coverage === "full") cardTooltip = "在 pixiv 收藏";
    else if (coverage === "partial") cardTooltip = `收藏并补收其余 ${missingCount} 页`;
    else if (isMultiPage) cardTooltip = `收藏并收进全部 ${totalPages} 页`;
    else cardTooltip = "收藏";
  } else {
    cardTooltip = "取消 pixiv 收藏";
  }

  const busyBookmark = !!busy?.bookmark;
  const busyUnbookmark = !!busy?.unbookmark;
  const busyCollect = !!busy?.collect;
  const busyAny = busyBookmark || busyUnbookmark || busyCollect;

  return {
    workId: work.id,
    coverage,
    collectedPages: collectedPagesSet,
    collectedCount,
    totalPages,
    missingPages,
    missingCount,
    collectedLibraries,
    bookmarked,
    isMultiPage,
    isAnimation,
    primaryIntent,
    primaryLabel,
    cardBottomEndMode,
    cardTooltip,
    canCollectOnly: !isAnimation && missingCount > 0,
    canBookmarkOnly: !bookmarked,
    canUnbookmark: bookmarked,
    canCollectAgain: !isAnimation && collectedCount > 0,
    canCollectElsewhere: !isAnimation,
    canViewInLibrary: !isAnimation && collectedLibraries.length > 0,
    busyBookmark,
    busyUnbookmark,
    busyCollect,
    busyAny,
  };
}

export function derivePageModel(
  work: ProtoWork,
  pageIndex: number,
  busy: WorkBusy | undefined,
  libraries: readonly ProtoLibrary[],
): PageActionModel {
  const isAnimation = work.kind === "animation";
  const pageLibraries: { id: string; name: string }[] = [];
  if (!isAnimation) {
    for (const [libId, pageList] of Object.entries(work.collectedByLibrary)) {
      if (pageList.includes(pageIndex)) {
        pageLibraries.push({ id: libId, name: libraries.find((l) => l.id === libId)?.name ?? libId });
      }
    }
  }
  const isPageCollected = pageLibraries.length > 0;
  return {
    workId: work.id,
    pageIndex,
    totalPages: work.pages.length,
    isPageCollected,
    pageLibraries,
    canCollectThisPage: !isAnimation && !isPageCollected,
    canCollectThisPageAgain: !isAnimation && isPageCollected,
    canViewInLibrary: pageLibraries.length > 0,
    busyCollect: !!busy?.collect,
  };
}

/**
 * 精准区分「封面整摞」与「托盘内第 1 页」（根治 PR #809 P0-3）。
 * 只有当 `openTrayWorkId === workId` 时，页 0 才作为单页；否则多页作品的页 0 代表整摞作品。
 */
export function resolveSelectionTargets(
  selectedIds: ReadonlySet<string>,
  works: ReadonlyMap<string, ProtoWork>,
  openTrayWorkId: string | null,
  _cards?: readonly BrowserCard[],
): SelectionTarget[] {
  const targets: SelectionTarget[] = [];
  const seenWorks = new Set<string>();

  for (const id of selectedIds) {
    const parsed = parseWorkPageId(id);
    const workId = parsed?.workId ?? id;
    const pageIndex = parsed?.pageIndex ?? 0;
    const work = works.get(workId);
    if (!work) continue;

    if (openTrayWorkId === workId && work.pages.length > 1) {
      targets.push({ kind: "page", workId, pageIndex });
    } else if (!seenWorks.has(workId)) {
      seenWorks.add(workId);
      targets.push({ kind: "work", workId });
    }
  }
  return targets;
}

export function deriveSelectionModel(
  targets: readonly SelectionTarget[],
  works: ReadonlyMap<string, ProtoWork>,
  libraries: readonly ProtoLibrary[],
): SelectionModel {
  if (targets.length === 0) return { mode: "empty" };
  if (targets.length === 1) {
    const t = targets[0]!;
    const work = works.get(t.workId);
    if (!work) return { mode: "empty" };
    return t.kind === "page"
      ? { mode: "singleTrayPage", work, pageIndex: t.pageIndex }
      : { mode: "singleWork", work };
  }

  const allTrayPages = targets.every((t): t is { kind: "page"; workId: string; pageIndex: number } => t.kind === "page");
  if (allTrayPages) {
    const work = works.get(targets[0]!.workId);
    if (work && targets.every((t) => t.workId === work.id)) {
      const pageIndices = [...new Set(targets.map((t) => t.pageIndex))].sort((a, b) => a - b);
      const model = deriveWorkModel(work, undefined, libraries);
      const uncollectedIndices = pageIndices.filter((idx) => !model.collectedPages.has(idx));
      return {
        mode: "multiPages",
        work,
        pageIndices,
        uncollectedIndices,
        allAlreadyCollected: uncollectedIndices.length === 0,
      };
    }
  }

  const uniqueWorks: ProtoWork[] = [];
  const seen = new Set<string>();
  for (const t of targets) {
    if (seen.has(t.workId)) continue;
    seen.add(t.workId);
    const w = works.get(t.workId);
    if (w) uniqueWorks.push(w);
  }
  if (uniqueWorks.length === 0) return { mode: "empty" };
  if (uniqueWorks.length === 1) return { mode: "singleWork", work: uniqueWorks[0]! };

  let collectedCount = 0;
  let bookmarkedCount = 0;
  let animationCount = 0;
  let actionableForFavorite = 0;
  let actionableForCollect = 0;

  for (const w of uniqueWorks) {
    const m = deriveWorkModel(w, undefined, libraries);
    if (m.isAnimation) animationCount += 1;
    if (m.coverage === "full") collectedCount += 1;
    if (m.bookmarked) bookmarkedCount += 1;
    if (m.primaryIntent === "favoriteAndCollect" || m.primaryIntent === "bookmarkOnly" || m.primaryIntent === "collectOnly") {
      actionableForFavorite += 1;
    }
    if (m.canCollectOnly) actionableForCollect += 1;
  }

  return {
    mode: "multiWorks",
    works: uniqueWorks,
    collectedCount,
    bookmarkedCount,
    animationCount,
    actionableForFavorite,
    actionableForCollect,
  };
}
