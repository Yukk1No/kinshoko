// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { CaptureAction } from "../CaptureAction";
import type { CaptureReferenceFrame } from "../CaptureReferenceFrame";
import type { FrozenScreen } from "../FrozenScreen";
import type { NoArgs } from "./client";
import type { OriginalPixels } from "../OriginalPixels";
import type { Region } from "../Region";

export type CaptureCommands = {
  cancel_capture: Command<"desktop", { token: string }, null>;
  capture_readout: Command<"desktop", { region: Region; token: string }, OriginalPixels | null>;
  capture_ready: Command<"desktop", { token: string }, null>;
  finish_capture: Command<"desktop", { region: Region; action: CaptureAction; token: string }, null>;
  frozen_screen: Command<"desktop", NoArgs, FrozenScreen | null>;
  report_capture_references: Command<"desktop", { request: string; frame: CaptureReferenceFrame }, null>;
  start_capture: Command<"desktop", NoArgs, null>;
};

const call = bind<CaptureCommands>("desktop");
export const capture = {
  cancelCapture: call("cancel_capture"),
  captureReadout: call("capture_readout"),
  captureReady: call("capture_ready"),
  finishCapture: call("finish_capture"),
  frozenScreen: call("frozen_screen"),
  reportCaptureReferences: call("report_capture_references"),
  startCapture: call("start_capture"),
};
