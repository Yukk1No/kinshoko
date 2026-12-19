// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { NoArgs } from "./client";
import type { RuntimeCapabilities } from "../RuntimeCapabilities";
import type { RuntimeStatus } from "../RuntimeStatus";

export type DiagnosticsCommands = {
  diagnostics_report: Command<"app", { runtime?: RuntimeCapabilities | null }, string>;
  export_diagnostics: Command<"app", { runtime?: RuntimeCapabilities | null; pinSession?: number | null }, boolean>;
  open_runtime_update: Command<"app", NoArgs, null>;
  pin_diagnostics: Command<"app", { action: string }, number>;
  runtime_status: Command<"app", { runtime: RuntimeCapabilities }, RuntimeStatus>;
};

const call = bind<DiagnosticsCommands>("app");
export const diagnostics = {
  diagnosticsReport: call("diagnostics_report"),
  exportDiagnostics: call("export_diagnostics"),
  openRuntimeUpdate: call("open_runtime_update"),
  pinDiagnostics: call("pin_diagnostics"),
  runtimeStatus: call("runtime_status"),
};
