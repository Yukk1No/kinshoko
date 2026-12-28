import type { WallHandle, WallRemoval } from "../wallShared";

export const MAX_PEEL_CONCURRENT = 3;
export const MAX_EXIT_GHOSTS = 40;
export const PEEL_RELEASE_MS = 620;
export const PEEL_TOTAL_MS = 1200;
export const PEEL_GLUE_FADE_MS = 300;
export const PEEL_REFLOW_DELAY_MS = 640;
export const PEEL_REFLOW_DURATION_MS = 520;
export const PEEL_REFLOW_EXPIRES_MS = 1500;
export const FADE_DURATION_FALLBACK_MS = 220;
export const MESH_CELL_PX = 5;
export const DIE_CUT_PX = 6;
export const NEIGHBOR_PULL_PX = 6;

export type Rgb = readonly [number, number, number];
export type ExitTheme = { dark: boolean; surfaceRgb: Rgb; cardCss: string; veilCss: string };
export type ExitTriggerHint = { x?: number; y?: number; side?: "left" | "right" };

// Coordinates are CSS pixels relative to the host. Only the raster uses backing pixels.
export type CardSnapshot = Pick<DOMRect, "x" | "y" | "width" | "height"> & {
  id: string;
  radius: number;
  cornerExponent: number;
  veiled: boolean;
  canvas: HTMLCanvasElement;
  badges: HTMLElement[];
};
type Position = { prevLeft: string; prevTop: string };
export type NeighborCandidate = Position & { id: string; el: HTMLElement; cx: number; cy: number };
export type ExitPlayOptions = WallRemoval & {
  scroller: HTMLElement | null;
  viewerOpen?: boolean;
  trigger?: ExitTriggerHint | null;
  scheduleReflow?: WallHandle["scheduleReflow"];
};
export type ExitFxController = ReturnType<typeof import("./exitFx").createExitFx>;
