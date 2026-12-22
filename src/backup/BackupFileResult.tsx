import { useTranslation } from "react-i18next";
import type { ApplicationSettingsPreview } from "../bindings/ApplicationSettingsPreview";
import type { RestoreReport } from "../bindings/RestoreReport";
import { RestoreResult } from "../settings/Backup";
import { RiskNote } from "../ui/RiskNote";
import { WarnIcon } from "../ui/WarnIcon";

/** 偏好设置的结果：`problems` 是已替换但没完全生效的部分。 */
export type SettingsOutcome = { ok: true; problems: string[] } | { ok: false; error: string };
export type Done = { report: RestoreReport | null; settings: SettingsOutcome | null };

/** 替换偏好设置前列出实际影响，设置 › 备份 › 偏好设置 的确认也用它。会替换什么用 `RiskNote`，其余是普通正文。 */
export function ReplacePreview({ preview }: { preview: ApplicationSettingsPreview }) {
  const { t } = useTranslation("backup", { keyPrefix: "settings" });
  return (
    <div className="backup-replace">
      <RiskNote>{t("replaces")}</RiskNote>
      <p>{t("deletes")}</p>
      <p>
        {t("safeModeAfter")}
        <strong>{preview.safeMode ? t("safeOn") : t("safeOff")}</strong>
        {t("safeModeEnd")}
      </p>
    </div>
  );
}

/** 恢复结束后的一页：图库与参考组的结果，偏好设置没换成时可以单独重试。 */
export function DoneView({ done, busy, onRetrySettings }: { done: Done; busy: boolean; onRetrySettings: () => void }) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const failed = done.settings !== null && !done.settings.ok ? done.settings : null;
  return (
    <div className="backup-file-done">
      {done.report && <RestoreResult report={done.report} />}
      {done.settings?.ok && (
        <>
          <p role="status">{t("settingsRestored")}</p>
          {done.settings.problems.length > 0 && (
            <ul className="k-list-desc is-warn" aria-label={t("settingsProblems")}>
              {done.settings.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {failed && (
        <div className="backup-file-retry" role="alert">
          <p className="k-list-desc is-warn">
            <WarnIcon />
            {done.report ? t("librariesOnly") : t("settingsFailed")}
          </p>
          <p className="k-error-text">{failed.error}</p>
          <button type="button" className="k-btn is-sm" disabled={busy} onClick={onRetrySettings}>
            <span className="k-label">{t("retrySettings")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
