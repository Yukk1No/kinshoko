import type { SmartFolder } from "../bindings/SmartFolder";
import type { SmartFolderScope } from "../bindings/SmartFolderScope";

/** 仅给直接挪动的行建议。普通目标必须有可见成员，移进智能夹不建议。 */
export function suggestScope(
  folder: SmartFolder,
  parent: string | null,
  intoSmart: boolean,
  members: number | undefined,
): SmartFolderScope | null {
  if (folder.scopeBase.kind === "unavailable" || parent === (folder.parentId ?? folder.folderId) || intoSmart)
    return null;
  if (parent !== null && (members ?? 0) <= 0) return null;
  if (folder.scope.kind === "library") return parent === null ? null : { kind: "folder", id: parent };
  if (folder.scope.kind === "folder" && folder.scope.id === parent) return null;
  return { kind: "library" };
}
