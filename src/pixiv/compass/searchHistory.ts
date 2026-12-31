import { useSyncExternalStore } from "react";
import type { SearchKind } from "./types";

/** 最近搜索的一条：按回车（或点“搜索”、点一条记录）提交的关键词，连同当时是搜作品还是搜画师。 */
export type RecentSearch = { word: string; kind: SearchKind };

/** 最多存几条；满了丢最旧的。 */
export const RECENT_LIMIT = 20;

/**
 * 只存在本机 WebView2 的 localStorage 里，不进偏好设置、备份包、分享包，也不写进诊断与运行日志。
 * 不分安全模式：负责人定了安全模式开着时也全部显示。
 */
const KEY = "kinshoko.pixiv.recentSearches";

const listeners = new Set<() => void>();
let cache: { raw: string | null; list: readonly RecentSearch[] } | null = null;

const isKind = (value: unknown): value is SearchKind => value === "works" || value === "artists";

function parse(raw: string | null): RecentSearch[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const list: RecentSearch[] = [];
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const { word, kind } = item as Record<string, unknown>;
      if (typeof word !== "string" || !word.trim() || !isKind(kind)) continue;
      if (list.some((old) => same(old, { word, kind }))) continue;
      list.push({ word, kind });
      if (list.length >= RECENT_LIMIT) break;
    }
    return list;
  } catch {
    return [];
  }
}

const same = (a: RecentSearch, b: RecentSearch) => a.kind === b.kind && a.word === b.word;

/** 现在存着的记录，最近的在前；读不出（没存过、内容坏了、存储不可用）时当没有记录。 */
export function recentSearches(): readonly RecentSearch[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (cache?.raw !== raw) cache = { raw, list: parse(raw) };
  return cache.list;
}

function save(list: readonly RecentSearch[]): boolean {
  let saved = false;
  try {
    if (list.length > 0) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
    saved = true;
  } catch {
    // 忽略失败：最近搜索写入失败不应阻断搜索，清空时由调用方根据返回值决定是否提供撤销。
  }
  for (const listener of listeners) listener();
  return saved;
}

/**
 * 记下一次搜索：去掉首尾空白后为空的不记；同一类型的同一个词不重复，挪到最前面；超过上限丢最旧的。
 * 链接和数字 ID 由调用方挡在外面（它们只打开一件作品或一位画师），见 `PixivHome` 的提交。
 */
export function rememberSearch(entry: RecentSearch) {
  const word = entry.word.trim();
  if (!word) return;
  const next = { word, kind: entry.kind };
  save([next, ...recentSearches().filter((old) => !same(old, next))].slice(0, RECENT_LIMIT));
}

/** 删掉一条。 */
export function forgetSearch(entry: RecentSearch) {
  const list = recentSearches();
  if (list.some((old) => same(old, entry))) save(list.filter((old) => !same(old, entry)));
}

/** 清空全部，返回清掉的记录，好让“撤销”放回去。 */
export function clearSearches(): readonly RecentSearch[] {
  const list = recentSearches();
  if (list.length > 0 && !save([])) return [];
  return list;
}

/** 撤销清空：放回清掉的记录；清空后又新搜过的词排在前面，去重后仍不超过上限。 */
export function restoreSearches(previous: readonly RecentSearch[]) {
  const merged = [...recentSearches()];
  for (const entry of previous) if (!merged.some((old) => same(old, entry))) merged.push(entry);
  save(merged.slice(0, RECENT_LIMIT));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 组件里读最近搜索；记下、删掉、清空或撤销后跟着更新。 */
export function useRecentSearches(): readonly RecentSearch[] {
  return useSyncExternalStore(subscribe, recentSearches);
}
