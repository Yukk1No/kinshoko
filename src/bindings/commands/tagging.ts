// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { Device } from "../Device";
import type { ModelChoice } from "../ModelChoice";
import type { NoArgs } from "./client";
import type { TaggingSnapshot } from "../TaggingSnapshot";

export type TaggingCommands = {
  tagging_cancel_download: Command<"app", NoArgs, null>;
  tagging_download: Command<"app", NoArgs, null>;
  tagging_import_package: Command<"app", { path: string }, ModelChoice>;
  tagging_models: Command<"app", NoArgs, ModelChoice>;
  tagging_pause: Command<"app", NoArgs, null>;
  tagging_pick_package: Command<"app", NoArgs, string | null>;
  tagging_resume: Command<"app", NoArgs, null>;
  tagging_retry_failed: Command<"app", NoArgs, null>;
  tagging_set_device: Command<"app", { device?: Device | null }, ModelChoice>;
  tagging_status: Command<"app", NoArgs, TaggingSnapshot>;
};

const call = bind<TaggingCommands>("app");
export const tagging = {
  taggingCancelDownload: call("tagging_cancel_download"),
  taggingDownload: call("tagging_download"),
  taggingImportPackage: call("tagging_import_package"),
  taggingModels: call("tagging_models"),
  taggingPause: call("tagging_pause"),
  taggingPickPackage: call("tagging_pick_package"),
  taggingResume: call("tagging_resume"),
  taggingRetryFailed: call("tagging_retry_failed"),
  taggingSetDevice: call("tagging_set_device"),
  taggingStatus: call("tagging_status"),
};
