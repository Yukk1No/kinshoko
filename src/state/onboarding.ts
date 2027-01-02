import type { GuideStep } from "../bindings/GuideStep";
import type { GuideAction } from "../bindings/GuideAction";
import type { GuideView } from "../bindings/GuideView";
import type { SettingChange } from "../bindings/SettingChange";
import { createBackendMirror } from "../ipc/backendMirror";
import { readGuide, writeGuide } from "../ipc/onboarding";
import type { ShellSettings } from "../shell/useShellSettings";

export const onboardingMirror = createBackendMirror<"guide", GuideView>({ read: readGuide });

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
