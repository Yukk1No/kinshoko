import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ShareProgress } from "../bindings/ShareProgress";
import { formatBytes, percentOf } from "../i18n/format";
import { errorText, isErrorCode } from "../ipc/commandError";
import { cancelSharePackage, onSharePackageProgress, type SharePackageProgressEvent } from "../ipc/sharePackage";

/**
 * 导出或导入图库文件的那一次写入：编号、只认这一次的进度、取消与失败。`view` 是写入期间的进度条，没在写时为 `null`。
 * `run` 把编号交给要做的事；画师自己取消的不当失败报。
 */
export function useShareTransfer(
  action: SharePackageProgressEvent["action"],
  onError: (message: string) => void,
  onSavedWithWarning?: (message: string) => void,
) {
  const { t } = useTranslation(["library", "importing"]);
  const text = action === "export" ? "library:shareExport" : "importing:share";
  const [operation, setOperation] = useState<string | null>(null);
  const [progress, setProgress] = useState<ShareProgress | null>(null);
  const listening = useRef<((event: SharePackageProgressEvent) => void) | null>(null);

  useEffect(() => {
    if (!operation) return;
    const show = (event: SharePackageProgressEvent) => {
      if (listening.current === show && event.operationId === operation && event.action === action)
        setProgress(event.progress);
    };
    listening.current = show;
    // 忽略失败：进度监听注册失败只影响进度显示，写入仍会继续。
    const registered = onSharePackageProgress(show).catch(() => null);
    return () => {
      // 先让已排队的回调失效，注册完成后再退订。
      listening.current = null;
      // 忽略失败：旧回调已失效，退订失败不影响结果。
      void registered.then((unlisten) => unlisten?.()).catch(() => {});
    };
  }, [operation, action]);

  const run = async (write: (operationId: string) => Promise<void>) => {
    const id = crypto.randomUUID();
    setOperation(id);
    setProgress(null);
    try {
      await write(id);
    } catch (e) {
      if (onSavedWithWarning && isErrorCode(e, "savedDefinitionsNotSaved")) onSavedWithWarning(errorText(e));
      else if (!isErrorCode(e, "fileExportCancelled")) onError(errorText(e));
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
  const view = operation && (
    <div className="k-field" role="group" aria-label={t(`${text}.progress`)}>
      <progress
        className="k-task-progress"
        max={100}
        value={percent}
        aria-label={t(`${text}.progress`)}
        aria-valuenow={percent}
      />
      <p className="k-list-desc">
        {progress
          ? t(`${text}.progressBytes`, {
              percent,
              done: formatBytes(progress.doneBytes),
              total: formatBytes(progress.totalBytes),
            })
          : t(`${text}.starting`)}
      </p>
    </div>
  );
  return { busy: operation !== null, run, cancel, view };
}
