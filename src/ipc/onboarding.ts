import { commands } from "../bindings/commands";
import type { GuideAction } from "../bindings/GuideAction";

export function readGuide() {
  return commands.onboarding.readGuide();
}

export function writeGuide(action: GuideAction) {
  return commands.onboarding.updateGuide({ action });
}
