// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { ApplicationSettingsPreview } from "../ApplicationSettingsPreview";
import type { ApplicationSettingsRestored } from "../ApplicationSettingsRestored";
import type { SettingsSource } from "../SettingsSource";

export type SettingsBackupCommands = {
  export_application_settings: Command<"library", { path: string }, null>;
  pick_application_settings: Command<"library", { save: boolean }, string | null>;
  preview_application_settings: Command<"library", { source: SettingsSource }, ApplicationSettingsPreview>;
  restore_application_settings: Command<"library", { source: SettingsSource; fingerprint: string }, ApplicationSettingsRestored>;
};

const call = bind<SettingsBackupCommands>("library");
export const settingsBackup = {
  exportApplicationSettings: call("export_application_settings"),
  pickApplicationSettings: call("pick_application_settings"),
  previewApplicationSettings: call("preview_application_settings"),
  restoreApplicationSettings: call("restore_application_settings"),
};
