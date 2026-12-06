// Generated from the Rust IPC contract. Do not edit.
import type { CommandError } from "../CommandError";

export type DoubleClick = { intervalMs: number; width: number; height: number };
export type RepinAll = { opened: number; failed: number };
export type PruneReceipt = { count: number; token: string | null };
export type SplitOff = { to: string; switchError: CommandError | null };
export type StartupStep = "scriptStarted" | "libraryOpened" | "wallFirstPage" | "firstThumbnail" | "twentyThumbnails";
export type Level = "error" | "warn" | "info";
