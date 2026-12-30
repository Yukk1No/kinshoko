import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { i18n } from "../i18n/instance";
import { useArtistDirectoryView } from "./useArtistDirectoryView";

const artist = (userId: string, name: string) => ({
  userId,
  name,
  avatar: null,
  follow: "public" as const,
  followSeenAt: null,
  subscription: null,
  received: 0,
  lastReceivedAt: null,
  previewWorks: [],
});

afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage("zh-CN");
});

it("万人名录连续输入只筛选，不重新比较或拼接画师名", () => {
  const rows = Array.from({ length: 10000 }, (_, i) => artist(String(i), `Artist ${i}`));
  Object.defineProperty(rows[0], "name", { get: () => "Artist 0", configurable: true });
  const name = vi.spyOn(rows[0], "name", "get");
  const compare = vi.spyOn(Intl.Collator.prototype, "compare", "get");
  const { result } = renderHook(() => useArtistDirectoryView(rows));
  expect(compare).toHaveBeenCalled();
  compare.mockClear();
  name.mockClear();
  for (const word of ["a", "AR", "artist 9999"]) act(() => result.current.setSearch(word));
  expect(result.current.filtered).toEqual([rows[9999]]);
  expect(compare.mock.calls.length).toBe(0);
  expect(name).not.toHaveBeenCalled();
});

it("按中文、名字和 ID 搜索，未订阅匹配数独立于订阅筛选", () => {
  const rows = [artist("170", "小林 KOU"), artist("171", "小林"), artist("90", "林")];
  const { result } = renderHook(() => useArtistDirectoryView(rows));
  act(() => result.current.setSearch(" 小林 "));
  expect(result.current.filtered).toHaveLength(2);
  act(() => result.current.setSearch("kou 17"));
  expect(result.current.filtered).toEqual([rows[0]]);
  act(() => {
    result.current.setSearch("171");
    result.current.setRelation("subscribed");
  });
  expect(result.current.filtered).toEqual([]);
  expect(result.current.unsubscribedMatches).toBe(1);
  act(() => result.current.setRelation("unsubscribed"));
  expect(result.current.filtered).toEqual([rows[1]]);
  expect(result.current.unsubscribedMatches).toBe(0);
});

it("语言、排序方式和原数据变化后按新顺序筛选", async () => {
  const rows = [artist("10", "阿"), { ...artist("11", "波"), received: 2 }];
  const { result, rerender } = renderHook((data) => useArtistDirectoryView(data), { initialProps: rows });
  act(() => result.current.setSearch("1"));
  expect(result.current.filtered).toEqual(rows);
  await act(async () => {
    await i18n.changeLanguage("en");
  });
  expect(result.current.filtered).toEqual([rows[1], rows[0]]);
  await act(async () => {
    await i18n.changeLanguage("zh-CN");
  });
  act(() => result.current.setSort("most"));
  expect(result.current.filtered).toEqual([rows[1], rows[0]]);
  rerender([rows[0]]);
  expect(result.current.filtered).toEqual([rows[0]]);
});

it("看未订阅匹配时保留关键词，清空筛选时保留排序和视图", () => {
  const rows = [artist("1", "A"), artist("2", "B")];
  const { result } = renderHook(() => useArtistDirectoryView(rows));
  act(() => {
    result.current.setLibrary("library");
    result.current.setQuiet("3");
    result.current.setSearch("A");
    result.current.setSort("most");
    result.current.setMode("list");
  });
  expect(result.current.filtered).toEqual([]);
  act(() => result.current.showUnsubscribed());
  expect(result.current.filtered).toEqual([rows[0]]);
  act(() => result.current.clearFilters());
  expect(result.current.filtered).toEqual(rows);
  expect(result.current).toMatchObject({ filtering: false, sort: "most", mode: "list" });
});
