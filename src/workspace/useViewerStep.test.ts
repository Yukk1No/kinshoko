import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { workspaceCard } from "../test/workspacePage";
import type { BrowserCard, WallHandle } from "../wall/Wall";
import { useViewerStep } from "./useViewerStep";

// 叠放图集（#418）：墙上一摞只占一格，查看器按全部的图走，序号与张数（resultCount）一致。
const page = (id: string) => workspaceCard({ id, width: 100, height: 120 }) as BrowserCard;
const stack = (key: string, ids: string[]) => ({ ...page(ids[0]), set: { key, pages: ids.map(page) } }) as BrowserCard;

function setup(viewingId: string) {
  const loadedCards = [stack("pixiv:1", ["a0", "a1", "a2"]), stack("pixiv:2", ["b0", "b1", "b2"])];
  const setViewing = vi.fn();
  const loadMore = vi.fn();
  const wall = { current: { loadMore } as unknown as WallHandle };
  const { result } = renderHook(() =>
    useViewerStep({ viewing: page(viewingId), setViewing, loadedCards, resultCount: 6, wall }),
  );
  return { result, setViewing, loadMore };
}

it("查看器按一摞里的各页走：序号算上每一页，从上一摞的最后一页走到下一摞的封面", () => {
  const { result, setViewing } = setup("a2");
  expect(result.current.viewingIndex).toBe(2);
  act(() => result.current.step(1));
  expect(setViewing).toHaveBeenCalledWith(expect.objectContaining({ id: "b0" }));
});

it("走到最后一张图时不再读下一页：序号和张数一致", () => {
  const { result, setViewing, loadMore } = setup("b2");
  expect(result.current.viewingIndex).toBe(5);
  act(() => result.current.step(1));
  expect(setViewing).not.toHaveBeenCalled();
  expect(loadMore).not.toHaveBeenCalled();
});

it("往回走：从下一摞的封面回到上一摞的最后一页", () => {
  const { result, setViewing } = setup("b0");
  expect(result.current.viewingIndex).toBe(3);
  act(() => result.current.step(-1));
  expect(setViewing).toHaveBeenCalledWith(expect.objectContaining({ id: "a2" }));
});

function stepFrom(viewingId: string, loadedCards: BrowserCard[], resultCount: number) {
  const setViewing = vi.fn();
  const wall = { current: { loadMore: vi.fn() } as unknown as WallHandle };
  const hook = renderHook(
    ({ id }) => useViewerStep({ viewing: page(id), setViewing, loadedCards, resultCount, wall }),
    { initialProps: { id: viewingId } },
  );
  return { ...hook, setViewing };
}

it("从一摞翻完接着墙上的下一格，那一格之后再进下一摞", () => {
  const { result, rerender, setViewing } = stepFrom(
    "a1",
    [stack("pixiv:1", ["a0", "a1"]), page("c"), stack("pixiv:2", ["b0", "b1"])],
    5,
  );
  act(() => result.current.step(1));
  expect(setViewing).toHaveBeenLastCalledWith(expect.objectContaining({ id: "c" }));
  rerender({ id: "c" });
  act(() => result.current.step(1));
  expect(setViewing).toHaveBeenLastCalledWith(expect.objectContaining({ id: "b0" }));
  expect(result.current.loaded).toBe(5);
});

it("托盘开着时墙上排的是各页，查看器照样按页序走", () => {
  const { result, setViewing } = stepFrom(
    "a2",
    [page("a0"), page("a1"), page("a2"), stack("pixiv:2", ["b0", "b1"])],
    5,
  );
  expect(result.current.viewingIndex).toBe(2);
  act(() => result.current.step(1));
  expect(setViewing).toHaveBeenCalledWith(expect.objectContaining({ id: "b0" }));
});

it("一摞里只有这次浏览能显示的页：被查找或安全模式藏起的页不进序号与张数", () => {
  // 后端只送回能显示的页：pixiv:1 原有 a0–a3，a1 被藏起。
  const { result, setViewing } = stepFrom("a0", [stack("pixiv:1", ["a0", "a2", "a3"]), page("c")], 4);
  act(() => result.current.step(1));
  expect(setViewing).toHaveBeenCalledWith(expect.objectContaining({ id: "a2" }));
  expect(result.current.loaded).toBe(4);
});

describe("正在看的图被移走，后面的图还没读到", () => {
  function deleteLast(resultCount: number) {
    const setViewing = vi.fn();
    const loadMore = vi.fn();
    const wall = { current: { loadMore } as unknown as WallHandle };
    const hook = renderHook(
      ({ cards, count }) =>
        useViewerStep({ viewing: page("b"), setViewing, loadedCards: cards, resultCount: count, wall }),
      { initialProps: { cards: [page("a"), page("b")], count: resultCount } },
    );
    let more = false;
    act(() => {
      more = hook.result.current.step(1);
    });
    expect(more).toBe(true);
    hook.rerender({ cards: [page("a")], count: resultCount - 1 });
    return { ...hook, setViewing, loadMore };
  }

  it("接着等，再读一次下一页，读到后换过去", () => {
    const { rerender, setViewing, loadMore } = deleteLast(4);
    expect(setViewing).not.toHaveBeenCalled();
    expect(loadMore).toHaveBeenCalledTimes(2);
    rerender({ cards: [page("a"), page("c"), page("d")], count: 3 });
    expect(setViewing).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "c" }));
  });

  it("重读后才知道后面没有图：换到上一张", () => {
    const { rerender, setViewing } = deleteLast(4);
    rerender({ cards: [page("a")], count: 1 });
    expect(setViewing).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }));
  });
});

it("图库连续前后步进不再读序列前缀", () => {
  const cards = Array.from({ length: 1000 }, (_, i) => page(String(i)));
  const read = vi.fn(() => "0");
  Object.defineProperty(cards[0], "id", { get: read });
  const { result, rerender } = stepFrom("998", cards, cards.length);
  expect(result.current.viewingIndex).toBe(998);
  read.mockClear();
  act(() => result.current.step(1));
  rerender({ id: "999" });
  expect(result.current.viewingIndex).toBe(999);
  act(() => result.current.step(-1));
  rerender({ id: "998" });
  expect(result.current.viewingIndex).toBe(998);
  expect(read).not.toHaveBeenCalled();
});

it("图库步进后重读乱序时按图片重新定位", () => {
  const setViewing = vi.fn();
  const wall = { current: null };
  const { result, rerender } = renderHook(
    ({ id, cards }) => useViewerStep({ viewing: page(id), setViewing, loadedCards: cards, resultCount: 3, wall }),
    { initialProps: { id: "b", cards: ["a", "b", "c"].map(page) } },
  );
  act(() => result.current.step(1));
  rerender({ id: "c", cards: ["c", "a", "b"].map(page) });
  expect(result.current.viewingIndex).toBe(0);
  act(() => result.current.step(1));
  expect(setViewing).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }));
});
