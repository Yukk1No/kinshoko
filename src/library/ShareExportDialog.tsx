import { useRef, useState } from "react";
import { Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { CheckItem, CheckList } from "../ui/Checkbox";
import { ObjectSummary } from "../ui/ObjectSummary";
import { RiskNote } from "../ui/RiskNote";
import { formatBytes } from "../i18n/format";
import { errorText } from "../ipc/commandError";
import { exportSharePackage, pickShareExportPath } from "../ipc/sharePackage";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { shareExportPreviewMirror } from "../state/sharePackage";
import { SMART_FOLDERS_VISIBLE } from "../state/smartFolders";
import { useShareTransfer } from "./useShareTransfer";

/**
 * 图库标题菜单「导出图库」：先确认范围与两个隐私项，再选保存位置。
 * 预览只有总张数与体积，不显示图片；写出中这一层保持打开，可取消。
 */
export function ShareExportDialog({
  libraryId,
  libraryName,
  onClose,
  onDone,
}: {
  libraryId: string;
  libraryName: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "shareExport" });
  const { value: preview, error: previewError } = useBackendMirror(shareExportPreviewMirror, libraryId);
  const [readError, setReadError] = useState<string | null>(null);
  useMirrorErrorReport(previewError, (e) => setReadError(errorText(e)));
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeSourceLinks, setIncludeSourceLinks] = useState(true);
  const [transferError, setError] = useState<string | null>(null);
  const error = transferError ?? (previewError ? readError : null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const { run, cancelButton, view } = useShareTransfer("export", setError);

  const start = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const path = await pickShareExportPath(libraryName);
      if (!path) return;
      await run(async (operationId) => {
        await exportSharePackage(libraryId, path, { includeNotes, includeSourceLinks }, operationId);
        onDone(t("done"));
      });
    } catch (e) {
      setError(errorText(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  // 用到备注或来源链接的智能文件夹，取消对应的勾选后整个不带（包括通过范围引用它们的行）。
  const smartFoldersLeftOut = SMART_FOLDERS_VISIBLE
    ? (preview?.smartFolderNeeds ?? []).filter(
        (needs) => (needs.notes && !includeNotes) || (needs.sourceLinks && !includeSourceLinks),
      ).length
    : 0;

  return (
    <DialogShell
      open
      purpose="form"
      busy={busy}
      autoHeight
      title={t("title")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="k-import-dialog"
      footer={
        <>
          <span className="k-grow" />
          {cancelButton ?? (
            <button type="button" className="k-btn is-quiet" disabled={busy} onClick={onClose}>
              <span className="k-label">{t("cancel")}</span>
            </button>
          )}
          <button type="button" className="k-btn is-primary" disabled={!preview || busy} onClick={() => void start()}>
            <span className="k-label">{t("choose")}</span>
          </button>
        </>
      }
    >
      <ObjectSummary
        icon={<Library size={18} trigger="none" strokeWidth={1.75} />}
        title={libraryName}
        facts={
          preview
            ? t("summary", {
                count: preview.imageCount,
                size: formatBytes(preview.totalBytes),
              })
            : previewError
              ? null
              : t("loading")
        }
      >
        <div className="k-list-desc">{t("trashScope")}</div>
      </ObjectSummary>
      <RiskNote>{t("hiddenScope")}</RiskNote>
      <CheckList label={t("include")} disabled={busy || !preview}>
        <CheckItem checked={includeNotes} onCheckedChange={setIncludeNotes}>
          {t("notes")}
        </CheckItem>
        <CheckItem checked={includeSourceLinks} onCheckedChange={setIncludeSourceLinks}>
          {t("sourceLinks")}
        </CheckItem>
      </CheckList>
      {smartFoldersLeftOut > 0 && (
        <p className="k-description">
          <span>{t("smartFoldersLeftOut", { count: smartFoldersLeftOut })}</span>
          <br />
          <span>{t("smartFoldersPromoted")}</span>
        </p>
      )}
      {view}
      {error && (
        <p className="k-error-text" role="alert">
          {error}
        </p>
      )}
    </DialogShell>
  );
}
