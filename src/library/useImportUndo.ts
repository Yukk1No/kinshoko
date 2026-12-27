import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ImportUndoResult } from "../bindings/ImportUndoResult";
import { onSafeModeSetting, onWorkspaceChanged, undoImportBatch } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useToast } from "../ui/Toast";

/**
 * 撤销一次导入：这次放进来的图移走，导入后又改过的留着并说明几张。
 * 有封印项时后端不给数量，也不说明是哪些，这里只说有图没撤销。
 */
export function useImportUndo(dismissReceipt: (taskId: string) => void) {
  const toast = useToast();
  const { t } = useTranslation("importing", { keyPrefix: "undo" });
  const latest = useRef({ t, dismissReceipt });
  useEffect(() => {
    latest.current = { t, dismissReceipt };
  });
  // 每个可见性上下文单独记录提示，切换后也不再显示旧请求迟到的统计。
  const notices = useRef(new Set<string>());
  useEffect(() => {
    const conceal = () => {
      const previous = notices.current;
      notices.current = new Set();
      for (const id of previous) toast.close(id);
    };
    const safe = onSafeModeSetting(conceal);
    const workspace = onWorkspaceChanged(conceal);
    return () => {
      conceal();
      void safe.then((stop) => stop());
      void workspace.then((stop) => stop());
    };
  }, [toast]);
  return useCallback(
    (libraryId: string, taskId: string) => {
      const context = notices.current;
      const report = ({ undoneCount, skippedCount, privateSummary }: ImportUndoResult) => {
        if (context !== notices.current) return;
        const { t, dismissReceipt } = latest.current;
        const kept = privateSummary ? t("someKept") : skippedCount > 0 ? t("kept", { count: skippedCount }) : undefined;
        const id: string = toast.show({
          onClose: () => context.delete(id),
          title: undoneCount > 0 ? t("done") : t("nothing"),
          description: kept,
          tone: undoneCount > 0 ? "success" : "info",
        });
        context.add(id);
        // 全部撤销后这份回执说的已经不是现状。
        if (undoneCount > 0 && !kept) dismissReceipt(taskId);
      };
      const run = () => {
        if (context !== notices.current) return;
        undoImportBatch(libraryId, taskId).then(report, (error) => {
          if (context !== notices.current) return;
          const { t } = latest.current;
          const id: string = toast.error(t("failed", { error: errorText(error) }), {
            action: { label: t("retry"), onClick: run },
            onClose: () => context.delete(id),
          });
          context.add(id);
        });
      };
      run();
    },
    [toast],
  );
}
