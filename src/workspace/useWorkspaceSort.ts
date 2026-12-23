import { useCallback, useRef, useState } from "react";
import type { SortDirection } from "../bindings/SortDirection";
import type { SortField } from "../bindings/SortField";
import type { SortSpec } from "../bindings/SortSpec";

export const SORT_STORAGE_KEY = "kinshoko.workspace.sort";

const VALID_FIELDS = new Set<SortField>(["importedAt", "filename", "fileSize", "resolution"]);
const VALID_DIRECTIONS = new Set<SortDirection>(["asc", "desc"]);

export function sameSort(a: SortSpec | null | undefined, b: SortSpec | null | undefined): boolean {
  const left = a ?? null;
  const right = b ?? null;
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.field === right.field && left.direction === right.direction;
}

export function sortKey(sort: SortSpec | null | undefined): string {
  return sort ? `${sort.field}.${sort.direction}` : "default";
}

export function readStoredSort(): SortSpec | null {
  try {
    const raw = localStorage.getItem(SORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const field = (parsed as { field?: unknown }).field;
    const direction = (parsed as { direction?: unknown }).direction;
    if (
      typeof field === "string" &&
      typeof direction === "string" &&
      VALID_FIELDS.has(field as SortField) &&
      VALID_DIRECTIONS.has(direction as SortDirection)
    ) {
      return { field: field as SortField, direction: direction as SortDirection };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeStoredSort(sort: SortSpec | null): void {
  try {
    if (sort === null) localStorage.removeItem(SORT_STORAGE_KEY);
    else localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(sort));
  } catch {
    // 忽略失败：隐私模式或存储配额不足时跳过持久化，当前会话内仍生效。
  }
}

/** 持久化工作区排序偏好（`null` 表示跟随当前范围默认排序）。 */
export function useWorkspaceSort(onChange?: (next: SortSpec | null) => void) {
  const [sort, setSortState] = useState<SortSpec | null>(readStoredSort);
  const sortRef = useRef(sort);
  sortRef.current = sort;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const setSort = useCallback((next: SortSpec | null) => {
    if (sameSort(sortRef.current, next)) return;
    sortRef.current = next;
    writeStoredSort(next);
    setSortState(next);
    onChangeRef.current?.(next);
  }, []);

  return { sort, setSort };
}
