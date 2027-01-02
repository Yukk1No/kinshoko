import type { GuideItem } from "../bindings/GuideItem";
import type { GuideActivity } from "../bindings/GuideActivity";
import type { GuideStep } from "../bindings/GuideStep";
import type { GuideAction } from "../bindings/GuideAction";
import type { GuideView } from "../bindings/GuideView";
import type { SettingChange } from "../bindings/SettingChange";
import { createBackendMirror } from "../ipc/backendMirror";
import { readGuide, readGuideActivity, writeGuide } from "../ipc/onboarding";
import type { ShellSettings } from "../shell/useShellSettings";

export const onboardingMirror = createBackendMirror<"guide", GuideView>({ read: readGuide, topics: ["guide"] });

// Preserve intent order even when consecutive commands would finish out of order.
let pending = Promise.resolve();
export function updateGuide(action: GuideAction) {
  const result = pending.then(async () => {
    const view = await writeGuide(action);
    onboardingMirror.accept("guide", view);
    return view;
  });
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function confirmGuideSetting(
  settings: ShellSettings,
  change: Extract<SettingChange, { kind: "autostart" | "closeToTray" }>,
  step: GuideStep,
) {
  if (step !== "stay") return Promise.resolve(false);
  return settings.submit(change);
}

export const guideActivityMirror = createBackendMirror<"guide", GuideActivity>({
  read: readGuideActivity,
  topics: ["guide-activity"],
});

// Session credit cannot consume an offer or change a preference. The
// interface can persist a completed step through updateGuide when mounted.
export function guideSteps(saved: readonly GuideItem[], activity: GuideActivity) {
  const done: Record<GuideStep, boolean> = {
    add: activity.added,
    find: activity.found,
    pin: activity.moved,
    shot: activity.shot,
    stay: activity.reopened,
  };
  return saved.map(({ step, status }) => {
    if (done[step]) return { step, status: "Completed" as const };
    if (step === "add" && status === "Pending" && activity.importing) return { step, status: "Importing" as const };
    return { step, status };
  });
}
