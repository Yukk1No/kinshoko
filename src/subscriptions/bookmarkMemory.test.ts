import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { work } from "../pixiv/PixivHome.fixtures";
import { useBookmarkMemory } from "./bookmarkMemory";

afterEach(cleanup);
it("ignores a read from a previous login of the same account", () => {
  const { result, rerender } = renderHook((id: string) => useBookmarkMemory(id, id, false, 1), { initialProps: "A" });
  const stale = result.current.beginRead();
  rerender("B");
  rerender("A");
  act(() => {
    stale(work("1"));
  });
  expect(result.current.recall("1")).toBeNull();
});

it("keeps the newer lookup when two sources resolve out of order", () => {
  const { result } = renderHook(() => useBookmarkMemory("A", "A", false, 1));
  const stale = result.current.beginRead();
  const fresh = result.current.beginRead();
  act(() => {
    fresh(work("1", { bookmarked: true }));
    stale(work("1", { bookmarked: false }));
  });
  expect(result.current.recall("1")?.bookmarked).toBe(true);
});

it("preserves pending unbookmark undo until a later lookup confirms a new bookmark", () => {
  const { result } = renderHook(() => useBookmarkMemory("A", "A", false, 1));
  const item = work("1", { bookmarked: true });
  const lookup = result.current.beginRead();
  const token = Symbol();
  const { pendingBookmarks, undo } = result.current;
  pendingBookmarks!.add(item.id);
  undo!.set(item.id, token);
  act(() => {
    lookup(item);
  });
  expect(undo!.get(item.id)).toBe(token);

  act(() => {
    result.current.remember(item, false);
    pendingBookmarks!.delete(item.id);
  });
  expect(undo!.get(item.id)).toBe(token);
  act(() => {
    result.current.beginRead()(item);
  });
  expect(undo!.has(item.id)).toBe(false);
});
