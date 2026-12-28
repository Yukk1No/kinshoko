import type { SmartFolder } from "../bindings/SmartFolder";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { smartFoldersMirror } from "../state/smartFolders";
import { scopeKey, scopeTargets } from "./smartFolderScope";
import { mixedTree } from "./smartFolderTree";
import { useWorkspaceDirectories } from "./workspaceDirectoriesMirror";

/** 智能文件夹从哪里收图、现在能不能用。侧栏读的是同一份目录，读取失败不另报。 */
export function useSmartFolderScope(folder: SmartFolder, libraryId: string, safe: boolean) {
  const provider = useWorkspaceDirectories(safe).value?.providers.find((p) => p.registration.library.id === libraryId);
  const rows = useBackendMirror(smartFoldersMirror, libraryId).value;
  const folders = provider?.sidebar?.folders;
  const target =
    folders && rows ? scopeTargets(mixedTree(folders, rows).forest).get(scopeKey(folder.scope)) : undefined;
  return {
    offline: !!provider?.registration.unavailable,
    /** 原来的范围用不了：文件夹删掉了，或它依赖的智能文件夹自己的范围没了。 */
    invalid: folder.scopeBase.kind === "unavailable",
    /** 目录读到了没有；没读到时还不知道范围叫什么。 */
    known: !!folders && !!rows,
    target,
  };
}
