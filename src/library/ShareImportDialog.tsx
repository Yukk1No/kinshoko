import { useState } from "react";
import { Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { formatBytes } from "../i18n/format";
import { errorText } from "../ipc/commandError";
import { importSharePackage } from "../ipc/sharePackage";
import { NewLibraryFields } from "./CreateLibrary";
import { useNewLibraryLocation } from "./useNewLibraryLocation";
import { useShareTransfer } from "./useShareTransfer";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { shareImportPreviewMirror, shareLibraryNameMirror } from "../state/sharePackage";

/**
 * 分享包导入确认：按根清单识别后，生成一个独立的新图库。
 * 默认位置与「新建图库」相同；名称冲突已由后端编号，仍可在这里改。
 */
type ShareImportProps = {
  path: string;
  onClose: () => void;
  onDone: (message: string, warning?: string) => void;
};

export function ShareImportDialog(props: ShareImportProps) {
  return <ShareImportForm key={props.path} {...props} />;
}

function ShareImportForm({ path, onClose, onDone }: ShareImportProps) {
  const { t } = useTranslation("importing", { keyPrefix: "share" });
  const { value: preview, error: previewError } = useBackendMirror(shareImportPreviewMirror, path);
  const suggestion = useBackendMirror(shareLibraryNameMirror, preview?.libraryName ?? "", preview !== null);
  const [draft, setDraft] = useState<string>();
  const name = draft ?? suggestion.value ?? "";
  const [readError, setReadError] = useState<string | null>(null);
  useMirrorErrorReport(previewError ?? suggestion.error, (e) => setReadError(errorText(e)));
  const [transferError, setError] = useState<string | null>(null);
  const error = transferError ?? readError;
  const { parent, picking, choose, remember } = useNewLibraryLocation(setError);
  const transfer = useShareTransfer("import", setError, (warning) => {
    remember();
    onDone(t("done", { name: name.trim() }), warning);
  });
  const busy = transfer.busy || picking;
  const skipped = preview?.skippedSections ?? [];
  const smartFolders = skipped.includes("smartFolders");
  const other = skipped.some((section) => section !== "smartFolders");

  const start = () => {
    const packageId = preview?.packageId;
    if (!parent || !packageId) return;
    setError(null);
    void transfer.run(async (operationId) => {
      const library = await importSharePackage(path, packageId, parent, name.trim(), operationId);
      remember();
      onDone(t("done", { name: library.name }));
    });
  };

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
          {transfer.busy ? (
            <button type="button" className="k-btn is-quiet" onClick={transfer.cancel}>
              <span className="k-label">{t("cancelImport")}</span>
            </button>
          ) : (
            <button type="button" className="k-btn is-quiet" onClick={onClose}>
              <span className="k-label">{t("cancel")}</span>
            </button>
          )}
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || !preview?.packageId || !parent || !name.trim()}
            onClick={start}
          >
            <span className="k-label">{t("start")}</span>
          </button>
        </>
      }
    >
      <ObjectSummary
        icon={<Library size={18} trigger="none" strokeWidth={1.75} />}
        title={preview?.libraryName ?? path}
        facts={
          preview
            ? t("summary", { count: preview.imageCount, size: formatBytes(preview.totalBytes) })
            : previewError
              ? t("unreadable")
              : t("loading")
        }
        warning={smartFolders ? t(other ? "skippedMixed" : "skippedSmartFolders") : other ? t("skipped") : undefined}
      />
      <NewLibraryFields
        labels={{ name: t("newName") }}
        value={{ name, parent }}
        picking={picking}
        disabled={busy || !preview}
        onNameChange={setDraft}
        onChoose={() => void choose()}
      />
      {transfer.view}
      {error && (
        <p className="k-error-text" role="alert">
          {error}
        </p>
      )}
    </DialogShell>
  );
}
