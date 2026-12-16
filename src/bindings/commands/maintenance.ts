// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { Channel } from "@tauri-apps/api/core";
import type { LibraryInfo } from "../LibraryInfo";
import type { PackageProgress } from "../PackageProgress";
import type { RegisteredLibrary } from "../RegisteredLibrary";

export type MaintenanceCommands = {
  cancel_library_move: Command<"library", { token: string }, null>;
  inspect_library: Command<"library", { root: string }, LibraryInfo>;
  move_library: Command<"library", { library: RegisteredLibrary; parent: string; folder: string; token: string; onProgress: Channel<PackageProgress> }, RegisteredLibrary>;
  upgrade_library: Command<"library", { library: RegisteredLibrary; selected: boolean }, string | null>;
};

const call = bind<MaintenanceCommands>("library");
export const maintenance = {
  cancelLibraryMove: call("cancel_library_move"),
  inspectLibrary: call("inspect_library"),
  moveLibrary: call("move_library"),
  upgradeLibrary: call("upgrade_library"),
};
