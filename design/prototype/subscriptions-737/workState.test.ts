import { describe, expect, it } from "vitest";
import { createInitialLibraries, createInitialWorks } from "./data";
import { workPageId } from "./artwork";
import { derivePageModel, deriveSelectionModel, deriveWorkModel, resolveSelectionTargets } from "./workState";

describe("workState 唯一真相源状态机", () => {
  const libs = createInitialLibraries();
  const works = new Map(createInitialWorks().map((w) => [w.id, w]));

  it("覆盖 2×2 四象限与动图状态矩阵", () => {
    const w1 = deriveWorkModel(works.get("W1")!, undefined, libs);
    expect(w1.coverage).toBe("none");
    expect(w1.bookmarked).toBe(false);
    expect(w1.primaryIntent).toBe("favoriteAndCollect");
    expect(w1.primaryLabel).toBe("收藏");
    expect(w1.canCollectOnly).toBe(true);
    expect(w1.canBookmarkOnly).toBe(true);

    const w2 = deriveWorkModel(works.get("W2")!, undefined, libs);
    expect(w2.coverage).toBe("full");
    expect(w2.bookmarked).toBe(false);
    expect(w2.primaryIntent).toBe("bookmarkOnly");
    expect(w2.primaryLabel).toBe("在 pixiv 收藏");
    expect(w2.canCollectOnly).toBe(false);
    expect(w2.canCollectAgain).toBe(true);

    const w3 = deriveWorkModel(works.get("W3")!, undefined, libs);
    expect(w3.coverage).toBe("none");
    expect(w3.bookmarked).toBe(true);
    expect(w3.primaryIntent).toBe("collectOnly");
    expect(w3.primaryLabel).toBe("收进图库");
    expect(w3.cardBottomEndMode).toBe("collectAndHeart");

    const w4 = deriveWorkModel(works.get("W4")!, undefined, libs);
    expect(w4.coverage).toBe("full");
    expect(w4.bookmarked).toBe(true);
    expect(w4.primaryIntent).toBeNull();
    expect(w4.collectedLibraries.map((l) => l.name)).toEqual(["工作参考", "灵感素材"]);
    expect(w4.canCollectAgain).toBe(true);

    const w6 = deriveWorkModel(works.get("W6")!, undefined, libs);
    expect(w6.coverage).toBe("partial");
    expect(w6.collectedCount).toBe(2);
    expect(w6.totalPages).toBe(4);
    expect(w6.missingPages).toEqual([1, 3]);
    expect(w6.primaryIntent).toBe("collectOnly");
    expect(w6.primaryLabel).toBe("补收其余 2 页");

    const w7 = deriveWorkModel(works.get("W7")!, undefined, libs);
    expect(w7.coverage).toBe("unsupported");
    expect(w7.isAnimation).toBe(true);
    expect(w7.primaryIntent).toBe("bookmarkOnly");
    expect(w7.canCollectOnly).toBe(false);
    expect(w7.canBookmarkOnly).toBe(true);
  });

  it("精准区分多页封面整摞与托盘第 1 页（回归 P0-3）", () => {
    const page0Id = workPageId("W5", 0);
    const page1Id = workPageId("W5", 1);

    // 托盘关闭时，w5:p0 代表整摞作品
    const closedTargets = resolveSelectionTargets(new Set([page0Id]), works, null);
    expect(closedTargets).toEqual([{ kind: "work", workId: "W5" }]);
    const closedModel = deriveSelectionModel(closedTargets, works, libs);
    expect(closedModel.mode).toBe("singleWork");

    // 托盘打开时，w5:p0 精准解析为单页（第 1 页，index 0）
    const openTargets = resolveSelectionTargets(new Set([page0Id]), works, "W5");
    expect(openTargets).toEqual([{ kind: "page", workId: "W5", pageIndex: 0 }]);
    const openModel = deriveSelectionModel(openTargets, works, libs);
    expect(openModel.mode).toBe("singleTrayPage");
    if (openModel.mode === "singleTrayPage") {
      expect(openModel.pageIndex).toBe(0);
    }

    // 托盘中同时勾选第 1 页与第 2 页 -> multiPages
    const multiPageTargets = resolveSelectionTargets(new Set([page0Id, page1Id]), works, "W5");
    const multiPageModel = deriveSelectionModel(multiPageTargets, works, libs);
    expect(multiPageModel.mode).toBe("multiPages");
    if (multiPageModel.mode === "multiPages") {
      expect(multiPageModel.pageIndices).toEqual([0, 1]);
      expect(multiPageModel.uncollectedIndices).toEqual([0, 1]);
    }
  });

  it("托盘单页状态按页独立计算", () => {
    const w6 = works.get("W6")!;
    const p0 = derivePageModel(w6, 0, undefined, libs);
    const p1 = derivePageModel(w6, 1, undefined, libs);
    expect(p0.isPageCollected).toBe(true);
    expect(p0.canCollectThisPageAgain).toBe(true);
    expect(p1.isPageCollected).toBe(false);
    expect(p1.canCollectThisPage).toBe(true);
  });
});
