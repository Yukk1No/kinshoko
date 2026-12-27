import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ImportUndoResult } from "../bindings/ImportUndoResult";
import { undoImportBatch } from "../ipc";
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
  return useCallback(
    (libraryId: string, taskId: string) => {
      const report = ({ undoneCount, skippedCount, privateSummary }: ImportUndoResult) => {
        const { t, dismissReceipt } = latest.current;
        const kept = privateSummary
          ? t("someKept")
          : skippedCount > 0
            ? t("kept", { count: skippedCount })
            : undefined;
        toast.show({
          title: undoneCount > 0 ? t("done") : t("nothing"),
          description: kept,
          tone: undoneCount > 0 ? "success" : "info",
        });
        // 全部撤销后这份回执说的已经不是现状。
        if (undoneCount > 0 && !kept) dismissReceipt(taskId);
      };
      const run = () => {
        undoImportBatch(libraryId, taskId).then(report, (error) => {
          const { t } = latest.current;
          toast.error(t("failed", { error: errorText(error) }), { action: { label: t("retry"), onClick: run } });
        });
      };
      run();
    },
    [toast],
  );
}
