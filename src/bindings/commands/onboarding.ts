// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { GuideAction } from "../GuideAction";
import type { GuideView } from "../GuideView";
import type { NoArgs } from "./client";

export type OnboardingCommands = {
  read_guide: Command<"app", NoArgs, GuideView>;
  update_guide: Command<"app", { action: GuideAction }, GuideView>;
};

const call = bind<OnboardingCommands>("app");
export const onboarding = {
  readGuide: call("read_guide"),
  updateGuide: call("update_guide"),
};
