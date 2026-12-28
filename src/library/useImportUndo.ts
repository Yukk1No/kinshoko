import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ImportUndoResult } from "../bindings/ImportUndoResult";
import { onSafeModeSetting, onWorkspaceChanged, undoImportBatch } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useToast } from "../ui/Toast";
import { noticedTasks } from "./importNoticeHistory";

// 部分撤销后回执还在，重开窗口也不能再次提交。只记任务号，沿用结束提示的保留范围。
const consumedKey = "kinshoko.import.consumedUndo";
function consumedTasks(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(consumedKey) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function rememberConsumed(taskId: string) {
  try {
    const retained = noticedTasks();
    const consumed = new Set([...consumedTasks()].filter((id) => retained.has(id)));
    localStorage.setItem(consumedKey, JSON.stringify([...consumed.add(taskId)]));
  } catch {
    // 忽略失败：存不下时，当前窗口仍会阻止重复提交。
  }
}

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
  // 轻提示、回执卡和失败重试共用同一把锁。后端即使只撤销了一部分也会消耗批次。
  const [unavailable, setUnavailable] = useState(consumedTasks);
  const claimed = useRef(unavailable);
  const undo = useCallback(
    (libraryId: string, taskId: string) => {
      const context = notices.current;
      const report = ({ undoneCount, skippedCount, privateSummary }: ImportUndoResult) => {
        rememberConsumed(taskId);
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
        if (context !== notices.current || claimed.current.has(taskId)) return;
        claimed.current = new Set(claimed.current).add(taskId);
        setUnavailable(claimed.current);
        undoImportBatch(libraryId, taskId).then(report, (error) => {
          claimed.current = new Set(claimed.current);
          claimed.current.delete(taskId);
          setUnavailable(claimed.current);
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
  return { undo, unavailable };
}
