import type { KeyboardEvent, PointerEvent } from "react";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import type { MixedNode } from "./folderMove";

export type FolderRowProps = {
  node: MixedNode;
  index: number;
  depth: number;
  parentId: string | null;
  parent: boolean;
  fold: boolean;
  onRename: () => void;
  onFold: () => void;
  /** Alt + 方向键挪文件夹；是挪动的按键时返回 true。 */
  onMoveKey: (e: KeyboardEvent<HTMLButtonElement>) => boolean;
  onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
};

export function folderRowKey(
  e: KeyboardEvent<HTMLButtonElement>,
  { parent, fold, onFold, onRename, onMoveKey }: FolderRowProps,
) {
  if (onMoveKey(e)) return;
  if (parent && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    // ← 折起、→ 展开；已经是那个样子时不吃掉按键。
    if ((e.key === "ArrowLeft") !== fold) {
      e.preventDefault();
      onFold();
    }
  } else if (e.key === "F2") {
    e.preventDefault();
    onRename();
  } else if (isMenuKey(e)) {
    e.preventDefault();
    openMenuAt(e.currentTarget);
  }
}
