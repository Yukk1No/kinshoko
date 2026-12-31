import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { work } from "../pixiv/PixivCollect.fixtures";
import { useBookmarkMemory } from "./bookmarkMemory";

it("ignores old reads and writes after returning to the same account", () => {
  const { result, rerender } = renderHook((account) => useBookmarkMemory(account, account, false, 0), {
    initialProps: "A",
  });
  const item = work("1");
  const old = result.current;
  const accept = old.beginRead();
  act(() => old.remember(item, true));
  rerender("B");
  rerender("A");
  act(() => {
    old.remember(item, true);
    accept(item);
  });
  expect(result.current.recall(item.id)).toBeNull();
});

it("keeps a successful write ahead of a slow read across a safe mode switch", () => {
  const { result, rerender } = renderHook((safe) => useBookmarkMemory("A", "A", safe, 0), { initialProps: false });
  const item = work("1");
  const { remember, beginRead } = result.current;
  const accept = beginRead();
  rerender(true);
  act(() => {
    remember(item, true);
    accept(item);
  });
  expect(result.current.recall(item.id)?.bookmarked).toBe(true);
});
