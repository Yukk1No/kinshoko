// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { NoArgs } from "./client";
import type { ShellSettingsView } from "../ShellSettingsView";
import type { UpdateChannel } from "../UpdateChannel";
import type { UpdateStatus } from "../UpdateStatus";

export type UpdaterCommands = {
  check_update: Command<"app", NoArgs, UpdateStatus>;
  install_update: Command<"app", { version: string }, null>;
  set_update_channel: Command<"app", { channel: UpdateChannel }, ShellSettingsView>;
  update_status: Command<"app", NoArgs, UpdateStatus>;
};

const call = bind<UpdaterCommands>("app");
export const updater = {
  checkUpdate: call("check_update"),
  installUpdate: call("install_update"),
  setUpdateChannel: call("set_update_channel"),
  updateStatus: call("update_status"),
};
