import { useEffect, useState } from "react";
import { Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { formatBytes } from "../i18n/format";
import { errorText } from "../ipc/commandError";
import { importSharePackage, inspectSharePackage, suggestShareLibraryName } from "../ipc/sharePackage";
import { NewLibraryFields } from "./CreateLibrary";
import { useNewLibraryLocation } from "./useNewLibraryLocation";
import { useShareTransfer } from "./useShareTransfer";
import type { SharePackagePreview } from "../bindings/SharePackagePreview";

/**
 * 分享包导入确认：按根清单识别后，生成一个独立的新图库。
 * 默认位置与「新建图库」相同；名称冲突已由后端编号，仍可在这里改。
 */
export function ShareImportDialog({
  path,
  onClose,
  onDone,
}: {
  path: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation("importing", { keyPrefix: "share" });
  const [preview, setPreview] = useState<SharePackagePreview | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { parent, picking, choose, remember } = useNewLibraryLocation(setError);
  const transfer = useShareTransfer("import", setError);
  const busy = transfer.busy || picking;

  useEffect(() => {
    let live = true;
    inspectSharePackage(path).then(
      async (value) => {
        if (!live) return;
        setPreview(value);
        setName(await suggestShareLibraryName(value.libraryName));
      },
      (e) => {
        if (live) setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [path]);

  const start = () => {
    if (!parent) return;
    setError(null);
    void transfer.run(async (operationId) => {
      const library = await importSharePackage(path, parent, name.trim(), operationId);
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
            <button type="button" className="k-btn" onClick={transfer.cancel}>
              <span className="k-label">{t("cancelImport")}</span>
            </button>
          ) : (
            <button type="button" className="k-btn" onClick={onClose}>
              <span className="k-label">{t("cancel")}</span>
            </button>
          )}
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || !preview || !parent || !name.trim()}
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
            : error
              ? t("unreadable")
              : t("loading")
        }
        warning={
          preview && preview.skippedSections.length > 0
            ? t("skipped", { sections: preview.skippedSections.join(", ") })
            : undefined
        }
      />
      <NewLibraryFields
        labels={{ name: t("newName") }}
        value={{ name, parent }}
        picking={picking}
        disabled={busy || !preview}
        onNameChange={setName}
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
