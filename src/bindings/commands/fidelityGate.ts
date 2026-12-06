// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { GatePlan } from "../GatePlan";
import type { JsonValue } from "./client";
import type { NoArgs } from "./client";
import type { PinGate } from "../PinGate";

export type FidelityGateCommands = {
  gate_image: Command<"app", { imageId: string; what: string; px?: number | null }, ArrayBuffer | number[]>;
  gate_pins: Command<"app", NoArgs, PinGate>;
  gate_plan: Command<"app", NoArgs, GatePlan>;
  gate_save: Command<"app", { report: JsonValue; markdown: string; passed: boolean }, string>;
};

const call = bind<FidelityGateCommands>("app");
export const fidelityGate = {
  gateImage: call("gate_image"),
  gatePins: call("gate_pins"),
  gatePlan: call("gate_plan"),
  gateSave: call("gate_save"),
};
