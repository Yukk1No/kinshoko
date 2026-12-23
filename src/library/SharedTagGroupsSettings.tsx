import { useTranslation } from "react-i18next";
import { useSettingsLens } from "../settings/useSettingsLens";
import { TagGroupsPane } from "./TagGroupsPane";

/** The same application configuration editor is available without a current library. */
export function SharedTagGroupsSettings({ onError }: { onError: (error: unknown) => void }) {
  const { t } = useTranslation("tagGroups");
  const lens = useSettingsLens(onError);
  return lens.ready ? (
    <TagGroupsPane label={t("settingsLabel")} safe={lens.safe} generation={lens.generation} onError={onError} />
  ) : (
    <p className="k-description is-spaced" role="status">
      {t("settingsLoading")}
    </p>
  );
}
