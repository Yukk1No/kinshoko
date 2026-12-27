// 打开 Kinshoko 文件的对话框只有一个，挂在应用最外层：设置页、欢迎页、拖入窗口与导入都从这里打开。
// 打开前先读根清单（不看扩展名）：备份文件进恢复对话框，图库文件（分享包）进导入确认；读不了就把原因交给调用方显示。
import { useEffect, useEffectEvent, useLayoutEffect, useSyncExternalStore } from "react";
import type { OpenedPackage } from "../bindings/OpenedPackage";
import { onFileDrop, onOpenFilesRequested, openPackage, pickBackupFile, takeOpenedFiles } from "../ipc";
import { pickSharePackagePath } from "../ipc/sharePackage";
import { isErrorCode } from "../ipc/commandError";

let current: OpenedPackage | null = null;
/**
 * 当前这份显示在哪里：`window` 是应用最外层的对话框；`settings` 是设置窗里的一页（从 设置 › 备份 选的备份文件），
 * 不在设置上再叠一个大对话框。两处共用这里的队列：恢复期间来的别的文件照样排在后面。
 */
export type PackageHostKind = "window" | "settings";
let host: PackageHostKind = "window";
/** 对话框开着时又来的文件：关掉当前的再依次打开，不打断正在进行的恢复或导入。 */
let waiting: OpenedPackage[] = [];
/** 排着的下一份正在重新读取：这时对话框算开着，新来的照旧排在它后面。 */
let pending: string | null = null;
const listeners = new Set<() => void>();
/** 工作区在时，“打开”已有副本经它切到那个图库。 */
let libraryOpener: ((libraryId: string) => void) | null = null;

function emit() {
  for (const listener of listeners) listener();
}

export function packagePath(opened: OpenedPackage): string {
  return opened.kind === "backup" ? opened.view.path : opened.path;
}

/** 显示出来；已经有开着的就排在后面（轮到时在应用最外层打开），同一份文件不重复排。只有备份文件能在设置里显示。 */
export function showPackage(opened: OpenedPackage, where: PackageHostKind = "window") {
  const path = packagePath(opened);
  if (current === null && pending === null) {
    current = opened;
    host = opened.kind === "backup" ? where : "window";
  } else if (
    (current === null || packagePath(current) !== path) &&
    pending !== path &&
    !waiting.some((w) => packagePath(w) === path)
  )
    waiting.push(opened);
  else return;
  emit();
}

/**
 * 关掉当前的对话框，有排着的就打开下一份。排队时读到的备份文件内容可能已经过时（刚恢复的偏好设置、
 * 刚建的副本），所以打开前重新读一次；读不了时照旧打开，但不默认勾选偏好设置。
 */
export function closePackage() {
  const next = waiting.shift() ?? null;
  current = null;
  pending = null;
  host = "window";
  if (next?.kind === "library") current = next;
  emit();
  if (next?.kind !== "backup") return;
  const path = next.view.path;
  pending = path;
  void openPackage(path).then(
    (fresh) => reveal(path, fresh),
    () => reveal(path, { kind: "backup", view: { ...next.view, settingsDefault: false } }),
  );
}

/** 重新读完排着的 `path`；其间全部关掉了就不再打开。 */
function reveal(path: string, opened: OpenedPackage) {
  if (pending !== path) return;
  pending = null;
  current = opened;
  emit();
}

/** 关掉对话框，排着的也不再打开。 */
export function closeAllPackages() {
  waiting = [];
  pending = null;
  current = null;
  host = "window";
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** 在 `where` 这一处要显示的那份文件；显示在另一处时为 `null`。 */
export function usePackageRequest(where: PackageHostKind = "window"): OpenedPackage | null {
  return useSyncExternalStore(subscribe, () => (host === where ? current : null));
}

/** 每离开一次设置里的恢复页就加一：离开前选的、还在读的那份读完也不再打开。 */
let settingsVisit = 0;

/** 离开设置里的恢复页：关掉显示在那里的那份，还在读的作废；显示在别处的不动。 */
export function closeSettingsPackage() {
  settingsVisit += 1;
  if (host === "settings" && current !== null) closePackage();
}

/** 读取 `path`，是 Kinshoko 文件就打开对应的对话框；不是或读不了时 reject。 */
export async function openPackageDialog(path: string, canOpen = () => true): Promise<void> {
  const opened = await openPackage(path);
  if (canOpen()) showPackage(opened);
}

/** 选一个备份文件并打开；没选时什么也不做。`where` 是恢复显示在哪里。 */
export async function chooseBackupFile(where?: PackageHostKind): Promise<void> {
  const visit = settingsVisit;
  const left = () => where === "settings" && visit !== settingsVisit;
  const path = await pickBackupFile(false);
  if (!path || left()) return;
  const opened = await openPackage(path);
  if (!left()) showPackage(opened, where);
}

/** 选一个图库文件（分享包）并打开导入确认；没选时什么也不做。 */
export async function chooseSharePackage(canOpen = () => true): Promise<void> {
  const path = await pickSharePackagePath();
  if (path && canOpen()) await openPackageDialog(path, canOpen);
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
 * 读取 `paths`，每份 Kinshoko 文件排进对话框，返回不是 Kinshoko 文件的路径（旧格式的备份文件夹或压缩包、图片）。
 * 读到 Kinshoko 文件却打不开（例如要更新 Kinshoko）时交给 `onError`，不再当别的东西处理。
 */
export async function openPackages(
  paths: string[],
  onError: (error: unknown) => void,
  canOpen = () => true,
): Promise<string[]> {
  const rest: string[] = [];
  for (const path of paths) {
    if (!canOpen()) break;
    try {
      await openPackageDialog(path, canOpen);
    } catch (error) {
      if (!canOpen()) break;
      if (isErrorCode(error, "notAKinshokoFile")) rest.push(path);
      else onError(error);
    }
  }
  return rest;
}

/** 没有图库时拖进窗口的 Kinshoko 文件直接打开；别的文件不理会。 */
export function usePackageDrop(enabled: boolean, onError: (error: unknown) => void) {
  const report = useEffectEvent(onError);
  useLayoutEffect(() => {
    if (!enabled) return;
    const owner = new AbortController();
    void onFileDrop((drop) => {
      if (drop.kind === "drop") void openPackages(drop.paths, report, () => !owner.signal.aborted);
      if (drop.kind === "error") report(drop.error);
    }, owner);
    return () => owner.abort();
  }, [enabled]);
}

/**
 * 在资源管理器里双击的 Kinshoko 文件（#1143）：挂上时取走启动时排着的，之后每次收到通知再取。
 * 先挂通知再取，两者之间来的文件也不会漏；取走即清空，同一份不会打开两次。取走后即使已卸载也照常
 * 排进对话框（对话框队列在模块里），不丢文件。
 * 读不了或不是 Kinshoko 文件都交给 `onError`：双击的文件没有别的去处。
 */
export function useOpenedFiles(onError: (error: unknown) => void) {
  const report = useEffectEvent(onError);
  useEffect(() => {
    const open = async () => {
      const paths = await takeOpenedFiles();
      const rest = await openPackages(paths, report);
      rest.forEach(() => report({ code: "notAKinshokoFile" }));
    };
    const take = () => void open().catch(report);
    const unlisten = onOpenFilesRequested(take);
    void unlisten.then(take);
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);
}
