import { useCallback, useState } from "react";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";

/** 只看文件夹本身的范围换成连同子文件夹（#608）。 */
export function withSubfolders(scope: WorkspaceScope): WorkspaceScope {
  return scope.kind === "library" && scope.scope.kind === "folder"
    ? { ...scope, scope: { kind: "folderTree", id: scope.scope.id } }
    : scope;
}

export function useWorkspaceScope() {
  const [workspaceScope, setScopeState] = useState<WorkspaceScope>({ kind: "all" });
  const setWorkspaceScope = useCallback((next: WorkspaceScope) => setScopeState(withSubfolders(next)), []);
  return { workspaceScope, setWorkspaceScope };
}
