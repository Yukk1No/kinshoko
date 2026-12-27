// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { BackupPreview } from "../BackupPreview";
import type { BackupStatus } from "../BackupStatus";
import type { NameRequest } from "../NameRequest";
import type { NoArgs } from "./client";
import type { OpenedPackage } from "../OpenedPackage";
import type { PackageExportReport } from "../PackageExportReport";
import type { PlannedName } from "../PlannedName";
import type { RestoreReport } from "../RestoreReport";
import type { RestoreSelection } from "../RestoreSelection";
import type { ScopeSelection } from "../ScopeSelection";
import type { SnapshotList } from "../SnapshotList";
import type { UnregisteredRestore } from "../UnregisteredRestore";

export type BackupCommands = {
  backup_preview: Command<"app", { selection: ScopeSelection }, BackupPreview>;
  backup_snapshots: Command<"app", NoArgs, SnapshotList>;
  backup_source_snapshots: Command<"app", { source: string }, SnapshotList>;
  backup_status: Command<"app", NoArgs, BackupStatus>;
  cancel_backup_file_export: Command<"app", NoArgs, null>;
  cancel_restore: Command<"app", NoArgs, null>;
  export_backup_file: Command<"app", { path: string; libraries?: Array<string> | null }, PackageExportReport>;
  forget_restore_registration: Command<"app", { restoreId: string; libraryId: string }, null>;
  open_package: Command<"app", { path: string }, OpenedPackage>;
  pick_backup_file: Command<"app", { save: boolean; fileName?: string | null }, string | null>;
  plan_restore_names: Command<"app", { into?: string | null; libraries: Array<NameRequest> }, Array<PlannedName>>;
  restore_backup: Command<"app", { snapshotId: string; into: string }, RestoreReport>;
  restore_backup_file: Command<"app", { path: string; packageId: string; selection: RestoreSelection; into: string }, RestoreReport>;
  restore_backup_source: Command<"app", { source: string; snapshotId: string; into: string }, RestoreReport>;
  retry_restore_registration: Command<"app", { restoreId: string; libraryIds: Array<string> }, UnregisteredRestore | null>;
  set_backup_selection: Command<"app", { selection: ScopeSelection }, BackupStatus>;
  set_backup_target: Command<"app", { target?: string | null }, BackupStatus>;
  start_backup: Command<"app", NoArgs, null>;
  take_opened_files: Command<"app", NoArgs, Array<string>>;
};

const call = bind<BackupCommands>("app");
export const backup = {
  backupPreview: call("backup_preview"),
  backupSnapshots: call("backup_snapshots"),
  backupSourceSnapshots: call("backup_source_snapshots"),
  backupStatus: call("backup_status"),
  cancelBackupFileExport: call("cancel_backup_file_export"),
  cancelRestore: call("cancel_restore"),
  exportBackupFile: call("export_backup_file"),
  forgetRestoreRegistration: call("forget_restore_registration"),
  openPackage: call("open_package"),
  pickBackupFile: call("pick_backup_file"),
  planRestoreNames: call("plan_restore_names"),
  restoreBackup: call("restore_backup"),
  restoreBackupFile: call("restore_backup_file"),
  restoreBackupSource: call("restore_backup_source"),
  retryRestoreRegistration: call("retry_restore_registration"),
  setBackupSelection: call("set_backup_selection"),
  setBackupTarget: call("set_backup_target"),
  startBackup: call("start_backup"),
  takeOpenedFiles: call("take_opened_files"),
};
