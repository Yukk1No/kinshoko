import type { PixivWork } from "../bindings/PixivWork";
import type { Received } from "../bindings/Received";

/**
 * 一件作品在“已收”账本里的样子（#956，从后端的 `Received` 投影一次）。只有收进过至少一个图库的作品才有。
 */
export type WorkReceipt = {
  /** 能证实的已收页（pixiv 的页序，从 0 起）；`unverified` 时为空：不知道是哪几页。 */
  pages: ReadonlySet<number>;
  /** 托盘角标按原作页码查图库。旧记录无法对应到单页。 */
  byPage?: ReadonlyMap<number, { names: readonly string[]; removed: number }>;
  /** 还没收的页；`unverified` 时为空。 */
  missing: readonly number[];
  /** 旧版（v4）多页历史记录：只知道收过，不知道收的是哪几页。只给作品级的“已收”，不补收其余页，也不按页跳转。 */
  unverified: boolean;
  /** 收进的图库的名字（还登记着的，离线的也算）。 */
  names: readonly string[];
  /** 收进过、但已从列表移除的图库有几个：名字不知道，只计数。 */
  removed: number;
};

export function workReceipt(row: Received | undefined): WorkReceipt | undefined {
  if (!row?.libraries.length) return undefined;
  const unverified = row.coverage.kind === "unverified";
  const byPage = new Map<number, { names: string[]; removed: number }>();
  const names: string[] = [];
  let removed = 0;
  for (const library of row.libraries) {
    if (library.name === null) removed += 1;
    else names.push(library.name);
    if (unverified) continue;
    for (const page of library.pages) {
      const places = byPage.get(page) ?? { names: [], removed: 0 };
      if (library.name === null) places.removed += 1;
      else places.names.push(library.name);
      byPage.set(page, places);
    }
  }
  return {
    pages: new Set(byPage.keys()),
    byPage,
    missing: row.coverage.kind === "known" ? row.coverage.missing : [],
    unverified,
    names,
    removed,
  };
}

/**
 * 一件 pixiv 作品的两种状态（#730 方案 C）：收进图库（勾形）与 pixiv 收藏（心形）各管各的。自动订阅只收图、不写
 * pixiv 收藏，所以“已收”不代表“已收藏”。
 */
export type WorkState = {
  /** 动图不收进图库。 */
  animation: boolean;
  /** 能证实已收进（任一个）图库的页数；`unverified` 时为 0。 */
  collectedPages: number;
  pages: number;
  /** 每一页都已收进图库。 */
  allCollected: boolean;
  /** 收进过图库（含只知道作品级已收的旧记录）：有“在图库里查看”。 */
  held: boolean;
  /** 只知道作品级已收（见 `WorkReceipt.unverified`）。 */
  unverified: boolean;
  /** 收了几页、还缺几页，且知道缺的是哪几页：可以“补收其余 N 页”。 */
  partial: boolean;
  /** 在 pixiv 收藏着（含这次正在写的改动）。 */
  bookmarked: boolean;
};

export function workState(
  work: PixivWork,
  receipt: WorkReceipt | undefined,
  bookmarked: boolean = work.bookmarked,
): WorkState {
  const animation = work.kind === "animation";
  const pages = work.pageCount;
  const unverified = !animation && !!receipt?.unverified;
  const collectedPages =
    animation || unverified || !receipt ? 0 : Math.max(0, Math.min(pages - receipt.missing.length, receipt.pages.size));
  const allCollected = !animation && !unverified && work.pagesComplete && collectedPages >= pages;
  return {
    animation,
    collectedPages,
    pages,
    allCollected,
    held: !animation && (unverified || collectedPages > 0),
    unverified,
    // 只有知道缺哪几页时才能“补收其余 N 页”；pixiv 没给全各页、账本又说不缺时按“收进图库”收全部。
    partial: !animation && !unverified && collectedPages > 0 && !allCollected && (receipt?.missing.length ?? 0) > 0,
    bookmarked,
  };
}

/** 这一页（pixiv 的页序）能证实已收。 */
export function pageCollected(receipt: WorkReceipt | undefined, sourcePage: number): boolean {
  return !!receipt && !receipt.unverified && receipt.pages.has(sourcePage);
}

/** 托盘只替换角标里的图库信息，整件的收图状态不变。 */
export function pageReceipt(receipt: WorkReceipt | undefined, sourcePage: number): WorkReceipt | undefined {
  if (!receipt || !pageCollected(receipt, sourcePage)) return undefined;
  const places = receipt.byPage?.get(sourcePage);
  return { ...receipt, names: places?.names ?? [], removed: places?.removed ?? 0 };
}

/**
 * 一件作品眼下的心形动作（#736），卡片右下角与详情面板的主按钮共用：
 * - `favorite`：没收藏、还有页没收进图库，“收藏”写 pixiv 收藏并收进图库；
 * - `bookmark`：没收藏，但刚取消过收藏、图已收齐或是动图，只在 pixiv 收藏，不走收图，也不问保存目标；
 * - `null`：已在 pixiv 收藏，心形只是状态。
 * 不能写 pixiv 收藏（`canBookmark` 为假）时，图收齐了或是动图就没有动作。
 */
export type HeartAction = "favorite" | "bookmark" | null;

export function heartAction(
  state: Pick<WorkState, "animation" | "allCollected" | "bookmarked">,
  canBookmark: boolean,
  removed = false,
): HeartAction {
  if (state.bookmarked) return null;
  if (!removed && !state.animation && !state.allCollected) return "favorite";
  return canBookmark ? "bookmark" : null;
}

/**
 * “仅看未收”（#955）里还算未收的作品：不是动图，也还没有全页收齐（一页没收与收了几页的都算）。与卡片上的角标同一个判断。
 */
export function uncollected(state: Pick<WorkState, "animation" | "allCollected">): boolean {
  return !state.animation && !state.allCollected;
}

/** 批量处理的两种意图：“收藏”写 pixiv 收藏并收进图库，“收进图库”只收图。 */
export type BatchMode = "favorite" | "collect";

/** 这件作品在这次批量里要做什么；两样都不用做时跳过。`again`（收到别处）时已收齐的也再收一次。 */
export function batchSteps(mode: BatchMode, state: WorkState, again = false): { bookmark: boolean; collect: boolean } {
  const collect = !state.animation && (again || !state.allCollected);
  return { bookmark: mode === "favorite" && !state.bookmarked, collect };
}

/** 一次批量处理的结果：做成、跳过（本来就做完了或不能收）与没做成的作品。 */
export type BatchOutcome = { mode: BatchMode; done: number; skipped: number; failed: PixivWork[] };
