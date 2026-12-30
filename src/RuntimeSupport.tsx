import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { RuntimeCapabilities } from "./bindings/RuntimeCapabilities";
import type { RuntimeStatus } from "./bindings/RuntimeStatus";
import { diagnosticsReport, exportDiagnostics, openRuntimeUpdate, runtimeStatus } from "./ipc";
import { probeRuntime } from "./runtime";
import { CircleCheck, Download, Monitor, RotateCw } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { SettingsGroup, SettingsRow, StatusPill } from "./ui/SettingsList";
import { NOTICE_ORDER, usePersistentToast } from "./ui/Toast";
import { errorText } from "./ipc/commandError";

type RuntimeContextValue = {
  status: RuntimeStatus | null;
  error: string | null;
  checking: boolean;
  check: () => Promise<RuntimeCapabilities>;
};
const RuntimeContext = createContext<RuntimeContextValue | null>(null);

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const [result, setResult] = useState<Pick<RuntimeContextValue, "status" | "error">>({ status: null, error: null });
  const [checking, setChecking] = useState(false);
  const generation = useRef(0);
  const check = useCallback(async () => {
    const request = ++generation.current;
    setChecking(true);
    try {
      const facts = await probeRuntime();
      const status = await runtimeStatus(facts);
      if (generation.current === request) setResult({ status, error: null });
      return facts;
    } catch (reason) {
      if (generation.current === request) setResult({ status: null, error: errorText(reason) });
      throw reason;
    } finally {
      if (generation.current === request) setChecking(false);
    }
  }, []);
  useEffect(() => {
    // 忽略失败：失败时 check 已把原因放进 error，设置 › 诊断里显示。
    void check().catch(() => {});
    return () => {
      generation.current += 1;
    };
  }, [check]);
  return <RuntimeContext value={{ ...result, checking, check }}>{children}</RuntimeContext>;
}

/** 原有脱敏报告与保存对话框。每次由用户发起，测量本窗口，不保存能力日志、不上传。 */
export function useDiagnosticsReport(onError: (error: unknown) => void) {
  const runtime = useContext(RuntimeContext);
  const [text, setText] = useState<string | null>(null);
  const run = async (action: (facts?: RuntimeCapabilities) => Promise<unknown>) => {
    try {
      await action(await runtime?.check());
    } catch (error) {
      onError(error);
    }
  };
  return {
    text,
    show: () => void run((facts) => diagnosticsReport(facts).then(setText)),
    save: (pinSession?: number) => void run((facts) => exportDiagnostics(facts, pinSession)),
  };
}

/** 主窗口的运行环境通知（#433）：详情和处理都在设置 › 诊断。 */
export function RuntimeNotice({ hidden, onOpen }: { hidden: boolean; onOpen: () => void }) {
  const runtime = useContext(RuntimeContext);
  const { t } = useTranslation("settings", { keyPrefix: "runtime" });
  const failed = !!runtime?.status?.assessment.problems.length;
  usePersistentToast(
    failed ? { title: t("failed"), tone: "error", action: { label: t("view"), onClick: onOpen } } : null,
    { hidden, queue: NOTICE_ORDER.runtime },
  );
  return null;
}

/** 稳定的本机入口（设置 › 诊断 › 运行环境）；成功只说明基础解码，色彩门槛保持独立。 */
export function RuntimeDetails() {
  const runtime = useContext(RuntimeContext);
  const { t } = useTranslation("settings", { keyPrefix: "runtime" });
  const [error, setError] = useState<string | null>(null);
  if (!runtime) return null;
  const status = runtime.status;
  const problems = status?.assessment.problems ?? [];
  const failed = problems.length > 0;
  const state = runtime.checking ? (
    <StatusPill>{t("checking")}</StatusPill>
  ) : !status ? (
    <StatusPill tone="warn">{t("incomplete")}</StatusPill>
  ) : failed ? (
    <StatusPill tone="warn">{t("notPassed")}</StatusPill>
  ) : (
    <StatusPill tone="ok" icon={<CircleCheck size={12} strokeWidth={2} trigger="none" aria-hidden="true" />}>
      {t("ok")}
    </StatusPill>
  );
  return (
    <section className="runtime-details" aria-label={t("label")}>
      <SettingsGroup label={t("label")}>
        <SettingsRow
          className="is-runtime-display"
          icon={<Monitor size={16} strokeWidth={1.75} trigger="none" />}
          title={t("display")}
          meta={t("webview2", { version: status?.webview2 ?? t("unknownVersion") })}
          warn={failed && <span role="alert">{problems.map((problem) => t(`problem.${problem}`)).join(" ")}</span>}
        >
          {state}
        </SettingsRow>
        {failed && (
          <SettingsRow
            icon={<Download size={16} strokeWidth={1.75} trigger="none" />}
            title={t("download")}
            hint={t("advice")}
          >
            <button
              type="button"
              className="k-btn is-sm"
              onClick={() => void openRuntimeUpdate().catch((e) => setError(errorText(e)))}
            >
              <span className="k-label">{t("open")}</span>
            </button>
          </SettingsRow>
        )}
        <SettingsRow
          icon={<RotateCw size={16} strokeWidth={1.75} trigger="none" />}
          title={t("recheck")}
          hint={t("recheckHint")}
        >
          <button
            type="button"
            className="k-btn is-sm"
            disabled={runtime.checking}
            // 忽略失败：失败时 check 已把原因放进 error，显示在这一组下面。
            onClick={() => void runtime.check().catch(() => {})}
          >
            <span className="k-label">{t("check")}</span>
          </button>
        </SettingsRow>
      </SettingsGroup>
      {error && (
        <p className="k-error-text is-boxed" role="alert">
          {error}
        </p>
      )}
      {runtime.error && (
        <p className="k-error-text is-boxed" role="alert">
          {t("checkFailed", { error: runtime.error })}
        </p>
      )}
    </section>
  );
}
