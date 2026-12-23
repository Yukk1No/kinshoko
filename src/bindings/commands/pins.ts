// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { DeskLayoutPreview } from "../DeskLayoutPreview";
import type { DeskLayoutResult } from "../DeskLayoutResult";
import type { LayoutAction } from "../LayoutAction";
import type { NoArgs } from "./client";
import type { PinCaptureMode } from "../PinCaptureMode";
import type { PinNotice } from "../PinNotice";
import type { Region } from "../Region";
import type { ScreenRect } from "../ScreenRect";

export type PinsCommands = {
  pin_capture: Command<"desktop", { id: string; mode?: PinCaptureMode | null }, null>;
  pin_clipboard: Command<"desktop", NoArgs, null>;
  pin_menu_action: Command<"desktop", { pin: string; action: string; generation: number }, PinNotice | null>;
  pin_reference: Command<"desktop", { libraryId: string; imageId: string; crop?: Region | null; shown: ScreenRect; grayscale?: boolean | null }, null>;
  place_desk_layout: Command<"desktop", { groupId: string; token: string; action: LayoutAction }, DeskLayoutResult>;
  preview_desk_layout: Command<"desktop", { groupId: string }, DeskLayoutPreview | null>;
  show_pin_notice: Command<"desktop", { pin: string; text: string }, null>;
};

const call = bind<PinsCommands>("desktop");
export const pins = {
  pinCapture: call("pin_capture"),
  pinClipboard: call("pin_clipboard"),
  pinMenuAction: call("pin_menu_action"),
  pinReference: call("pin_reference"),
  placeDeskLayout: call("place_desk_layout"),
  previewDeskLayout: call("preview_desk_layout"),
  showPinNotice: call("show_pin_notice"),
};
