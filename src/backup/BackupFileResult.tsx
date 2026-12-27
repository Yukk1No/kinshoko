import { useTranslation } from "react-i18next";
import type { ApplicationSettingsPreview } from "../bindings/ApplicationSettingsPreview";
import type { RestoreReport } from "../bindings/RestoreReport";
import { RiskNote } from "../ui/RiskNote";
import type { SettingsOutcome } from "./RestoreOutcome";

/** 恢复结束后要显示的（`RestoreOutcome`）。 */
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
