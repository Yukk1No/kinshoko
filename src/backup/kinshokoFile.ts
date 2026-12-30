// 打开 Kinshoko 文件的对话框只有一个，挂在应用最外层：设置页、欢迎页、拖入窗口与导入都从这里打开。
// 打开前先读根清单（不看扩展名）：备份文件进恢复对话框，图库文件（分享包）进导入确认；读不了就把原因交给调用方显示。
import { commands } from "../bindings/commands";
import { useEffect, useEffectEvent, useLayoutEffect, useSyncExternalStore } from "react";
import type { OpenedPackage } from "../bindings/OpenedPackage";
import { onFileDrop, onOpenFilesRequested, openPackage, pickBackupFile } from "../ipc";
import { isErrorCode } from "../ipc/commandError";

let current: OpenedPackage | null = null;
/**
 * 当前这份显示在哪里：`window` 是应用最外层的对话框；`settings` 是设置窗里的一页（从 设置 › 备份 选的备份文件），
 * 不在设置上再叠一个大对话框。两处共用这里的队列：恢复期间来的别的文件照样排在后面。
 */
export type PackageHostKind = "window" | "settings";
let host: PackageHostKind = "window";
/** 拖入的文件已按清单分流；双击的文件先只排路径，恢复期间不能读包。 */
type Queued = { path: string; opened: OpenedPackage } | { path: string; report: (error: unknown) => void };
let waiting: Queued[] = [];
let pending: Queued | null = null;
let directReads = 0;
let externalRestores = 0;
const listeners = new Set<() => void>();
/** 工作区在时，“打开”已有副本经它切到那个图库。 */
let libraryOpener: ((libraryId: string) => void) | null = null;

function emit() {
  for (const listener of listeners) listener();
}

export function packagePath(opened: OpenedPackage): string {
  return opened.kind === "backup" ? opened.view.path : opened.path;
}

function queued(path: string) {
  return (
    (current && packagePath(current) === path) || pending?.path === path || waiting.some((item) => item.path === path)
  );
}

/** 只有备份文件能在设置里显示。排队的文件轮到时都在应用最外层打开。 */
export function showPackage(opened: OpenedPackage, where: PackageHostKind = "window") {
  const path = packagePath(opened);
  if (current === null && pending === null) {
    // 手选这份文件还没读完时又双击了它。
    waiting = waiting.filter((item) => item.path !== path);
    current = opened;
    host = opened.kind === "backup" ? where : "window";
    emit();
  } else if (!queued(path)) waiting.push({ path, opened });
}

export function closePackage() {
  current = null;
  host = "window";
  void advance();
  emit();
}

/** 历史快照与旧备份恢复没有占用文件对话框，等后端释放恢复锁后再读取双击的文件。 */
export function beginExternalRestore() {
  externalRestores++;
  return () => {
    externalRestores--;
    void advance();
  };
}

/** 已读过的备份也要更新副本与偏好设置；首次读取失败只报一次，继续下一份。 */
async function advance() {
  if (current || pending || directReads || externalRestores) return;
  const next = waiting.shift();
  if (!next) return;
  pending = next;
  if ("opened" in next && next.opened.kind === "library") {
    current = next.opened;
    pending = null;
    emit();
    return;
  }
  let opened: OpenedPackage;
  try {
    opened = await openPackage(next.path);
  } catch (error) {
    if (pending !== next) return;
    if ("report" in next) {
      pending = null;
      next.report(error);
      void advance();
      return;
    }
    // 沿用排队前的预览，但不默认勾选偏好设置。
    opened = next.opened;
    if (opened.kind === "backup") opened = { kind: "backup", view: { ...opened.view, settingsDefault: false } };
  }
  if (pending !== next) return;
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
export async function openPackageDialog(path: string, canOpen = () => true, where?: PackageHostKind): Promise<void> {
  directReads++;
  try {
    const opened = await openPackage(path);
    if (canOpen()) showPackage(opened, where);
  } finally {
    directReads--;
    void advance();
  }
}

/** 选一个备份文件并打开；没选时什么也不做。`where` 是恢复显示在哪里。 */
export async function chooseBackupFile(where?: PackageHostKind): Promise<void> {
  const visit = settingsVisit;
  const left = () => where === "settings" && visit !== settingsVisit;
  const path = await pickBackupFile(false);
  if (!path || left()) return;
  await openPackageDialog(path, () => !left(), where);
}

/** 选一个图库文件（分享包）并打开导入确认；没选时什么也不做。 */
export async function chooseSharePackage(canOpen = () => true): Promise<void> {
  const path = await commands.sharePackage.pickSharePackagePath({});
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
      const paths = await commands.backup.takeOpenedFiles();
      for (const path of paths) {
        if (!queued(path)) waiting.push({ path, report });
      }
      void advance();
    };
    // 连续通知按顺序取走，避免后发的请求先返回。
    let taking = Promise.resolve();
    const take = () => {
      taking = taking.then(open).catch(report);
    };
    const unlisten = onOpenFilesRequested(take);
    void unlisten.then(take);
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);
}
