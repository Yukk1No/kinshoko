import type { SmartFolder } from "../bindings/SmartFolder";
import type { SmartFolderScope } from "../bindings/SmartFolderScope";

/** 仅给直接挪动的行建议。仅在缩小全库范围时要求普通目标有可见成员。 */
export function suggestScope(
  folder: SmartFolder,
  parent: string | null,
  intoSmart: boolean,
  members: number | undefined,
): SmartFolderScope | null {
  if (folder.scopeBase.kind === "unavailable") return null;
  const unchanged = intoSmart ? parent === folder.parentId : folder.parentId === null && parent === folder.folderId;
  if (unchanged) return null;
  if (folder.scope.kind === "library") {
    return !intoSmart && parent !== null && (members ?? 0) > 0 ? { kind: "folder", id: parent } : null;
  }
  const atScope = folder.scope.id === parent && (folder.scope.kind === "smartFolder") === intoSmart;
  return atScope ? null : { kind: "library" };
}
