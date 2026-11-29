import type { PixivWork } from "../bindings/PixivWork";

/**
 * 一件 pixiv 作品的两种状态（#730 方案 C）：收进图库（勾形）与 pixiv 收藏（心形）各管各的。自动订阅只收图、不写
 * pixiv 收藏，所以“已收”不代表“已收藏”。
 */
export type WorkState = {
  /** 动图不收进图库。 */
  animation: boolean;
  /** 已收进（任一个）图库的页数。 */
  collectedPages: number;
  pages: number;
  /** 每一页都已收进图库。 */
  allCollected: boolean;
  /** 在 pixiv 收藏着（含这次正在写的改动）。 */
  bookmarked: boolean;
};

export function workState(
  work: PixivWork,
  collected: ReadonlySet<number> | undefined,
  bookmarked: boolean = work.bookmarked,
): WorkState {
  const animation = work.kind === "animation";
  const pages = work.pages.length;
  const collectedPages = animation ? 0 : Math.min(collected?.size ?? 0, pages);
  return { animation, collectedPages, pages, allCollected: !animation && collectedPages >= pages, bookmarked };
}

/** 批量处理的两种意图：“收藏”写 pixiv 收藏并收进图库，“收进图库”只收图。 */
export type BatchMode = "favorite" | "collect";

/** 这件作品在这次批量里要做什么；两样都不用做时跳过。 */
export function batchSteps(mode: BatchMode, state: WorkState): { bookmark: boolean; collect: boolean } {
  const collect = !state.animation && !state.allCollected;
  return { bookmark: mode === "favorite" && !state.bookmarked, collect };
}

/** 一次批量处理的结果：做成、跳过（本来就做完了或不能收）与没做成的作品。 */
export type BatchOutcome = { mode: BatchMode; done: number; skipped: number; failed: PixivWork[] };
