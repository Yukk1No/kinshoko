import { useCallback, useState } from "react";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
import { useWorkspaceDirectories } from "../library/workspaceDirectoriesMirror";
import { folderPath } from "../library/WorkspacePaneRows";

/** 只看文件夹本身的范围换成连同子文件夹（#608）。 */
export function withSubfolders(scope: WorkspaceScope): WorkspaceScope {
  return scope.kind === "library" && scope.scope.kind === "folder"
    ? { ...scope, scope: { kind: "folderTree", id: scope.scope.id } }
    : scope;
}

const key = "kinshoko.workspace.scope";
const all: WorkspaceScope = { kind: "all" };
type Remembered = { libraryId: string; folderId: string | null; safe: boolean };

function readScope(): Remembered | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof saved?.libraryId !== "string" || !saved.libraryId || typeof saved.safe !== "boolean") return null;
    if (saved.folderId !== null && (typeof saved.folderId !== "string" || !saved.folderId)) return null;
    return saved;
  } catch {
    return null;
  }
}

function rememberScope(next: WorkspaceScope, safe: boolean) {
  try {
    if (next.kind === "all") localStorage.removeItem(key);
    if (next.kind !== "library") return;
    const { libraryId, scope } = next;
    if (scope.kind !== "all" && scope.kind !== "folder" && scope.kind !== "folderTree") return;
    const folderId = scope.kind === "all" ? null : scope.id;
    localStorage.setItem(key, JSON.stringify({ libraryId, folderId, safe } satisfies Remembered));
  } catch {
    // 存储不可用时仍能正常切换范围。
  }
}

export function useWorkspaceScope(safe: boolean, searching: boolean) {
  const [saved] = useState(readScope);
  // null 只表示首次核验中。任何新导航都会结束等待，晚到的目录不再接管范围。
  const [scope, setScopeState] = useState<WorkspaceScope | null>(saved ? null : all);
  // 主窗口在设置首读前暂按开启处理，不能用这个临时值判定视角已变。
  const setting = useBackendMirror(safeModeMirror, SAFE_MODE_KEY, scope === null);
  const waitingForLens = !searching && setting.value === null && setting.error === null;
  const restore =
    scope === null && !searching && setting.error === null && setting.value?.on === safe && saved?.safe === safe;
  const dirs = useWorkspaceDirectories(safe, restore);
  if (scope === null && !waitingForLens) {
    if (!restore || dirs.error !== null) setScopeState(all);
    else if (dirs.value && !dirs.refreshing) {
      const { libraryId, folderId } = saved;
      const provider = dirs.value.providers.find((p) => p.registration.library.id === libraryId);
      if (
        !provider?.sidebar ||
        provider.registration.unavailable ||
        (folderId !== null && !folderPath(provider.sidebar.folders, folderId))
      ) {
        setScopeState(all);
      } else {
        setScopeState({
          kind: "library",
          libraryId,
          scope: folderId === null ? { kind: "all" } : { kind: "folderTree", id: folderId },
        });
      }
    }
  }
  const setWorkspaceScope = useCallback((next: WorkspaceScope) => setScopeState(withSubfolders(next)), []);
  const selectWorkspaceScope = useCallback(
    (next: WorkspaceScope) => {
      rememberScope(next, safe);
      setWorkspaceScope(next);
    },
    [safe, setWorkspaceScope],
  );
  return { workspaceScope: scope ?? all, restoringScope: scope === null, setWorkspaceScope, selectWorkspaceScope };
}
