import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { BackupPackageView } from "../bindings/BackupPackageView";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { errorText } from "../ipc/commandError";
import { BACKUP_STATUS_KEY, backupStatusMirror } from "../state/settings";
import { Name } from "../ui/Name";
import { useToast } from "../ui/Toast";
import { addToList } from "./addToList";
import { openRestoredLibrary } from "./kinshokoFile";

/** 打开已恢复过的那一份；它们都还没加入列表时打不开，先给“加入列表”，加入后换成打开。 */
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
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const status = useBackendMirror(backupStatusMirror, BACKUP_STATUS_KEY);
  useMirrorErrorReport(status.error, (error) => onError(errorText(error)));
  const waitingFor = (id: string) => status.value?.unregistered.find((r) => r.libraries.some((l) => l.id === id));
  const first = libraries[0];
  if (!first) return null;
  const copy = libraries.find((l) => !waitingFor(l.id));
  const restore = waitingFor(first.id);
  if (!copy && restore)
    return (
      <button
        type="button"
        className="k-btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void addToList(restore, toast).finally(() => setBusy(false));
        }}
      >
        <span className="k-label">{t(busy ? "adding" : "addToList")}</span>
      </button>
    );
  const target = copy ?? first;
  return (
    <button
      type="button"
      className="k-btn backup-open-copy"
      onClick={() => {
        if (openRestoredLibrary(target.id)) onClose();
        else onError(t("openUnavailable"));
      }}
    >
      {libraries.length > 1 ? (
        <Name>{t("openNamedCopy", { name: target.name })}</Name>
      ) : (
        <span className="k-label">{t("openCopy")}</span>
      )}
    </button>
  );
}
