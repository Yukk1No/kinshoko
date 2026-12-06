// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { AppInfo } from "../AppInfo";
import type { DoubleClick } from "./shellTypes";
import type { Level } from "./shellTypes";
import type { NoArgs } from "./client";
import type { SettingChange } from "../SettingChange";
import type { ShellSettingsView } from "../ShellSettingsView";
import type { ShortcutAction } from "../ShortcutAction";
import type { StartupStep } from "./shellTypes";

export type AppCommands = {
  app_info: Command<"app", NoArgs, AppInfo>;
  change_setting: Command<"app", { change: SettingChange }, ShellSettingsView>;
  clear_run_log: Command<"app", NoArgs, null>;
  double_click: Command<"app", NoArgs, DoubleClick | null>;
  file_drop_ack: Command<"app", NoArgs, null>;
  interface_language: Command<"app", NoArgs, string>;
  interface_language_choice: Command<"app", NoArgs, string>;
  log_frontend: Command<"app", { level: Level; message: string }, null>;
  log_timing: Command<"app", { step: StartupStep; ms: number }, null>;
  rebind_shortcut: Command<"app", { action: ShortcutAction; accelerator?: string | null }, ShellSettingsView>;
  set_interface_language: Command<"app", { lang: string }, string>;
  set_run_log: Command<"app", { on: boolean }, ShellSettingsView>;
  set_shortcuts_paused: Command<"app", { paused: boolean }, ShellSettingsView>;
  set_ui_scale: Command<"app", { percent: number }, number>;
  shell_settings: Command<"app", NoArgs, ShellSettingsView>;
  ui_scale: Command<"app", NoArgs, number>;
};

const call = bind<AppCommands>("app");
export const app = {
  appInfo: call("app_info"),
  changeSetting: call("change_setting"),
  clearRunLog: call("clear_run_log"),
  doubleClick: call("double_click"),
  fileDropAck: call("file_drop_ack"),
  interfaceLanguage: call("interface_language"),
  interfaceLanguageChoice: call("interface_language_choice"),
  logFrontend: call("log_frontend"),
  logTiming: call("log_timing"),
  rebindShortcut: call("rebind_shortcut"),
  setInterfaceLanguage: call("set_interface_language"),
  setRunLog: call("set_run_log"),
  setShortcutsPaused: call("set_shortcuts_paused"),
  setUiScale: call("set_ui_scale"),
  shellSettings: call("shell_settings"),
  uiScale: call("ui_scale"),
};
