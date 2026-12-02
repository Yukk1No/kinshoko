import { describe, expect, it } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import { batchSteps, workState } from "./workState";

const page = { sourcePage: 0, preview: "p", large: "l", original: "o" };
const work = (extra: Partial<PixivWork> = {}): PixivWork => ({
  id: "1",
  kind: "illustration",
  title: "作品",
  artist: { userId: "9", name: "画师" },
  tags: [],
  explicit: false,
  width: 10,
  height: 10,
  pageCount: 2,
  pagesComplete: true,
  pages: [page, { ...page, sourcePage: 1 }],
  postedAt: 0,
  bookmarked: false,
  followed: false,
  pageUrl: "",
  ...extra,
});

describe("作品的两种状态（#730 方案 C）", () => {
  it("已收与 pixiv 收藏各管各的：自动订阅收齐了，仍是没收藏", () => {
    const state = workState(work(), new Set([0, 1]));
    expect(state).toMatchObject({ collectedPages: 2, allCollected: true, bookmarked: false });
    expect(workState(work(), new Set([1])).allCollected).toBe(false);
    expect(workState(work({ kind: "animation" }), new Set([0])).collectedPages).toBe(0);
  });

  it("批量“收藏”补上缺的那一样，“收进图库”只收图；两样都齐了就跳过", () => {
    const none = workState(work(), undefined);
    expect(batchSteps("favorite", none)).toEqual({ bookmark: true, collect: true });
    expect(batchSteps("collect", none)).toEqual({ bookmark: false, collect: true });
    const collected = workState(work(), new Set([0, 1]));
    expect(batchSteps("favorite", collected)).toEqual({ bookmark: true, collect: false });
    expect(batchSteps("collect", collected)).toEqual({ bookmark: false, collect: false });
    const done = workState(work({ bookmarked: true }), new Set([0, 1]));
    expect(batchSteps("favorite", done)).toEqual({ bookmark: false, collect: false });
    expect(batchSteps("favorite", workState(work({ kind: "animation" }), undefined))).toEqual({
      bookmark: true,
      collect: false,
    });
  });
});
