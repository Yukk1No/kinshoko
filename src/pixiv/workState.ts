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
  const pages = work.pageCount;
  const collectedPages = animation ? 0 : Math.min(collected?.size ?? 0, pages);
  return {
    animation,
    collectedPages,
    pages,
    allCollected: !animation && work.pagesComplete && collectedPages >= pages,
    bookmarked,
  };
}

/**
 * 一件作品眼下的心形动作（#736），卡片右下角与详情面板的主按钮共用：
 * - `favorite`：没收藏、还有页没收进图库，“收藏”写 pixiv 收藏并收进图库；
 * - `bookmark`：没收藏，但图都收齐了（例如自动订阅收的）或是动图，只在 pixiv 收藏，不走收图，也不问保存目标；
 * - `null`：已在 pixiv 收藏，心形只是状态。
 * 不能写 pixiv 收藏（`canBookmark` 为假）时，图收齐了或是动图就没有动作。
 */
export type HeartAction = "favorite" | "bookmark" | null;

export function heartAction(
  state: Pick<WorkState, "animation" | "allCollected" | "bookmarked">,
  canBookmark: boolean,
): HeartAction {
  if (state.bookmarked) return null;
  if (!state.animation && !state.allCollected) return "favorite";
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
