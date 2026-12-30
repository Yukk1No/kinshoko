// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { ColorCounts } from "../ColorCounts";
import type { ColorFilter } from "../ColorFilter";
import type { ColorPreview } from "../ColorPreview";
import type { ColorSpread } from "../ColorSpread";
import type { ColorTolerance } from "../ColorTolerance";
import type { NoArgs } from "./client";
import type { PaletteFillStatus } from "../PaletteFillStatus";
import type { WorkspaceQuery } from "../WorkspaceQuery";

export type ColorsCommands = {
  color_counts: Command<"library", { query: WorkspaceQuery; filters: Array<ColorFilter>; safeMode: boolean }, ColorCounts>;
  color_preview: Command<"library", { query: WorkspaceQuery; color: [number, number, number]; tolerance: ColorTolerance; limit: number; safeMode: boolean }, ColorPreview>;
  color_spread: Command<"library", { query: WorkspaceQuery; safeMode: boolean }, ColorSpread>;
  palette_fill_cancel: Command<"library", NoArgs, null>;
  palette_fill_start: Command<"library", { query: WorkspaceQuery; safeMode: boolean }, PaletteFillStatus>;
  palette_fill_status: Command<"library", { safeMode: boolean }, PaletteFillStatus>;
};

const call = bind<ColorsCommands>("library");
export const colors = {
  colorCounts: call("color_counts"),
  colorPreview: call("color_preview"),
  colorSpread: call("color_spread"),
  paletteFillCancel: call("palette_fill_cancel"),
  paletteFillStart: call("palette_fill_start"),
  paletteFillStatus: call("palette_fill_status"),
};
