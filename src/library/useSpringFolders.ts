import { useEffect, useState } from "react";
import { dropFolder, SPRING_OPEN_MS, useFileDrag } from "./fileDrag";

const NONE: ReadonlySet<string> = new Set();

/**
 * 拖着文件经过一个图库的文件夹树：`into` 是松手会放进的那一行，`hovered` 表示指针正停在它上面。
 * 停在折起的文件夹上 SPRING_OPEN_MS 后它临时展开（`sprung`），这次拖动结束就回到原样，不写进折起的记录。
 */
export function useSpringFolders(libraryId: string, folded: ReadonlySet<string>) {
  const drag = useFileDrag();
  const [sprung, setSprung] = useState(NONE);
  if (!drag && sprung.size > 0) setSprung(NONE);
  const target = dropFolder(drag);
  const into = target?.libraryId === libraryId ? target.folderId : null;
  const hovered = into !== null && target === drag?.pointed;
  const waiting = hovered && folded.has(into) && !sprung.has(into) ? into : null;
  useEffect(() => {
    if (waiting === null) return;
    const timer = setTimeout(() => setSprung((open) => new Set(open).add(waiting)), SPRING_OPEN_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return { into, hovered, sprung, count: drag?.count };
}
