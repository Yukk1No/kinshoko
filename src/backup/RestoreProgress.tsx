// 恢复期间的进度与取消，三处恢复入口共用：设置里的备份日期、设置里选的旧备份文件夹、导入卡认出的备份。
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatBytes } from "../i18n/format";
import { cancelRestore } from "../ipc/shell";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { BACKUP_STATUS_KEY, backupStatusMirror } from "../state/settings";

/**
 * 原图写了多少，以及「取消」。总量算出来之前、原图写完之后（只剩核对与发布）显示 `busyText`；
 * 后端在发布前清空进度，零字节的参考组也随即收起取消。
 */
export function RestoreProgress({ busyText, onError }: { busyText: string; onError: (error: unknown) => void }) {
  const { t } = useTranslation("backup", { keyPrefix: "restore" });
  const status = useBackendMirror(backupStatusMirror, BACKUP_STATUS_KEY);
  useMirrorErrorReport(status.error, onError);
  const progress = status.value?.restoring ?? null;
  const [cancelling, setCancelling] = useState(false);
  const writing = progress !== null && progress.totalBytes > 0 && progress.doneBytes < progress.totalBytes;
  const cancellable = progress !== null && (progress.totalBytes === 0 || progress.doneBytes < progress.totalBytes);
  const cancel = () => {
    setCancelling(true);
    cancelRestore().catch((e: unknown) => {
      setCancelling(false);
      onError(e);
    });
  };
  return (
    <span className="restore-progress">
      <span role="status">
        {cancelling && progress !== null
          ? t("cancelling")
          : writing
            ? t("progress", { done: formatBytes(progress.doneBytes), total: formatBytes(progress.totalBytes) })
            : busyText}
      </span>
      {cancellable && !cancelling && (
        <button type="button" className="k-btn is-sm" onClick={cancel}>
          <span className="k-label">{t("cancel")}</span>
        </button>
      )}
    </span>
  );
}
