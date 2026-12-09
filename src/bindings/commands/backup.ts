// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { BackupPackageView } from "../BackupPackageView";
import type { BackupPreview } from "../BackupPreview";
import type { BackupStatus } from "../BackupStatus";
import type { ExtractedSettings } from "../ExtractedSettings";
import type { NoArgs } from "./client";
import type { PackageExportReport } from "../PackageExportReport";
import type { RestoreReport } from "../RestoreReport";
import type { RestoreSelection } from "../RestoreSelection";
import type { ScopeSelection } from "../ScopeSelection";
import type { SnapshotSummary } from "../SnapshotSummary";

export type BackupCommands = {
  backup_file_settings: Command<"app", { path: string; packageId: string }, ExtractedSettings>;
  backup_preview: Command<"app", { selection: ScopeSelection }, BackupPreview>;
  backup_snapshots: Command<"app", NoArgs, Array<SnapshotSummary>>;
  backup_source_snapshots: Command<"app", { source: string }, Array<SnapshotSummary>>;
  backup_status: Command<"app", NoArgs, BackupStatus>;
  cancel_backup_file_export: Command<"app", NoArgs, null>;
  export_backup_file: Command<"app", { path: string; libraries?: Array<string> | null }, PackageExportReport>;
  open_backup_file: Command<"app", { path: string }, BackupPackageView>;
  pick_backup_file: Command<"app", { save: boolean; fileName?: string | null }, string | null>;
  restore_backup: Command<"app", { snapshotId: string; into: string }, RestoreReport>;
  restore_backup_file: Command<"app", { path: string; packageId: string; selection: RestoreSelection; into: string }, RestoreReport>;
  restore_backup_source: Command<"app", { source: string; snapshotId: string; into: string }, RestoreReport>;
  set_backup_selection: Command<"app", { selection: ScopeSelection }, BackupStatus>;
  set_backup_target: Command<"app", { target?: string | null }, BackupStatus>;
  start_backup: Command<"app", NoArgs, null>;
};

const call = bind<BackupCommands>("app");
export const backup = {
  backupFileSettings: call("backup_file_settings"),
  backupPreview: call("backup_preview"),
  backupSnapshots: call("backup_snapshots"),
  backupSourceSnapshots: call("backup_source_snapshots"),
  backupStatus: call("backup_status"),
  cancelBackupFileExport: call("cancel_backup_file_export"),
  exportBackupFile: call("export_backup_file"),
  openBackupFile: call("open_backup_file"),
  pickBackupFile: call("pick_backup_file"),
  restoreBackup: call("restore_backup"),
  restoreBackupFile: call("restore_backup_file"),
  restoreBackupSource: call("restore_backup_source"),
  setBackupSelection: call("set_backup_selection"),
  setBackupTarget: call("set_backup_target"),
  startBackup: call("start_backup"),
};
