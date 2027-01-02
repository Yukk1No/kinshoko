import type { GuideWorkspace } from "../bindings/GuideWorkspace";
import { commands } from "../bindings/commands";
import type { GuideAction } from "../bindings/GuideAction";

export function readGuide() {
  return commands.onboarding.readGuide();
}

export function writeGuide(action: GuideAction) {
  return commands.onboarding.updateGuide({ action });
}

export function reportGuideWorkspace(workspace: GuideWorkspace) {
  return commands.onboarding.reportGuideWorkspace({ workspace });
}

export function readGuideActivity() {
  return commands.onboarding.readGuideActivity();
}
