import { useEffect, useEffectEvent, useRef, useState } from "react";
import { onSafeModeSetting, onWorkspaceChanged } from "../ipc";
import { describeCommandError } from "../ipc/commandError";
import { useToast } from "../ui/Toast";
import { useTranslation } from "react-i18next";
import type { FinishedImport } from "./ImportBar";
import type { SaveDestination } from "../bindings/SaveDestination";
import { importNotice } from "./ImportBarParts";
import { noticedTasks, rememberNotice } from "./importNoticeHistory";
import type { ImportCompletion } from "./importReceipts";
import type { LibraryRecovery } from "./useImportRecovery";

/**
 * 导入的一次性提示走轻提示管线（#388）：结束、出错、上次中断与封印项重复。结束的提示带“查看”，打开结果回执卡；
 * 回执也可从导入菜单的“导入任务”打开。
 */
export function useImportNotices({
  finished,
  completions,
  owner,
  warnings = [],
  onSelectTask,
  onShowDestination,
  directTasks,
  inView,
  undo,
  recovery,
  dismissRecovery,
  reimport,
  sealedTask,
  showSealed,
}: {
  finished: FinishedImport | null;
  completions?: readonly ImportCompletion[];
  owner: string | null;
  warnings?: readonly string[];
  /** 让导入菜单选中某个任务：“查看”先选中它，回执显示的才是这条提示的任务。 */
  onSelectTask?: (taskId: string) => void;
  /** 去导入的位置（图库与文件夹）看结果。 */
  onShowDestination?: (destination: SaveDestination) => void;
  /** 松手就直接放进文件夹的任务：没有经过确认，结束的提示带“撤销”。 */
  directTasks: ReadonlySet<string>;
  /** 这个位置正显示在眼前，结束的提示不用再带“查看”。 */
  inView: (destination: SaveDestination) => boolean;
  undo: (libraryId: string, taskId: string) => void;
  recovery: LibraryRecovery | null;
  dismissRecovery: (recovery: LibraryRecovery) => void;
  /** 把上次中断时撤回的文件重新导入回它们所在的资料库。 */
  reimport: (paths: string[], libraryId: string) => void;
  sealedTask: string | null;
  showSealed: (taskId: string) => void;
}) {
  const toast = useToast();
  const { t } = useTranslation("importing");
  /** 结果回执是否打开；打开时随导入菜单所选的任务切换。 */
  const [receipt, setReceipt] = useState(false);
  const report = finished?.report ?? null;
  const latest = useRef({ reimport, onSelectTask, showSealed, onShowDestination, inView, undo });
  latest.current = { reimport, onSelectTask, showSealed, onShowDestination, inView, undo };

  // 上次导入中断或原文件夹里有不认识的文件：每个图库提示一次，可直接把撤回的文件重新导入回那个图库。
  // biome-ignore lint/correctness/useExhaustiveDependencies(t): 换界面语言不收起重弹这条提示
  useEffect(() => {
    if (!recovery) return;
    const { interrupted, orphans } = recovery.report;
    let current = true;
    const id = toast.show({
      title: interrupted.length > 0 ? t("recovery.interrupted") : t("recovery.orphans"),
      description: t("recovery.inLibrary", {
        library: recovery.libraryName,
        summary: [
          interrupted.length > 0 && t("recovery.withdrawn", { count: interrupted.length }),
          orphans.length > 0 && t("recovery.kept", { count: orphans.length }),
        ]
          .filter(Boolean)
          .join(t("recovery.separator")),
      }),
      timeout: 0,
      action:
        interrupted.length > 0
          ? {
              label: t("recovery.reimport"),
              onClick: () => {
                if (!current) return;
                toast.close(id);
                latest.current.reimport(interrupted, recovery.libraryId);
              },
            }
          : undefined,
      onClose: () => {
        if (current) dismissRecovery(recovery);
      },
    });
    return () => {
      current = false;
      toast.close(id);
    };
  }, [toast, recovery, dismissRecovery]);

  // 导入结束：每个任务一条轻提示，不受回执卡当前选中的任务影响。
  const standaloneNotice = !completions && report ? importNotice(report, owner, warnings) : null;
  const shownNotices = useRef(new Map<string, { id: string; key: string } | null>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: 回执列表或独立提示内容变动才更新提示；receipt 只在任务第一次出现时读
  useEffect(() => {
    const candidates = completions
      ? completions.map((entry) => ({
          entry,
          notice: importNotice(
            entry.report,
            entry.libraryName
              ? t("owner", { library: entry.libraryName, folder: entry.folderName ?? t("unassigned") })
              : null,
            entry.warnings.map(describeCommandError),
            // 回执里是从顶层写起的路径，提示里只说这一个文件夹。
            directTasks.has(entry.taskId) ? entry.folderName?.split(" / ").at(-1) : undefined,
          ),
          // 结束事件的报告隐去了成功的张数：直接放进去的等轮询到完整的再说，免得先弹一句再改口。
          waiting: directTasks.has(entry.taskId) && !entry.settled,
        }))
      : finished && standaloneNotice
        ? [{ entry: finished, notice: standaloneNotice, waiting: false }]
        : [];
    const seen = noticedTasks();
    for (const { entry, notice, waiting } of candidates) {
      const { taskId } = entry;
      const existing = shownNotices.current.get(taskId);
      if (existing === null || (existing === undefined && waiting)) continue;
      const target = entry.destination ?? (entry.libraryId ? { libraryId: entry.libraryId, folderId: null } : null);
      const direct = target !== null && directTasks.has(taskId);
      const options = (id: () => string) =>
        notice.toast(
          () => {
            toast.close(id());
            latest.current.onSelectTask?.(taskId);
            setReceipt(true);
          },
          target && onShowDestination && !(direct && latest.current.inView(target))
            ? () => {
                toast.close(id());
                latest.current.onShowDestination?.(target);
              }
            : undefined,
          direct ? () => latest.current.undo(target.libraryId, taskId) : undefined,
        );
      if (existing !== undefined) {
        if (existing.key !== notice.key) {
          toast.update(
            existing.id,
            options(() => existing.id),
          );
          shownNotices.current.set(taskId, { id: existing.id, key: notice.key });
        }
        continue;
      }
      if (seen.has(taskId)) {
        shownNotices.current.set(taskId, null);
        continue;
      }
      rememberNotice(taskId);
      if (receipt && taskId === finished?.taskId) {
        shownNotices.current.set(taskId, null);
        continue;
      }
      const id: string = toast.show({
        ...options(() => id),
        onClose: () => shownNotices.current.set(taskId, null),
      });
      shownNotices.current.set(taskId, { id, key: notice.key });
    }
  }, [toast, completions, directTasks, finished?.taskId, standaloneNotice?.key]);
  // 安全模式或工作区变化时，别的任务留着的提示无法跟着收起数字，直接收起；所选任务的提示由上面原地更新。
  const selectedTask = finished?.taskId ?? null;
  const conceal = useEffectEvent(() => {
    for (const [taskId, shown] of shownNotices.current) {
      if (shown && taskId !== selectedTask) {
        toast.close(shown.id);
        shownNotices.current.set(taskId, null);
      }
    }
  });
  useEffect(() => {
    const safe = onSafeModeSetting(conceal),
      workspace = onWorkspaceChanged(conceal);
    return () => {
      void safe.then((stop) => stop());
      void workspace.then((stop) => stop());
    };
  }, []);

  // 封印项重复：#78 规定的原文，不点名内容类别，不给数量。错过时可从回执里再展开。
  // biome-ignore lint/correctness/useExhaustiveDependencies(t): 换界面语言不收起重弹这条提示
  useEffect(() => {
    if (sealedTask === null) return;
    const id = toast.show({
      title: t("sealed.prompt"),
      action: {
        label: t("sealed.expand"),
        onClick: () => {
          toast.close(id);
          latest.current.showSealed(sealedTask);
        },
      },
    });
    return () => toast.close(id);
  }, [toast, sealedTask]);

  /** 回执关掉（任务回执被删除）时，它的结束提示也收起，免得“查看”指向已不存在的任务。 */
  const closeReceipt = (taskId: string | undefined) => {
    setReceipt(false);
    const shown = taskId === undefined ? null : shownNotices.current.get(taskId);
    if (taskId !== undefined && shown) {
      toast.close(shown.id);
      shownNotices.current.set(taskId, null);
    }
  };
  return { receiptOpen: report !== null && receipt, setReceipt, closeReceipt };
}
