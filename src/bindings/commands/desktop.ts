// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { CaptureCollectReceipt } from "../CaptureCollectReceipt";
import type { CaptureEntry } from "../CaptureEntry";
import type { CaptureMoveReceipt } from "../CaptureMoveReceipt";
import type { CollectedCapture } from "../CollectedCapture";
import type { DeleteReceipt } from "../DeleteReceipt";
import type { NoArgs } from "./client";
import type { OpenInKinshoko } from "../OpenInKinshoko";
import type { PinMenuOpen } from "../PinMenuOpen";
import type { SaveDestination } from "../SaveDestination";
import type { UndoReceipt } from "../UndoReceipt";

export type DesktopCommands = {
  capture_history: Command<"desktop", NoArgs, Array<CaptureEntry>>;
  clear_uncollected_captures: Command<"desktop", NoArgs, DeleteReceipt>;
  clipboard_has_image: Command<"desktop", NoArgs, boolean>;
  close_desktop_menu: Command<"desktop", { generation: number }, null>;
  collect_capture: Command<"desktop", { id: string; destination: SaveDestination }, CollectedCapture>;
  collect_captures: Command<"desktop", { ids: Array<string>; destination?: SaveDestination | null; requestId: string }, CaptureCollectReceipt>;
  copy_capture: Command<"desktop", { id: string }, null>;
  copy_reference_image: Command<"desktop", { libraryId: string; imageId: string }, null>;
  delete_captures: Command<"desktop", { ids: Array<string> }, DeleteReceipt>;
  desktop_menu: Command<"desktop", NoArgs, PinMenuOpen | null>;
  desktop_menu_shown: Command<"desktop", { generation: number }, null>;
  edge_hide: Command<"desktop", NoArgs, null>;
  forget_capture_undo: Command<"desktop", { token: string }, null>;
  move_collected_capture: Command<"desktop", { placementId: string; destination: SaveDestination; requestId: string }, CaptureMoveReceipt>;
  report_in_page_shortcut: Command<"desktop", { request: string; handled: boolean }, boolean>;
  reveal_library: Command<"desktop", { libraryId: string }, null>;
  reveal_reference_image: Command<"desktop", { libraryId: string; imageId: string }, null>;
  stage_clipboard_import: Command<"desktop", NoArgs, string>;
  stage_dropped_image: Command<"desktop", ArrayBuffer | Uint8Array, string>;
  take_collection_request: Command<"desktop", NoArgs, string | null>;
  take_open_request: Command<"desktop", NoArgs, OpenInKinshoko | null>;
  undo_delete_captures: Command<"desktop", { token: string }, UndoReceipt>;
};

const call = bind<DesktopCommands>("desktop");
export const desktop = {
  captureHistory: call("capture_history"),
  clearUncollectedCaptures: call("clear_uncollected_captures"),
  clipboardHasImage: call("clipboard_has_image"),
  closeDesktopMenu: call("close_desktop_menu"),
  collectCapture: call("collect_capture"),
  collectCaptures: call("collect_captures"),
  copyCapture: call("copy_capture"),
  copyReferenceImage: call("copy_reference_image"),
  deleteCaptures: call("delete_captures"),
  desktopMenu: call("desktop_menu"),
  desktopMenuShown: call("desktop_menu_shown"),
  edgeHide: call("edge_hide"),
  forgetCaptureUndo: call("forget_capture_undo"),
  moveCollectedCapture: call("move_collected_capture"),
  reportInPageShortcut: call("report_in_page_shortcut"),
  revealLibrary: call("reveal_library"),
  revealReferenceImage: call("reveal_reference_image"),
  stageClipboardImport: call("stage_clipboard_import"),
  stageDroppedImage: call("stage_dropped_image"),
  takeCollectionRequest: call("take_collection_request"),
  takeOpenRequest: call("take_open_request"),
  undoDeleteCaptures: call("undo_delete_captures"),
};
