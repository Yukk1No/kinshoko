import { useEffect, useState } from "react";
import { Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { formatBytes, percentOf } from "../i18n/format";
import { errorText, isErrorCode, picturesFolder, rememberNewLibraryParent, pickFolder } from "../ipc";
import {
  cancelSharePackage,
  importSharePackage,
  inspectSharePackage,
  onSharePackageProgress,
  suggestShareLibraryName,
} from "../ipc/sharePackage";
import { NewLibraryFields } from "./CreateLibrary";
import { useSaveDestination } from "./SaveDestination";
import { createLibraryParentPrefill } from "./savePrefill";
import type { SharePackagePreview } from "../bindings/SharePackagePreview";
import type { ShareProgress } from "../bindings/ShareProgress";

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
  const { providers, memory } = useSaveDestination();
  const [preview, setPreview] = useState<SharePackagePreview | null>(null);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [pictures, setPictures] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const [progress, setProgress] = useState<ShareProgress | null>(null);
  const parent = chosen ?? createLibraryParentPrefill(memory.newLibraryParent, providers, pictures);
  const busy = operation !== null || picking;
  const ready = Boolean(preview && parent && name.trim()) && !busy;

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
    picturesFolder().then(
      (dir) => {
        if (live) setPictures(dir);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [path]);

  useEffect(() => {
    if (!operation) return;
    let stop: (() => void) | undefined;
    void onSharePackageProgress((event) => {
      if (event.operationId === operation && event.action === "import") setProgress(event.progress);
    }).then((unlisten) => {
      stop = unlisten;
    });
    return () => stop?.();
  }, [operation]);

  const choose = async () => {
    if (busy) return;
    setPicking(true);
    try {
      const picked = await pickFolder();
      if (picked) setChosen(picked);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPicking(false);
    }
  };

  const start = async () => {
    if (!ready || !parent) return;
    setError(null);
    const id = crypto.randomUUID();
    setOperation(id);
    setProgress(null);
    try {
      const library = await importSharePackage(path, parent, name.trim(), id);
      if (chosen) void rememberNewLibraryParent(chosen);
      onDone(t("done", { name: library.name }));
    } catch (e) {
      if (!isErrorCode(e, "fileExportCancelled")) setError(errorText(e));
    } finally {
      setOperation(null);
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
          {operation ? (
            <button type="button" className="k-btn" onClick={cancel}>
              <span className="k-label">{t("cancelImport")}</span>
            </button>
          ) : (
            <button type="button" className="k-btn" onClick={onClose}>
              <span className="k-label">{t("cancel")}</span>
            </button>
          )}
          <button type="button" className="k-btn is-primary" disabled={!ready} onClick={() => void start()}>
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
      {operation && (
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
