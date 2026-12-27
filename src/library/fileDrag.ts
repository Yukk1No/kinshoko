import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { SaveDestination } from "../bindings/SaveDestination";
import { fileDropRow } from "../ipc";

/**
 * 正从窗口外拖进来的一批文件：侧栏的行、图片墙的虚位和窗口提示都读这一份，写的是同一个位置。
 * 只有能接收时才有值；回收站内、正在导入或没有拖动时为空。由导入栏写入（FileDragTracker）。
 */

/** 一个能直接放进去的普通文件夹：图库名与从顶层到它的各级名称。 */
export type DropFolder = { libraryId: string; folderId: string; library: string; path: readonly string[] };

export type FileDrag = {
  /** 指着智能文件夹时暂停落点，保留这次拖动中临时展开的侧栏和文件夹。 */
  refused: boolean;
  /** 拖着几件；读不到时没有。 */
  count?: number;
  /** 正在看的普通文件夹：图片墙给它让出第一格。 */
  viewed: DropFolder | null;
  /** 指针正指着的普通文件夹行。 */
  pointed: DropFolder | null;
  /** 没有明确文件夹时放到哪个图库；还没选定时为空。 */
  library: string | null;
};

/** 拖动悬停在折起的图库或文件夹上多久后自动展开。 */
export const SPRING_OPEN_MS = 600;

/** 图片墙让出的那一格的高宽比。 */
export const DROP_SLOT_RATIO = 4 / 3;

let current: FileDrag | null = null;
type FolderTarget = { libraryId: string; into: string; hovered: boolean; count?: number };
let target: FolderTarget | null = null;
const listeners = new Set<() => void>();

function publish(next: FileDrag | null) {
  current = next;
  const folder = dropFolder(next);
  const hovered = folder === next?.pointed;
  if (!folder) target = null;
  else if (
    target?.libraryId !== folder.libraryId ||
    target.into !== folder.folderId ||
    target.hovered !== hovered ||
    target.count !== next?.count
  ) {
    target = { libraryId: folder.libraryId, into: folder.folderId, hovered, count: next?.count };
  }
  for (const listener of [...listeners]) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const now = () => current;

export const useFileDrag = (): FileDrag | null => useSyncExternalStore(subscribe, now);

// 非落点图库共用同一份快照；只有拖动结束才返回 null，让临时展开的目录复原。
const elsewhere = { into: null, hovered: false, count: undefined };
export const useFolderTarget = (libraryId: string) =>
  useSyncExternalStore(subscribe, () => (target?.libraryId === libraryId ? target : current ? elsewhere : null));

/** 当前页面是否接收这批文件。经过拒收行时也保持侧栏展开。 */
export const acceptsFiles = () => current !== null;
export const useAcceptsFiles = () => useSyncExternalStore(subscribe, acceptsFiles);

const viewsFolder = () => !!current?.viewed && !current.refused;
/** 图片墙正显示的就是松手会放进的普通文件夹。只在这一点变了时重画，指针换行不算。 */
export const useDropsIntoWall = () => useSyncExternalStore(subscribe, viewsFolder);

/** 松手会放进的普通文件夹；没有明确文件夹时为空，松手后再选。 */
export const dropFolder = (drag: FileDrag | null) => (drag?.refused ? null : (drag?.pointed ?? drag?.viewed ?? null));

/** 指针所在的行，判定与松手时一致。 */
function usePointedRow() {
  const [pointed, setPointed] = useState(() => fileDropRow());
  useLayoutEffect(() => {
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      const next = fileDropRow(event.target);
      setPointed((before) =>
        before?.row === next?.row &&
        before?.destination?.libraryId === next?.destination?.libraryId &&
        before?.destination?.folderId === next?.destination?.folderId
          ? before
          : next,
      );
    };
    const leave = (event: DragEvent) => {
      const { target, relatedTarget } = event;
      setPointed((before) => {
        if (!before || !(target instanceof Node && before.row.contains(target))) return before;
        if (relatedTarget instanceof Node && before.row.contains(relatedTarget)) return before;
        return null;
      });
    };
    window.addEventListener("dragenter", over, true);
    window.addEventListener("dragover", over, true);
    window.addEventListener("dragleave", leave, true);
    return () => {
      window.removeEventListener("dragenter", over, true);
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("dragleave", leave, true);
    };
  }, []);
  const refusedRow = pointed?.destination === null ? pointed.row : null;
  useLayoutEffect(() => {
    if (!refusedRow) return;
    refusedRow.dataset.refuse = "";
    return () => {
      delete refusedRow.dataset.refuse;
    };
  }, [refusedRow]);
  return pointed;
}

/** 拖动期间由导入栏挂着：把这次拖动写进共享状态，拿掉时清空。 */
export function FileDragTracker({
  count,
  viewed,
  library,
  folderAt,
}: {
  count?: number;
  viewed: DropFolder | null;
  library: string | null;
  folderAt?: (destination: SaveDestination) => DropFolder | null;
}) {
  const row = usePointedRow();
  const pointed = row?.destination ? (folderAt?.(row.destination) ?? null) : null;
  const refused = row?.destination === null;
  // 目录重读会给出内容相同的新对象，按内容比较，免得图片墙和侧栏跟着重画。
  const drag = JSON.stringify({ count, viewed, pointed, library, refused } satisfies FileDrag);
  useLayoutEffect(() => publish(JSON.parse(drag) as FileDrag), [drag]);
  useLayoutEffect(() => () => publish(null), []);
  return null;
}
