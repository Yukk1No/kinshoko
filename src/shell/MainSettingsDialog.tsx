import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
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
  safe,
  onSafeMode,
  onOpenNameWizard,
  settings,
  uiScale,
  onUiScale,
  subscriptions,
  onShowUnfinishedTagging,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  version: string | null;
  hasLibrary: boolean;
  initialTab: SettingsTab;
  initialTagFocus?: string;
  safe: boolean;
  onSafeMode: () => void;
  onOpenNameWizard: () => void;
  settings: ShellSettings;
  uiScale: number;
  onUiScale: (percent: number) => void;
  subscriptions: { status: SubscriptionStatus; onStatus: (status: SubscriptionStatus) => void } | null;
  onShowUnfinishedTagging: () => void;
}) {
  const { t } = useTranslation(["shell", "settings"]);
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
      <Suspense
        fallback={
          <p className="k-description is-spaced" role="status">
            {t("settings:loading")}
          </p>
        }
      >
        <SettingsPanel
          version={version}
          hasLibrary={hasLibrary}
          initialTab={initialTab}
          initialTagFocus={initialTagFocus}
          safe={safe}
          onSafeMode={onSafeMode}
          onOpenNameWizard={onOpenNameWizard}
          settings={settings}
          uiScale={uiScale}
          onUiScale={onUiScale}
          subscriptions={subscriptions}
          onShowUnfinishedTagging={onShowUnfinishedTagging}
          onBusyChange={setBusy}
        />
      </Suspense>
    </DialogShell>
  );
}
