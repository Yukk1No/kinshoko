// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { Channel } from "@tauri-apps/api/core";
import type { EagleLibraryCandidate } from "../EagleLibraryCandidate";
import type { EagleLocationChoice } from "../EagleLocationChoice";
import type { ImportFolder } from "../ImportFolder";
import type { ImportOptions } from "../ImportOptions";
import type { ImportPreviewSession } from "../ImportPreviewSession";
import type { ImportSource } from "../ImportSource";
import type { ImportTaskSnapshot } from "../ImportTaskSnapshot";
import type { ImportUndoResult } from "../ImportUndoResult";
import type { NoArgs } from "./client";
import type { RecoveryReport } from "../RecoveryReport";
import type { SaveDestination } from "../SaveDestination";

export type ImportsCommands = {
  acknowledge_recovery: Command<"library", { libraryId: string; receiptId: string }, null>;
  cancel_import: Command<"library", { libraryId: string; taskId: string }, null>;
  close_import_preview: Command<"library", { sessionId?: string | null }, null>;
  confirm_eagle_location: Command<"library", { libraryId: string; path: string; choice: EagleLocationChoice }, null>;
  discover_eagle_libraries: Command<"library", NoArgs, Array<EagleLibraryCandidate>>;
  dismiss_import: Command<"library", { libraryId: string; taskId: string }, null>;
  import_backups: Command<"library", { source: ImportSource }, Array<string>>;
  import_contains_eagle: Command<"library", { source: ImportSource }, boolean>;
  import_tasks: Command<"library", NoArgs, Array<ImportTaskSnapshot>>;
  open_import_preview: Command<"library", { libraryId: string; taskId: string }, ImportPreviewSession>;
  pick_files: Command<"library", NoArgs, Array<string>>;
  pick_folder: Command<"library", NoArgs, string | null>;
  read_import_preview: Command<"library", { sessionId: string; itemId: string; targetPx: number; onChunk: Channel<ArrayBuffer | number[]> }, null>;
  recovery: Command<"library", { libraryId: string }, RecoveryReport>;
  start_import: Command<"library", { libraryId: string; source: ImportSource; folders?: Array<ImportFolder> | null; options?: ImportOptions | null; destination?: SaveDestination | null }, string>;
  undo_import_batch: Command<"library", { libraryId: string; taskId: string }, ImportUndoResult>;
};

const call = bind<ImportsCommands>("library");
export const imports = {
  acknowledgeRecovery: call("acknowledge_recovery"),
  cancelImport: call("cancel_import"),
  closeImportPreview: call("close_import_preview"),
  confirmEagleLocation: call("confirm_eagle_location"),
  discoverEagleLibraries: call("discover_eagle_libraries"),
  dismissImport: call("dismiss_import"),
  importBackups: call("import_backups"),
  importContainsEagle: call("import_contains_eagle"),
  importTasks: call("import_tasks"),
  openImportPreview: call("open_import_preview"),
  pickFiles: call("pick_files"),
  pickFolder: call("pick_folder"),
  readImportPreview: call("read_import_preview"),
  recovery: call("recovery"),
  startImport: call("start_import"),
  undoImportBatch: call("undo_import_batch"),
};
