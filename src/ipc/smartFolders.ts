import { commands } from "../bindings/commands";
import type { DeletedSmartFolder } from "../bindings/DeletedSmartFolder";
import type { SearchInput } from "../bindings/SearchInput";

export const smartFolders = (libraryId: string) => commands.smartFolders.smartFolders({ libraryId });

export const invokeEagleSmartFolderConversion = (libraryId: string, enabled: boolean) =>
  commands.smartFolders.convertEagleSmartFolders({ libraryId, enabled });

export const smartFolderCounts = (libraryId: string, safeMode: boolean) =>
  commands.smartFolders.smartFolderCounts({ libraryId, safeMode });

export const createSmartFolder = (
  libraryId: string,
  name: string,
  parent: string | null,
  query: SearchInput,
  containingFolderId?: string | null,
) => commands.smartFolders.createSmartFolder({ libraryId, name, parent, query, containingFolderId });

export const renameSmartFolder = (libraryId: string, folderId: string, name: string) =>
  commands.smartFolders.renameSmartFolder({ libraryId, folderId, name });

export const updateSmartFolderQuery = (libraryId: string, folderId: string, query: SearchInput) =>
  commands.smartFolders.updateSmartFolderQuery({ libraryId, folderId, query });

export const moveSmartFolder = (
  libraryId: string,
  folderId: string,
  parent: string | null,
  position: number,
  containingFolderId?: string | null,
) => commands.smartFolders.moveSmartFolder({ libraryId, folderId, parent, position, containingFolderId });

export const deleteSmartFolder = (libraryId: string, folderId: string) =>
  commands.smartFolders.deleteSmartFolder({ libraryId, folderId });

export const restoreSmartFolder = (libraryId: string, deleted: DeletedSmartFolder) =>
  commands.smartFolders.restoreSmartFolder({ libraryId, deleted });
