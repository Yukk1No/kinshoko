// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { GuideAction } from "../GuideAction";
import type { GuideActivity } from "../GuideActivity";
import type { GuideView } from "../GuideView";
import type { GuideWorkspace } from "../GuideWorkspace";
import type { NoArgs } from "./client";

export type OnboardingCommands = {
  hide_guide: Command<"app", NoArgs, null>;
  read_guide: Command<"app", NoArgs, GuideView>;
  read_guide_activity: Command<"app", NoArgs, GuideActivity>;
  report_guide_workspace: Command<"app", { workspace: GuideWorkspace }, null>;
  show_guide: Command<"app", NoArgs, null>;
  update_guide: Command<"app", { action: GuideAction }, GuideView>;
};

const call = bind<OnboardingCommands>("app");
export const onboarding = {
  hideGuide: call("hide_guide"),
  readGuide: call("read_guide"),
  readGuideActivity: call("read_guide_activity"),
  reportGuideWorkspace: call("report_guide_workspace"),
  showGuide: call("show_guide"),
  updateGuide: call("update_guide"),
};
