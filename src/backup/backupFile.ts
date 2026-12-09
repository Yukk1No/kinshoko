// 备份文件（备份包）的恢复对话框只有一个，挂在应用最外层：设置页、没有图库时的空界面、拖入窗口都从这里打开它。
// 打开前先读文件内容（不看扩展名），读不了就把原因交给调用方显示。
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import type { BackupPackageView } from "../bindings/BackupPackageView";
import { onFileDrop, openBackupFile, pickBackupFile } from "../ipc";
import { isErrorCode } from "../ipc/commandError";

let current: BackupPackageView | null = null;
/** 对话框开着时又来的备份文件：关掉当前的再依次打开，不打断正在进行的恢复。 */
let waiting: BackupPackageView[] = [];
/** 排着的下一份正在重新读取：这时对话框算开着，新来的照旧排在它后面。 */
let pending: string | null = null;
const listeners = new Set<() => void>();
/** 工作区在时，“打开”已有副本经它切到那个图库。 */
let libraryOpener: ((libraryId: string) => void) | null = null;

function emit() {
  for (const listener of listeners) listener();
}

/** 显示恢复对话框；已经开着时排在后面，同一份文件不重复排。 */
export function showBackupFile(view: BackupPackageView) {
  if (current === null && pending === null) current = view;
  else if (current?.path !== view.path && pending !== view.path && !waiting.some((w) => w.path === view.path))
    waiting.push(view);
  else return;
  emit();
}

/**
 * 关掉当前的恢复对话框，有排着的就打开下一份。排队时读到的内容可能已经过时（刚恢复的偏好设置、刚建的副本），
 * 所以打开前重新读一次；读不了时照旧打开，但不默认勾选偏好设置。
 */
export function closeBackupFile() {
  const next = waiting.shift() ?? null;
  current = null;
  pending = next?.path ?? null;
  emit();
  if (next === null) return;
  void openBackupFile(next.path).then(
    (fresh) => reveal(next.path, fresh),
    () => reveal(next.path, { ...next, settingsDefault: false }),
  );
}

/** 重新读完排着的 `path`；其间全部关掉了就不再打开。 */
function reveal(path: string, view: BackupPackageView) {
  if (pending !== path) return;
  pending = null;
  current = view;
  emit();
}

/** 关掉恢复对话框，排着的也不再打开。 */
export function closeAllBackupFiles() {
  waiting = [];
  pending = null;
  current = null;
  emit();
}

export function useBackupFileRequest(): BackupPackageView | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

/** 读取 `path`，是备份文件就打开恢复对话框；不是或读不了时 reject。 */
export async function openBackupFileDialog(path: string): Promise<void> {
  showBackupFile(await openBackupFile(path));
}

/** 选一个备份文件并打开恢复对话框；没选时什么也不做。 */
export async function chooseBackupFile(): Promise<void> {
  const path = await pickBackupFile(false);
  if (path) await openBackupFileDialog(path);
}

export function registerLibraryOpener(opener: (libraryId: string) => void): () => void {
  libraryOpener = opener;
  return () => {
    if (libraryOpener === opener) libraryOpener = null;
  };
}

/** 切到图库 `libraryId`；工作区不在时返回 `false`。 */
export function openRestoredLibrary(libraryId: string): boolean {
  if (!libraryOpener) return false;
  libraryOpener(libraryId);
  return true;
}

/**
 * 读取 `paths`，每份备份文件排进恢复对话框，返回不是备份文件的路径（旧格式的备份文件夹或压缩包、图片）。
 * 读到备份文件却打不开（例如要更新 Kinshoko）时交给 `onError`，不再当别的东西处理。
 */
export async function openBackupFiles(paths: string[], onError: (error: unknown) => void): Promise<string[]> {
  const rest: string[] = [];
  for (const path of paths) {
    try {
      await openBackupFileDialog(path);
    } catch (error) {
      if (isErrorCode(error, "notAKinshokoFile")) rest.push(path);
      else onError(error);
    }
  }
  return rest;
}

/** 没有图库时拖进窗口的备份文件直接打开恢复对话框；别的文件不理会。 */
export function useBackupFileDrop(enabled: boolean, onError: (error: unknown) => void) {
  const handle = useEffectEvent((paths: string[]) => {
    if (enabled) void openBackupFiles(paths, onError);
  });
  useEffect(() => {
    const unlisten = onFileDrop((drop) => {
      if (drop.kind === "drop") handle(drop.paths);
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);
}
