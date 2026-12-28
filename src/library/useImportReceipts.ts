import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ImportTaskSnapshot } from "../bindings/ImportTaskSnapshot";
import {
  dismissImport,
  importTasks,
  isCursorExpired,
  onLibraryEvent,
  onSafeModeSetting,
  onWorkspaceChanged,
} from "../ipc";
import { errorText } from "../ipc/commandError";
import { forgetMissingNotices, noticedTasks } from "./importNoticeHistory";
import {
  emptyReceipts,
  projectReceipts,
  receiveReceipt,
  receiptsBusy,
  type ImportReceipts,
  type ReceiptEvent,
} from "./importReceipts";

const POLL_MIN = 400,
  POLL_MAX = 3200;

/** 回执模型的容器：事件按到达顺序交给纯模型，状态没变时不通知。 */
function createReceiptStore() {
  let state: ImportReceipts = emptyReceipts;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    dispatch(event: ReceiptEvent) {
      const next = receiveReceipt(state, event);
      if (next === state) return;
      // 只在接收新的完成报告时固定分类所读的字段，不重复遍历进度未涉及的明细。
      if (next.completions !== state.completions) {
        for (const { report } of next.completions) {
          if (Object.isFrozen(report)) continue;
          for (const item of report.items) {
            Object.freeze(item.outcome);
            Object.freeze(item);
          }
          Object.freeze(report.items);
          Object.freeze(report);
        }
      }
      state = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** 每个挂载实例只有一个轮询器。启动任务可以越过慢读，只有当前上下文最后发出的读取能交付。 */
function createReceiptPoller(store: ReturnType<typeof createReceiptStore>, report: (problem: string | null) => void) {
  let alive = true;
  let sequence = 0;
  let delay = POLL_MIN;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previousNotices: ReadonlySet<string> | null = noticedTasks();

  function schedule(next: number) {
    // 已排好的催读不被后续催读或在途读取的完成推迟。
    if (timer !== undefined && delay <= next) return;
    clearTimeout(timer);
    delay = next;
    timer = setTimeout(refresh, delay);
  }

  async function refresh() {
    timer = undefined;
    const context = store.get().context;
    const read = ++sequence;
    const current = () => alive && context === store.get().context && read === sequence;
    let tasks: ImportTaskSnapshot[];
    try {
      tasks = await importTasks();
    } catch (error) {
      if (!current()) return;
      // 读取期间修订变了只是过时，下一次轮询重读，不显示成问题（#98 本机 r16）。
      if (!isCursorExpired(error)) report(errorText(error));
      schedule(delay);
      return;
    }
    if (!current()) return;
    report(null);
    if (previousNotices) {
      forgetMissingNotices(previousNotices, new Set(tasks.map((task) => task.taskId)));
      previousNotices = null;
    }
    store.dispatch({ kind: "snapshotReceived", context, tasks });
    schedule(receiptsBusy(store.get().listed) ? POLL_MIN : Math.min(delay * 2, POLL_MAX));
  }

  return {
    refresh,
    poke() {
      if (alive) schedule(POLL_MIN);
    },
    invalidate() {
      if (!alive) return;
      report(null);
      store.dispatch({ kind: "contextInvalidated" });
      schedule(POLL_MIN);
    },
    dispose() {
      alive = false;
      clearTimeout(timer);
    },
  };
}

/**
 * 导入任务回执（#317）：事实与投影都在 `importReceipts` 里，这里只是 adapter——
 * 任务轮询、资料库的进度与结束事件、安全模式与工作区变化，以及启动、选择和关闭的入口。
 * 回执跟着导入菜单（与工作区同生共死），不跨工作区保留。
 */
export function useImportReceipts() {
  const [store] = useState(createReceiptStore);
  const state = useSyncExternalStore(store.subscribe, store.get);
  const view = useMemo(() => projectReceipts(state), [state]);
  const [readProblem, setReadProblem] = useState<string | null>(null);
  const [dismissProblems, setDismissProblems] = useState(() => new Map<string, string>());
  const problem = view.task ? (dismissProblems.get(view.task.taskId) ?? null) : null;
  const poller = useRef<ReturnType<typeof createReceiptPoller> | null>(null);
  useEffect(() => {
    const poll = createReceiptPoller(store, setReadProblem);
    poller.current = poll;
    const invalidate = () => {
      if (poller.current !== poll) return;
      poll.invalidate();
      setDismissProblems(new Map());
    };
    const safe = onSafeModeSetting(invalidate),
      workspace = onWorkspaceChanged(invalidate);
    const events = onLibraryEvent((event) => {
      if (poller.current !== poll) return;
      if (event.kind === "taskProgress") store.dispatch({ ...event, kind: "progressed" });
      else if (event.kind === "taskFinished") store.dispatch({ ...event, kind: "finished" });
    });
    void poll.refresh();
    return () => {
      poller.current = null;
      poll.dispose();
      void safe.then((stop) => stop());
      void workspace.then((stop) => stop());
      void events.then((stop) => stop());
    };
  }, [store]);

  /** 启动命令返回了任务 id；`receipt` 是按保存目标记下的乐观回执。 */
  const started = useCallback(
    (taskId: string, receipt: ImportTaskSnapshot | null) => {
      store.dispatch({ kind: "started", taskId, receipt });
      poller.current?.poke();
    },
    [store],
  );
  const select = useCallback((taskId: string) => store.dispatch({ kind: "selected", taskId }), [store]);
  /** 关闭回执，不指明时是卡片上的那一份；后端拒绝时撤销关闭，回执由下一次轮询恢复。 */
  const dismiss = useCallback(
    (taskId?: string) => {
      const shown = projectReceipts(store.get());
      const task = taskId === undefined ? shown.task : shown.tasks.find((entry) => entry.taskId === taskId);
      const closing = task?.report ? task : null;
      store.dispatch({ kind: "dismissRequested", taskId: closing?.taskId ?? null });
      if (!closing) return;
      const context = store.get().context;
      setDismissProblems((previous) => {
        if (!previous.has(closing.taskId)) return previous;
        const next = new Map(previous);
        next.delete(closing.taskId);
        return next;
      });
      void dismissImport(closing.destination.libraryId, closing.taskId).catch((error) => {
        store.dispatch({ kind: "dismissFailed", taskId: closing.taskId });
        if (context !== store.get().context) return;
        const message = errorText(error);
        setDismissProblems((previous) => new Map(previous).set(closing.taskId, message));
      });
    },
    [store],
  );

  return { ...view, readProblem, problem, started, select, dismiss };
}
