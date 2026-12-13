import { createContext } from "react";

/**
 * 工作区给详情面板的查找（Q94）：带着这张图到全部图片，按一个标签查找。`catalogIds` 是这个标签在统一标签目录里的
 * 身份（一个图库标签可能对应几个），查找时取任一。
 */
export type TagSearch = (libraryId: string, imageId: string, catalogIds: string[]) => void;

export const TagSearchContext = createContext<TagSearch | null>(null);

/** 属性表里一个一级标签的查找动作（给 `TagChip` 的 `find`）。没有统一身份的标签查不到，不给。 */
export function tagFind(
  search: TagSearch | null,
  libraryId: string,
  imageId: string | null,
  catalogIds: string[],
  label: string,
) {
  if (!search || !imageId || catalogIds.length === 0) return undefined;
  return { label, onFind: () => search(libraryId, imageId, catalogIds) };
}
