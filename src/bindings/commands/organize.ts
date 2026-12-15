// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { DeletedFolders } from "../DeletedFolders";
import type { ImageDetail } from "../ImageDetail";
import type { ImageEdit } from "../ImageEdit";
import type { LibraryBatchFailure } from "../LibraryBatchFailure";
import type { LibraryDeletePreview } from "../LibraryDeletePreview";
import type { LibraryDeleteToken } from "../LibraryDeleteToken";
import type { LibraryTarget } from "../LibraryTarget";
import type { PermanentDeletePreview } from "../PermanentDeletePreview";

export type OrganizeCommands = {
  create_folder: Command<"library", { libraryId: string; name: string; parent?: string | null }, string>;
  delete_folder: Command<"library", { libraryId: string; folderId: string }, DeletedFolders>;
  edit: Command<"library", { libraryId: string; ids: Array<string>; edits: Array<ImageEdit> }, Array<ImageDetail>>;
  move_folder: Command<"library", { libraryId: string; folderId: string; parent?: string | null; position: number }, null>;
  permanent_delete: Command<"library", { libraryId: string; ids: Array<string>; token: string }, null>;
  permanent_delete_batch: Command<"library", { groups: Array<LibraryDeleteToken> }, Array<LibraryBatchFailure>>;
  preview_empty_trash: Command<"library", { libraryId: string }, PermanentDeletePreview>;
  preview_empty_trash_batch: Command<"library", { libraryIds: Array<string> }, Array<LibraryDeletePreview>>;
  preview_permanent_delete: Command<"library", { libraryId: string; ids: Array<string> }, PermanentDeletePreview>;
  preview_permanent_delete_batch: Command<"library", { targets: Array<LibraryTarget> }, Array<LibraryDeletePreview>>;
  rename_folder: Command<"library", { libraryId: string; folderId: string; name: string }, null>;
  restore_folder: Command<"library", { libraryId: string; deleted: DeletedFolders }, null>;
};

const call = bind<OrganizeCommands>("library");
export const organize = {
  createFolder: call("create_folder"),
  deleteFolder: call("delete_folder"),
  edit: call("edit"),
  moveFolder: call("move_folder"),
  permanentDelete: call("permanent_delete"),
  permanentDeleteBatch: call("permanent_delete_batch"),
  previewEmptyTrash: call("preview_empty_trash"),
  previewEmptyTrashBatch: call("preview_empty_trash_batch"),
  previewPermanentDelete: call("preview_permanent_delete"),
  previewPermanentDeleteBatch: call("preview_permanent_delete_batch"),
  renameFolder: call("rename_folder"),
  restoreFolder: call("restore_folder"),
};
