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
const listeners = new Set<() => void>();

function publish(next: FileDrag | null) {
  current = next;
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

/** 拖进来的文件此刻能不能放下。 */
export const acceptsFiles = () => current !== null;
export const useAcceptsFiles = () => useSyncExternalStore(subscribe, acceptsFiles);

const viewsFolder = () => !!current?.viewed;
/** 图片墙正显示的就是松手会放进的普通文件夹。只在这一点变了时重画，指针换行不算。 */
export const useDropsIntoWall = () => useSyncExternalStore(subscribe, viewsFolder);

/** 松手会放进的普通文件夹；没有明确文件夹时为空，松手后再选。 */
export const dropFolder = (drag: FileDrag | null) => drag?.pointed ?? drag?.viewed ?? null;

const same = (a: SaveDestination | null, b: SaveDestination | null) =>
  a?.libraryId === b?.libraryId && a?.folderId === b?.folderId;

/** 指针正指着哪一行普通文件夹，判定与松手时一致。 */
function usePointedRow(): SaveDestination | null {
  const [pointed, setPointed] = useState<SaveDestination | null>(null);
  useLayoutEffect(() => {
    let row: HTMLElement | null = null;
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      const next = fileDropRow(event.target);
      row = next?.row ?? null;
      setPointed((before) => (same(before, next?.destination ?? null) ? before : (next?.destination ?? null)));
    };
    const leave = (event: DragEvent) => {
      if (!row || !(event.target instanceof Node && row.contains(event.target))) return;
      if (event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
      row = null;
      setPointed(null);
    };
    window.addEventListener("dragover", over, true);
    window.addEventListener("dragleave", leave, true);
    return () => {
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("dragleave", leave, true);
    };
  }, []);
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
  const pointed = row ? (folderAt?.(row) ?? null) : null;
  // 目录重读会给出内容相同的新对象，按内容比较，免得图片墙和侧栏跟着重画。
  const drag = JSON.stringify({ count, viewed, pointed, library } satisfies FileDrag);
  useLayoutEffect(() => publish(JSON.parse(drag) as FileDrag), [drag]);
  useLayoutEffect(() => () => publish(null), []);
  return null;
}
