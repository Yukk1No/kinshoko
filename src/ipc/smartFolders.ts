import { commands } from "../bindings/commands";
import type { DeletedSmartFolder } from "../bindings/DeletedSmartFolder";
import type { SmartFolderScope } from "../bindings/SmartFolderScope";
import type { SmartFolderEdit } from "../bindings/SmartFolderEdit";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";

export const smartFolders = (libraryId: string) => commands.smartFolders.smartFolders({ libraryId });

export const invokeEagleSmartFolderConversion = (libraryId: string, enabled: boolean) =>
  commands.smartFolders.convertEagleSmartFolders({ libraryId, enabled });

export const smartFolderCounts = (libraryId: string, safeMode: boolean) =>
  commands.smartFolders.smartFolderCounts({ libraryId, safeMode });

export const createSmartFolder = (libraryId: string, edit: SmartFolderEdit) =>
  commands.smartFolders.createSmartFolder({ libraryId, edit });

export const renameSmartFolder = (libraryId: string, folderId: string, name: string) =>
  commands.smartFolders.renameSmartFolder({ libraryId, folderId, name });

/** 名称、位置、范围与条件一次写入：有一样写不进就都不改。 */
export const editSmartFolder = (libraryId: string, folderId: string, expectedToken: string, edit: SmartFolderEdit) =>
  commands.smartFolders.editSmartFolder({ libraryId, folderId, expectedToken, edit });

/** 这个范围里常见的标签，每个带着选它以后有几张、最新的三张。 */
export const smartFolderCommonTags = (
  scope: WorkspaceScope,
  lang: string,
  limit: number,
  exact: boolean,
  safeMode: boolean,
) => commands.smartFolders.smartFolderCommonTags({ scope, lang, limit, exact, safeMode });

export const moveSmartFolder = (
  libraryId: string,
  folderId: string,
  expectedToken: string,
  parent: string | null,
  position: number,
  containingFolderId?: string | null,
) =>
  commands.smartFolders.moveSmartFolder({ libraryId, folderId, expectedToken, parent, position, containingFolderId });

export const deleteSmartFolder = (libraryId: string, folderId: string) =>
  commands.smartFolders.deleteSmartFolder({ libraryId, folderId });

export const restoreSmartFolder = (libraryId: string, deleted: DeletedSmartFolder) =>
  commands.smartFolders.restoreSmartFolder({ libraryId, deleted });

export const setSmartFolderScope = (
  libraryId: string,
  folderId: string,
  expectedToken: string,
  scope: SmartFolderScope,
) => commands.smartFolders.setSmartFolderScope({ libraryId, folderId, expectedToken, scope });
