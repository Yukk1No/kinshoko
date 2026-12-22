import { useEffect, useRef, useState } from "react";
import { Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { CheckItem, CheckList } from "../ui/Checkbox";
import { ObjectSummary } from "../ui/ObjectSummary";
import { RiskNote } from "../ui/RiskNote";
import { formatBytes, percentOf } from "../i18n/format";
import { errorText, isErrorCode } from "../ipc/commandError";
import {
  cancelSharePackage,
  exportSharePackage,
  onSharePackageProgress,
  type SharePackageProgressEvent,
  pickShareExportPath,
  shareExportPreview,
} from "../ipc/sharePackage";
import type { SharePackagePreview } from "../bindings/SharePackagePreview";
import type { ShareProgress } from "../bindings/ShareProgress";
import { SMART_FOLDERS_VISIBLE } from "../state/smartFolders";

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
  const listening = useRef<((event: SharePackageProgressEvent) => void) | null>(null);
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
    const show = (event: SharePackageProgressEvent) => {
      if (listening.current === show && event.operationId === operation && event.action === "export")
        setProgress(event.progress);
    };
    listening.current = show;
    // 忽略失败：进度监听注册失败只影响进度显示，导出仍会继续。
    const registered = onSharePackageProgress(show).catch(() => null);
    return () => {
      // 先让已排队的回调失效，注册完成后再退订。
      listening.current = null;
      // 忽略失败：旧回调已失效，退订失败不影响导出结果。
      void registered.then((unlisten) => unlisten?.()).catch(() => {});
    };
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
        if (!isErrorCode(e, "fileExportCancelled")) setError(errorText(e));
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
      <ObjectSummary
        icon={<Library size={18} trigger="none" strokeWidth={1.75} />}
        title={libraryName}
        facts={
          preview
            ? t("summary", {
                count: preview.imageCount,
                size: formatBytes(preview.totalBytes),
              })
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
