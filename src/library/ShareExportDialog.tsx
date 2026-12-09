import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { formatBytes, percentOf } from "../i18n/format";
import { errorText, isErrorCode } from "../ipc/commandError";
import {
  cancelSharePackage,
  exportSharePackage,
  onSharePackageProgress,
  pickShareExportPath,
  shareExportPreview,
} from "../ipc/sharePackage";
import type { SharePackagePreview } from "../bindings/SharePackagePreview";
import type { ShareProgress } from "../bindings/ShareProgress";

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
  const [preview, setPreview] = useState<SharePackagePreview | null>(null);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeSourceLinks, setIncludeSourceLinks] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const [progress, setProgress] = useState<ShareProgress | null>(null);
  const busy = operation !== null;

  useEffect(() => {
    let live = true;
    shareExportPreview(libraryId).then(
      (value) => {
        if (live) setPreview(value);
      },
      (e) => {
        if (live) setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [libraryId]);

  useEffect(() => {
    if (!operation) return;
    let stop: (() => void) | undefined;
    void onSharePackageProgress((event) => {
      if (event.operationId === operation && event.action === "export") setProgress(event.progress);
    }).then((unlisten) => {
      stop = unlisten;
    });
    return () => stop?.();
  }, [operation]);

  const start = async () => {
    if (!preview || busy) return;
    setError(null);
    try {
      const path = await pickShareExportPath(libraryName);
      if (!path) return;
      const id = crypto.randomUUID();
      setOperation(id);
      setProgress(null);
      try {
        await exportSharePackage(libraryId, path, { includeNotes, includeSourceLinks }, id);
        onDone(t("done"));
      } catch (e) {
        if (!isErrorCode(e, "sharePackageCancelled")) setError(errorText(e));
      } finally {
        setOperation(null);
      }
    } catch (e) {
      setError(errorText(e));
    }
  };

  const cancel = () => {
    if (!operation) return;
    // 忽略失败：取消只是尽力通知，操作本身可能已经结束了
    void cancelSharePackage(operation).catch(() => {});
  };
  const percent = progress && progress.totalBytes > 0 ? percentOf(progress.doneBytes, progress.totalBytes) : 0;

  return (
    <DialogShell
      open
      purpose="form"
      busy={busy}
      autoHeight
      title={t("title")}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      className="k-import-dialog"
      footer={
        <>
          <span className="k-grow" />
          {busy ? (
            <button type="button" className="k-btn" onClick={cancel}>
              <span className="k-label">{t("cancelExport")}</span>
            </button>
          ) : (
            <button type="button" className="k-btn" onClick={onClose}>
              <span className="k-label">{t("cancel")}</span>
            </button>
          )}
          <button type="button" className="k-btn is-primary" disabled={!preview || busy} onClick={() => void start()}>
            <span className="k-label">{t("choose")}</span>
          </button>
        </>
      }
    >
      <div className="k-import-summary">
        <div className="k-list-text">
          <div className="k-list-title">{libraryName}</div>
          <p className="k-list-desc">
            {preview
              ? t("summary", {
                  count: preview.imageCount,
                  size: formatBytes(preview.totalBytes),
                })
              : t("loading")}
          </p>
        </div>
      </div>
      <fieldset className="k-fieldset" disabled={busy || !preview}>
        <legend className="k-section-label">{t("include")}</legend>
        <label className="k-choice-row">
          <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} />
          <span>{t("notes")}</span>
        </label>
        <label className="k-choice-row">
          <input
            type="checkbox"
            checked={includeSourceLinks}
            onChange={(e) => setIncludeSourceLinks(e.target.checked)}
          />
          <span>{t("sourceLinks")}</span>
        </label>
      </fieldset>
      {busy && (
        <div className="k-field" role="group" aria-label={t("progress")}>
          <progress
            className="k-task-progress"
            max={100}
            value={percent}
            aria-label={t("progress")}
            aria-valuenow={percent}
          />
          <p className="k-list-desc">
            {progress
              ? t("progressBytes", {
                  percent,
                  done: formatBytes(progress.doneBytes),
                  total: formatBytes(progress.totalBytes),
                })
              : t("starting")}
          </p>
        </div>
      )}
      {error && (
        <p className="k-error-text" role="alert">
          {error}
        </p>
      )}
    </DialogShell>
  );
}
