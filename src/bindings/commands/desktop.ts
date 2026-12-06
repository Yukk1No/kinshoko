// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { CaptureEntry } from "../CaptureEntry";
import type { CollectedCapture } from "../CollectedCapture";
import type { NoArgs } from "./client";
import type { OpenInKinshoko } from "../OpenInKinshoko";
import type { PinMenuOpen } from "../PinMenuOpen";
import type { SaveDestination } from "../SaveDestination";

export type DesktopCommands = {
  capture_history: Command<"desktop", NoArgs, Array<CaptureEntry>>;
  clipboard_has_image: Command<"desktop", NoArgs, boolean>;
  close_desktop_menu: Command<"desktop", { generation: number }, null>;
  collect_capture: Command<"desktop", { id: string; destination: SaveDestination }, CollectedCapture>;
  copy_capture: Command<"desktop", { id: string }, null>;
  copy_reference_image: Command<"desktop", { libraryId: string; imageId: string }, null>;
  delete_capture: Command<"desktop", { id: string }, null>;
  desktop_menu: Command<"desktop", NoArgs, PinMenuOpen | null>;
  desktop_menu_shown: Command<"desktop", { generation: number }, null>;
  edge_hide: Command<"desktop", NoArgs, null>;
  reveal_library: Command<"desktop", { libraryId: string }, null>;
  reveal_reference_image: Command<"desktop", { libraryId: string; imageId: string }, null>;
  stage_clipboard_import: Command<"desktop", NoArgs, string>;
  stage_dropped_image: Command<"desktop", ArrayBuffer | Uint8Array, string>;
  take_collection_request: Command<"desktop", NoArgs, string | null>;
  take_open_request: Command<"desktop", NoArgs, OpenInKinshoko | null>;
};

const call = bind<DesktopCommands>("desktop");
export const desktop = {
  captureHistory: call("capture_history"),
  clipboardHasImage: call("clipboard_has_image"),
  closeDesktopMenu: call("close_desktop_menu"),
  collectCapture: call("collect_capture"),
  copyCapture: call("copy_capture"),
  copyReferenceImage: call("copy_reference_image"),
  deleteCapture: call("delete_capture"),
  desktopMenu: call("desktop_menu"),
  desktopMenuShown: call("desktop_menu_shown"),
  edgeHide: call("edge_hide"),
  revealLibrary: call("reveal_library"),
  revealReferenceImage: call("reveal_reference_image"),
  stageClipboardImport: call("stage_clipboard_import"),
  stageDroppedImage: call("stage_dropped_image"),
  takeCollectionRequest: call("take_collection_request"),
  takeOpenRequest: call("take_open_request"),
};
