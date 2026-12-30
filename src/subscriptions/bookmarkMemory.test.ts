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
