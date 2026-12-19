import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, FileText, Monitor } from "kubai-icons-react/line";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import { clearRunLog, errorText, pinDiagnostics } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { pinDiagnosticsMirror as mirror } from "../state/pinDiagnostics";
import { type ShellSettingsIntent } from "../shell/useShellSettings";
import { RuntimeDetails, useDiagnosticsReport } from "../RuntimeSupport";
import { ScrollArea } from "../ui/ScrollArea";
import { SettingsGroup, SettingsRow } from "../ui/SettingsList";
import { Switch } from "../ui/Switch";

// 设置 › 诊断分页，原样从 SettingsPanel.tsx 移出。

type Props = {
  view: ShellSettingsView;
  diagnostics: ReturnType<typeof useDiagnosticsReport>;
  setError: (message: string | null) => void;
  apply: (intent: ShellSettingsIntent) => Promise<boolean>;
};

export function DiagPage({ view, diagnostics, setError, apply }: Props) {
  const { t } = useTranslation("settings");
  const { value, error } = useBackendMirror(mirror, "session", view.runLog);
  const [busy, setBusy] = useState(false);
  const report = (e: unknown) => setError(errorText(e));
  useMirrorErrorReport(error, report);
  const session = value ?? 0;
  useEffect(() => {
    if (session <= 0) return;
    const timer = window.setInterval(() => mirror.invalidate("session"), 1000);
    return () => window.clearInterval(timer);
  }, [session]);
  const change = async (action: "start" | "stop" | "discard") => {
    setBusy(true);
    try {
      mirror.accept("session", await pinDiagnostics(action));
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <RuntimeDetails />
      <SettingsGroup label={t("diag.group")}>
        <SettingsRow
          icon={<FileText size={16} strokeWidth={1.75} trigger="none" />}
          title={t("diag.report")}
          hint={t("diag.reportHint")}
          below={
            <>
              {diagnostics.text !== null && (
                <ScrollArea className="settings-diagnostics-area">
                  <pre className="settings-diagnostics" aria-label={t("diag.report")}>
                    {diagnostics.text}
                  </pre>
                </ScrollArea>
              )}
            </>
          }
        >
          <button type="button" className="k-btn is-sm" onClick={diagnostics.show}>
            <span className="k-label">{t("diag.show")}</span>
          </button>
          <button type="button" className="k-btn is-sm" onClick={() => diagnostics.save()}>
            <span className="k-label">{t("diag.save")}</span>
          </button>
        </SettingsRow>
        <SettingsRow
          icon={<Activity size={16} strokeWidth={1.75} trigger="none" />}
          title={t("diag.runLog")}
          hint={t("diag.runLogHint")}
          below={
            <p className="k-description is-spaced">
              <button
                type="button"
                className="k-link"
                onClick={() =>
                  void clearRunLog()
                    .catch(report)
                    .finally(() => mirror.invalidate("session"))
                }
              >
                {t("diag.clearRunLog")}
              </button>
            </p>
          }
        >
          <Switch
            label={t("diag.runLog")}
            checked={view.runLog}
            onCheckedChange={(on) => void apply({ kind: "runLog", on })}
          />
        </SettingsRow>
        <SettingsRow
          icon={<Activity size={16} strokeWidth={1.75} trigger="none" />}
          title={t("diag.pinKeys")}
          hint={t("diag.pinHint")}
        >
          {!view.runLog ? (
            <span className="k-description">{t("diag.pinNeedsLog")}</span>
          ) : (
            <>
              {session < 0 && (
                <button
                  type="button"
                  className="k-btn is-sm"
                  disabled={busy}
                  onClick={() => diagnostics.save(-session)}
                >
                  <span className="k-label">{t("diag.pinSave")}</span>
                </button>
              )}
              <button
                type="button"
                className="k-btn is-sm"
                disabled={busy || value === null}
                onClick={() => void change(session > 0 ? "stop" : "start")}
              >
                <span className="k-label">
                  {session > 0 ? t("diag.pinStop") : session < 0 ? t("diag.pinRestart") : t("diag.pinStart")}
                </span>
              </button>
              {session !== 0 && (
                <button type="button" className="k-btn is-sm" disabled={busy} onClick={() => void change("discard")}>
                  <span className="k-label">{t("diag.pinDiscard")}</span>
                </button>
              )}
            </>
          )}
        </SettingsRow>
        <SettingsRow
          icon={<Monitor size={16} strokeWidth={1.75} trigger="none" />}
          title={t("diag.srgb")}
          hint={t("diag.srgbHint")}
          warn={view.forceSrgb !== view.forceSrgbInEffect && t("diag.restartNeeded")}
        >
          <Switch
            label={t("diag.srgb")}
            checked={view.forceSrgb}
            onCheckedChange={(on) => void apply({ kind: "forceSrgb", on })}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
