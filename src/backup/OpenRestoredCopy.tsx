import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BackupPackageView } from "../bindings/BackupPackageView";
import { Name } from "../ui/Name";
import { useToast } from "../ui/Toast";
import { addToList } from "./addToList";
import { openRestoredLibrary } from "./kinshokoFile";

/** 打开已恢复过的那一份；它们都还没加入列表时打不开，先给“加入列表”，加入后换成打开。 */
export function OpenRestoredCopy({
  copies,
  onClose,
  onError,
}: {
  copies: BackupPackageView["copies"];
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState<BackupPackageView["copies"]["libraries"][number]>();
  const target = copies.libraries[0] ?? joined;
  const restore = copies.waiting[0];
  if (!target && restore)
    return (
      <button
        type="button"
        className="k-btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void addToList(restore, toast)
            .then(setJoined)
            .finally(() => setBusy(false));
        }}
      >
        <span className="k-label">{t(busy ? "adding" : "addToList")}</span>
      </button>
    );
  if (!target) return null;
  return (
    <button
      type="button"
      className="k-btn backup-open-copy"
      onClick={() => {
        if (openRestoredLibrary(target.id)) onClose();
        else onError(t("openUnavailable"));
      }}
    >
      {copies.libraries.length + copies.waiting.flatMap((r) => r.libraries).length > 1 ? (
        <Name>{t("openNamedCopy", { name: target.name })}</Name>
      ) : (
        <span className="k-label">{t("openCopy")}</span>
      )}
    </button>
  );
}
