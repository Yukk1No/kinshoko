import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import type { GuideStep } from "../bindings/GuideStep";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { SettingsLoading } from "../settings/SettingsLoading";
import type { SettingsTab } from "../settings/settingsTabs";
import { DialogShell } from "../ui/DialogShell";
import type { ShellSettings } from "./useShellSettings";

const SettingsPanel = lazy(() => import("../settings/SettingsPanel").then((m) => ({ default: m.SettingsPanel })));

/** 主窗口的设置对话框；设置页按需加载。 */
export function MainSettingsDialog({
  open,
  onOpenChange,
  version,
  hasLibrary,
  initialTab,
  initialTagFocus,
  initialSubpage,
  safe,
  lensSafe,
  onSafeMode,
  settings,
  uiScale,
  onUiScale,
  subscriptions,
  onShowUnfinishedTagging,
  onPractise,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  version: string | null;
  hasLibrary: boolean;
  initialTab: SettingsTab;
  initialTagFocus?: string;
  initialSubpage?: "guide";
  safe: boolean;
  lensSafe: boolean;
  onSafeMode: () => void;
  settings: ShellSettings;
  uiScale: number;
  onUiScale: (percent: number) => void;
  subscriptions: { status: SubscriptionStatus; onStatus: (status: SubscriptionStatus) => void } | null;
  onShowUnfinishedTagging: () => void;
  onPractise: (step: GuideStep | null) => void;
}) {
  const { t } = useTranslation("shell");
  const [busy, setBusy] = useState(false);
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      purpose="info"
      busy={busy}
      title={t("settingsTitle")}
      titleClassName="sr-only"
      closeLabel={t("closeSettings")}
      className="k-settings-dialog"
    >
      <Suspense fallback={<SettingsLoading />}>
        <SettingsPanel
          version={version}
          hasLibrary={hasLibrary}
          initialTab={initialTab}
          initialTagFocus={initialTagFocus}
          initialSubpage={initialSubpage}
          safe={safe}
          lensSafe={lensSafe}
          onSafeMode={onSafeMode}
          settings={settings}
          uiScale={uiScale}
          onUiScale={onUiScale}
          subscriptions={subscriptions}
          onShowUnfinishedTagging={onShowUnfinishedTagging}
          onPractise={onPractise}
          onBusyChange={setBusy}
        />
      </Suspense>
    </DialogShell>
  );
}
