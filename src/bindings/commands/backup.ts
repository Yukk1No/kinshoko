// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { BackupPreview } from "../BackupPreview";
import type { BackupStatus } from "../BackupStatus";
import type { NoArgs } from "./client";
import type { RestoreReport } from "../RestoreReport";
import type { ScopeSelection } from "../ScopeSelection";
import type { SnapshotSummary } from "../SnapshotSummary";

export type BackupCommands = {
  backup_preview: Command<"app", { selection: ScopeSelection }, BackupPreview>;
  backup_snapshots: Command<"app", NoArgs, Array<SnapshotSummary>>;
  backup_source_snapshots: Command<"app", { source: string }, Array<SnapshotSummary>>;
  backup_status: Command<"app", NoArgs, BackupStatus>;
  restore_backup: Command<"app", { snapshotId: string; into: string }, RestoreReport>;
  restore_backup_source: Command<"app", { source: string; snapshotId: string; into: string }, RestoreReport>;
  set_backup_selection: Command<"app", { selection: ScopeSelection }, BackupStatus>;
  set_backup_target: Command<"app", { target?: string | null }, BackupStatus>;
  start_backup: Command<"app", NoArgs, null>;
};

const call = bind<BackupCommands>("app");
export const backup = {
  backupPreview: call("backup_preview"),
  backupSnapshots: call("backup_snapshots"),
  backupSourceSnapshots: call("backup_source_snapshots"),
  backupStatus: call("backup_status"),
  restoreBackup: call("restore_backup"),
  restoreBackupSource: call("restore_backup_source"),
  setBackupSelection: call("set_backup_selection"),
  setBackupTarget: call("set_backup_target"),
  startBackup: call("start_backup"),
};
