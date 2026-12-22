// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { CommonTag } from "../CommonTag";
import type { DeletedSmartFolder } from "../DeletedSmartFolder";
import type { EagleSmartFolderReport } from "../EagleSmartFolderReport";
import type { SearchInput } from "../SearchInput";
import type { SmartFolder } from "../SmartFolder";
import type { SmartFolderCount } from "../SmartFolderCount";
import type { SmartFolderEdit } from "../SmartFolderEdit";
import type { WorkspaceScope } from "../WorkspaceScope";

export type SmartFoldersCommands = {
  convert_eagle_smart_folders: Command<"library", { libraryId: string; enabled: boolean }, Array<EagleSmartFolderReport>>;
  create_smart_folder: Command<"library", { libraryId: string; name: string; parent?: string | null; containingFolderId?: string | null; query: SearchInput }, string>;
  delete_smart_folder: Command<"library", { libraryId: string; folderId: string }, DeletedSmartFolder>;
  edit_smart_folder: Command<"library", { libraryId: string; folderId: string; edit: SmartFolderEdit }, null>;
  move_smart_folder: Command<"library", { libraryId: string; folderId: string; parent?: string | null; containingFolderId?: string | null; position: number }, null>;
  rename_smart_folder: Command<"library", { libraryId: string; folderId: string; name: string }, null>;
  restore_smart_folder: Command<"library", { libraryId: string; deleted: DeletedSmartFolder }, null>;
  smart_folder_common_tags: Command<"library", { scope: WorkspaceScope; lang: string; limit: number; exact: boolean; safeMode: boolean }, Array<CommonTag>>;
  smart_folder_counts: Command<"library", { libraryId: string; safeMode: boolean }, Array<SmartFolderCount>>;
  smart_folders: Command<"library", { libraryId: string }, Array<SmartFolder>>;
};

const call = bind<SmartFoldersCommands>("library");
export const smartFolders = {
  convertEagleSmartFolders: call("convert_eagle_smart_folders"),
  createSmartFolder: call("create_smart_folder"),
  deleteSmartFolder: call("delete_smart_folder"),
  editSmartFolder: call("edit_smart_folder"),
  moveSmartFolder: call("move_smart_folder"),
  renameSmartFolder: call("rename_smart_folder"),
  restoreSmartFolder: call("restore_smart_folder"),
  smartFolderCommonTags: call("smart_folder_common_tags"),
  smartFolderCounts: call("smart_folder_counts"),
  smartFolders: call("smart_folders"),
};
