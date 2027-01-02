// Generated from the Rust IPC contract. Do not edit.
import { app, type AppCommands } from "./app";
import { backup, type BackupCommands } from "./backup";
import { capture, type CaptureCommands } from "./capture";
import { colors, type ColorsCommands } from "./colors";
import { desktop, type DesktopCommands } from "./desktop";
import { diagnostics, type DiagnosticsCommands } from "./diagnostics";
import { fidelityGate, type FidelityGateCommands } from "./fidelityGate";
import { groups, type GroupsCommands } from "./groups";
import { imports, type ImportsCommands } from "./imports";
import { library, type LibraryCommands } from "./library";
import { maintenance, type MaintenanceCommands } from "./maintenance";
import { onboarding, type OnboardingCommands } from "./onboarding";
import { organize, type OrganizeCommands } from "./organize";
import { pins, type PinsCommands } from "./pins";
import { settingsBackup, type SettingsBackupCommands } from "./settingsBackup";
import { sharePackage, type SharePackageCommands } from "./sharePackage";
import { smartFolders, type SmartFoldersCommands } from "./smartFolders";
import { subscription, type SubscriptionCommands } from "./subscription";
import { tagging, type TaggingCommands } from "./tagging";
import { tags, type TagsCommands } from "./tags";
import { updater, type UpdaterCommands } from "./updater";
import { workspace, type WorkspaceCommands } from "./workspace";

export type CommandMap =
  AppCommands &
  BackupCommands &
  CaptureCommands &
  ColorsCommands &
  DesktopCommands &
  DiagnosticsCommands &
  FidelityGateCommands &
  GroupsCommands &
  ImportsCommands &
  LibraryCommands &
  MaintenanceCommands &
  OnboardingCommands &
  OrganizeCommands &
  PinsCommands &
  SettingsBackupCommands &
  SharePackageCommands &
  SmartFoldersCommands &
  SubscriptionCommands &
  TaggingCommands &
  TagsCommands &
  UpdaterCommands &
  WorkspaceCommands;

export const commands = { app, backup, capture, colors, desktop, diagnostics, fidelityGate, groups, imports, library, maintenance, onboarding, organize, pins, settingsBackup, sharePackage, smartFolders, subscription, tagging, tags, updater, workspace };
