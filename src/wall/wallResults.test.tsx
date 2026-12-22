import { expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { BrowserCard } from "./wallShared";
import { replaceCards, useWallResults } from "./wallResults";

const card = (id: string): BrowserCard => ({
  id,
  width: 100,
  height: 100,
  adult: false,
  libraryId: "L",
  imageId: id,
  sources: [],
});
const pages = ["p0", "p1", "p2"].map((id) => ({ ...card(id), sources: [] }));
const stack = { ...pages[0], set: { key: "s", pages } } as unknown as BrowserCard;
const ids = (cards: readonly BrowserCard[]) => cards.map((item) => item.id);
const open = () => {
  const view = renderHook(({ key }) => useWallResults(key), { initialProps: { key: "A" } });
  return { ...view, store: () => view.result.current.store };
};

it("写入后不等渲染就能读到：同一批里连着移走两张，两张都不在", () => {
  const { result, store } = open();
  act(() => store().update(() => ({ cards: ["a", "b", "c"].map(card), total: 3 })));
  act(() => {
    for (const gone of ["a", "b"]) {
      const kept = store()
        .now()
        .cards.filter((item) => item.id !== gone);
      store().update((page) => replaceCards(page, kept));
    }
  });
  expect(ids(result.current.shown)).toEqual(["c"]);
  expect(result.current.count).toBe(1);
});

it("换了视图从空结果开始；上一个视图迟到的写入不生效，换回来也一样", () => {
  const { result, store, rerender } = open();
  const old = store();
  act(() => old.update(() => ({ cards: [card("a")], total: 1 })));
  for (const key of ["B", "A"]) {
    rerender({ key });
    expect(result.current.shown).toEqual([]);
    expect(result.current.count).toBeNull();
    act(() => old.update(() => ({ cards: [card("late")], total: 9 })));
    expect(result.current.shown).toEqual([]);
    expect(old.now().cards).toEqual([]);
  }
});

it("打开的一摞排成各页；它离开结果时托盘关上，再回来也不自己打开", () => {
  const { result, store } = open();
  act(() => store().update(() => ({ cards: [card("a"), stack], total: 2, stacked: 2 })));
  expect(result.current.count).toBe(4);
  act(() => store().update(() => ({ openSet: "s" })));
  expect(ids(result.current.shown)).toEqual(["a", "p0", "p1", "p2"]);
  expect([...result.current.trayIds]).toEqual(["p0", "p1", "p2"]);
  act(() => store().update((page) => replaceCards(page, [card("a")])));
  expect(result.current.count).toBe(1);
  act(() => store().update((page) => replaceCards(page, [card("a"), stack])));
  expect(result.current.count).toBe(4);
  expect(result.current.openSet).toBeNull();
  expect(ids(result.current.shown)).toEqual(["a", "p0"]);
});
