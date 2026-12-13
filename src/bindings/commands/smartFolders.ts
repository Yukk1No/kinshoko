// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { DeletedSmartFolder } from "../DeletedSmartFolder";
import type { EagleSmartFolderReport } from "../EagleSmartFolderReport";
import type { SearchInput } from "../SearchInput";
import type { SmartFolder } from "../SmartFolder";
import type { SmartFolderCount } from "../SmartFolderCount";

export type SmartFoldersCommands = {
  convert_eagle_smart_folders: Command<"library", { libraryId: string; enabled: boolean }, Array<EagleSmartFolderReport>>;
  create_smart_folder: Command<"library", { libraryId: string; name: string; parent?: string | null; containingFolderId?: string | null; query: SearchInput }, string>;
  delete_smart_folder: Command<"library", { libraryId: string; folderId: string }, DeletedSmartFolder>;
  move_smart_folder: Command<"library", { libraryId: string; folderId: string; parent?: string | null; containingFolderId?: string | null; position: number }, null>;
  rename_smart_folder: Command<"library", { libraryId: string; folderId: string; name: string }, null>;
  restore_smart_folder: Command<"library", { libraryId: string; deleted: DeletedSmartFolder }, null>;
  smart_folder_counts: Command<"library", { libraryId: string; safeMode: boolean }, Array<SmartFolderCount>>;
  smart_folders: Command<"library", { libraryId: string }, Array<SmartFolder>>;
  update_smart_folder_query: Command<"library", { libraryId: string; folderId: string; query: SearchInput }, null>;
};

const call = bind<SmartFoldersCommands>("library");
export const smartFolders = {
  convertEagleSmartFolders: call("convert_eagle_smart_folders"),
  createSmartFolder: call("create_smart_folder"),
  deleteSmartFolder: call("delete_smart_folder"),
  moveSmartFolder: call("move_smart_folder"),
  renameSmartFolder: call("rename_smart_folder"),
  restoreSmartFolder: call("restore_smart_folder"),
  smartFolderCounts: call("smart_folder_counts"),
  smartFolders: call("smart_folders"),
  updateSmartFolderQuery: call("update_smart_folder_query"),
};
