import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RECENT_LIMIT,
  clearSearches,
  forgetSearch,
  recentSearches,
  rememberSearch,
  restoreSearches,
} from "./searchHistory";

const KEY = "kinshoko.pixiv.recentSearches";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("最近搜索的存取", () => {
  it("记下的词存进 localStorage，最近的在前，连同作品或画师", () => {
    rememberSearch({ word: "夕焼け 海", kind: "works" });
    rememberSearch({ word: "青野", kind: "artists" });
    expect(recentSearches()).toEqual([
      { word: "青野", kind: "artists" },
      { word: "夕焼け 海", kind: "works" },
    ]);
    expect(JSON.parse(localStorage.getItem(KEY) ?? "[]")).toHaveLength(2);
  });

  it("去掉首尾空白，保留词中间的空格；空的不记", () => {
    rememberSearch({ word: "  夕焼け 海  ", kind: "works" });
    rememberSearch({ word: "   ", kind: "works" });
    expect(recentSearches()).toEqual([{ word: "夕焼け 海", kind: "works" }]);
  });

  it("同一类型的同一个词再搜一次不重复，挪到最前面", () => {
    rememberSearch({ word: "背景", kind: "works" });
    rememberSearch({ word: "オリジナル", kind: "works" });
    rememberSearch({ word: "背景 ", kind: "works" });
    expect(recentSearches()).toEqual([
      { word: "背景", kind: "works" },
      { word: "オリジナル", kind: "works" },
    ]);
  });

  it("同一个词搜作品和搜画师分开记", () => {
    rememberSearch({ word: "青野", kind: "works" });
    rememberSearch({ word: "青野", kind: "artists" });
    expect(recentSearches()).toEqual([
      { word: "青野", kind: "artists" },
      { word: "青野", kind: "works" },
    ]);
  });

  it(`最多存 ${RECENT_LIMIT} 条，满了丢最旧的`, () => {
    for (let i = 1; i <= RECENT_LIMIT + 3; i++) rememberSearch({ word: `词${i}`, kind: "works" });
    const list = recentSearches();
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]?.word).toBe(`词${RECENT_LIMIT + 3}`);
    expect(list.at(-1)?.word).toBe("词4");
  });

  it("删一条只删那一条", () => {
    rememberSearch({ word: "a", kind: "works" });
    rememberSearch({ word: "a", kind: "artists" });
    forgetSearch({ word: "a", kind: "works" });
    expect(recentSearches()).toEqual([{ word: "a", kind: "artists" }]);
  });

  it("清空写入失败时保留原记录，不返回可撤销的记录", () => {
    const entry = { word: "背景", kind: "works" } as const;
    rememberSearch(entry);
    const removeItem = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
      if (key === KEY) throw new Error("storage unavailable");
      removeItem.call(this, key);
    });

    const cleared = clearSearches();
    expect(recentSearches()).toEqual([entry]);
    expect(cleared).toEqual([]);
  });

  it("清空后能撤销；清空后新搜的词排在放回的前面", () => {
    rememberSearch({ word: "a", kind: "works" });
    rememberSearch({ word: "b", kind: "artists" });
    const cleared = clearSearches();
    expect(recentSearches()).toEqual([]);
    expect(localStorage.getItem(KEY)).toBeNull();
    rememberSearch({ word: "c", kind: "works" });
    restoreSearches(cleared);
    expect(recentSearches().map((entry) => entry.word)).toEqual(["c", "b", "a"]);
  });

  it("撤销时同词的作品和画师分开保留，重复项只算一次，超限丢最旧的", () => {
    for (let i = 0; i < RECENT_LIMIT - 2; i++) rememberSearch({ word: String(i), kind: "works" });
    const works = { word: "青野", kind: "works" } as const;
    const artists = { word: "青野", kind: "artists" } as const;
    rememberSearch(works);
    rememberSearch(artists);
    const cleared = clearSearches();
    const latest = { word: "背景", kind: "works" } as const;
    rememberSearch(works);
    rememberSearch(latest);
    restoreSearches(cleared);
    expect(recentSearches()).toHaveLength(RECENT_LIMIT);
    expect(recentSearches()).toEqual([latest, works, artists, ...cleared.slice(2, -1)]);
  });

  it("存的内容坏了或格式不对时当没有记录，搜索照常可记", () => {
    localStorage.setItem(KEY, "{oops");
    expect(recentSearches()).toEqual([]);
    localStorage.setItem(KEY, JSON.stringify([{ word: 3, kind: "works" }, { word: "ok", kind: "maybe" }, "x"]));
    expect(recentSearches()).toEqual([]);
    rememberSearch({ word: "ok", kind: "works" });
    expect(recentSearches()).toEqual([{ word: "ok", kind: "works" }]);
  });
});
