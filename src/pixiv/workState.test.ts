import { describe, expect, it } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import { batchSteps, pageReceipt, type WorkReceipt, workReceipt, workState } from "./workState";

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

/** 两页作品里收了这几页（账本知道缺哪几页）。 */
const known = (pages: number[], count = 2): WorkReceipt | undefined =>
  workReceipt({
    workId: "1",
    libraries: [{ libraryId: "L", name: "参考库", pages }],
    coverage: { kind: "known", missing: [...Array(count).keys()].filter((p) => !pages.includes(p)) },
  });

describe("账本投影（#956）", () => {
  it("跨库的已收页合在一起；缺的页按后端给的算，可以补收其余页", () => {
    const receipt = workReceipt({
      workId: "1",
      libraries: [
        { libraryId: "A", name: "参考库", pages: [0] },
        { libraryId: "B", name: null, pages: [2] },
      ],
      coverage: { kind: "known", missing: [1] },
    });
    expect(receipt).toMatchObject({ names: ["参考库"], removed: 1, unverified: false, missing: [1] });
    expect([...(receipt?.pages ?? [])]).toEqual([0, 2]);
    const three = work({ pageCount: 3, pages: [0, 1, 2].map((p) => ({ ...page, sourcePage: p })) });
    expect(workState(three, receipt)).toMatchObject({
      collectedPages: 2,
      allCollected: false,
      partial: true,
      held: true,
      unverified: false,
    });
  });

  it("按原作页码列出该页的图库，移除数也只算本页", () => {
    const receipt = workReceipt({
      workId: "1",
      libraries: [
        { libraryId: "A", name: "人物库", pages: [0, 3] },
        { libraryId: "B", name: "场景库", pages: [3] },
        { libraryId: "C", name: null, pages: [0] },
        { libraryId: "D", name: null, pages: [0, 3] },
      ],
      coverage: { kind: "known", missing: [1, 2] },
    });
    expect(pageReceipt(receipt, 0)).toMatchObject({ names: ["人物库"], removed: 2 });
    expect(pageReceipt(receipt, 3)).toMatchObject({ names: ["人物库", "场景库"], removed: 1 });
    expect(pageReceipt(receipt, 1)).toBeUndefined();
    expect(receipt).toMatchObject({ names: ["人物库", "场景库"], removed: 2 });
  });

  it("旧版多页记录只给作品级已收：不按页、不补收其余页，全收与再收一次照旧", () => {
    const receipt = workReceipt({
      workId: "1",
      libraries: [{ libraryId: "A", name: "参考库", pages: [0, 1] }],
      coverage: { kind: "unverified" },
    });
    expect(receipt?.pages.size).toBe(0);
    expect(pageReceipt(receipt, 0)).toBeUndefined();
    const state = workState(work(), receipt);
    expect(state).toMatchObject({
      held: true,
      unverified: true,
      partial: false,
      allCollected: false,
      collectedPages: 0,
    });
    expect(batchSteps("collect", state)).toEqual({ bookmark: false, collect: true });
  });

  it("一个库也没有的行不算收过", () => {
    expect(workReceipt({ workId: "1", libraries: [], coverage: { kind: "known", missing: [0, 1] } })).toBeUndefined();
  });
});

describe("作品的两种状态（#730 方案 C）", () => {
  it("已收与 pixiv 收藏各管各的：自动订阅收齐了，仍是没收藏", () => {
    const state = workState(work(), known([0, 1]));
    expect(state).toMatchObject({ collectedPages: 2, allCollected: true, bookmarked: false });
    expect(workState(work(), known([1])).allCollected).toBe(false);
    expect(workState(work({ kind: "animation" }), known([0])).collectedPages).toBe(0);
  });

  it("批量“收藏”补上缺的那一样，“收进图库”只收图；两样都齐了就跳过", () => {
    const none = workState(work(), undefined);
    expect(batchSteps("favorite", none)).toEqual({ bookmark: true, collect: true });
    expect(batchSteps("collect", none)).toEqual({ bookmark: false, collect: true });
    const collected = workState(work(), known([0, 1]));
    expect(batchSteps("favorite", collected)).toEqual({ bookmark: true, collect: false });
    expect(batchSteps("collect", collected)).toEqual({ bookmark: false, collect: false });
    const done = workState(work({ bookmarked: true }), known([0, 1]));
    expect(batchSteps("favorite", done)).toEqual({ bookmark: false, collect: false });
    expect(batchSteps("favorite", workState(work({ kind: "animation" }), undefined))).toEqual({
      bookmark: true,
      collect: false,
    });
  });
});
