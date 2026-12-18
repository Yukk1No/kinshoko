import { useTranslation } from "react-i18next";
import type { BackupPackageView } from "../bindings/BackupPackageView";
import { Name } from "../ui/Name";
import { openRestoredLibrary } from "./kinshokoFile";

export function OpenRestoredCopy({
  libraries,
  onClose,
  onError,
}: {
  libraries: BackupPackageView["copies"]["libraries"];
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const first = libraries[0];
  if (!first) return null;
  return (
    <button
      type="button"
      className="k-btn backup-open-copy"
      onClick={() => {
        if (openRestoredLibrary(first.id)) onClose();
        else onError(t("openUnavailable"));
      }}
    >
      {libraries.length > 1 ? (
        <Name>{t("openNamedCopy", { name: first.name })}</Name>
      ) : (
        <span className="k-label">{t("openCopy")}</span>
      )}
    </button>
  );
}
