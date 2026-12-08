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

/**
 * 导入任务回执（#317）：事实与投影都在 `importReceipts` 里，这里只是 adapter——
 * 任务轮询、资料库的进度与结束事件、安全模式与工作区变化，以及启动、选择和关闭的入口。
 * 回执跟着导入菜单（与工作区同生共死），不跨工作区保留。
 */
export function useImportReceipts() {
  const [store] = useState(createReceiptStore);
  const state = useSyncExternalStore(store.subscribe, store.get);
  const view = useMemo(() => projectReceipts(state), [state]);
  const [problem, setProblem] = useState<string | null>(null);
  // 任务回执的轮询：有进行中的任务时每 400 ms 读一次进度；空闲时每次加倍、最长 3.2 s。
  // 安全模式或工作区变化后立即隐去成功统计、作废在途读取，并回到 400 ms。内容没变时模型不出新状态，卡片不重新渲染。
  const poke = useRef<() => void>(() => {});
  useEffect(() => {
    let alive = true,
      timer: ReturnType<typeof setTimeout> | undefined,
      delay = POLL_MIN;
    let previousNotices: ReadonlySet<string> | null = noticedTasks();
    const schedule = () => {
      clearTimeout(timer);
      if (alive) timer = setTimeout(refresh, delay);
    };
    const invalidate = () => {
      store.dispatch({ kind: "contextInvalidated" });
      delay = POLL_MIN;
      schedule();
    };
    const safe = onSafeModeSetting(invalidate),
      workspace = onWorkspaceChanged(invalidate);
    const events = onLibraryEvent((event) => {
      if (!alive) return;
      if (event.kind === "taskProgress") store.dispatch({ ...event, kind: "progressed" });
      else if (event.kind === "taskFinished") store.dispatch({ ...event, kind: "finished" });
    });
    function refresh() {
      const context = store.get().context;
      void importTasks()
        .then(
          (tasks) => {
            if (!alive || context !== store.get().context) return;
            if (previousNotices) {
              forgetMissingNotices(previousNotices, new Set(tasks.map((task) => task.taskId)));
              previousNotices = null;
            }
            store.dispatch({ kind: "snapshotReceived", context, tasks });
            delay = projectReceipts(store.get()).busy ? POLL_MIN : Math.min(delay * 2, POLL_MAX);
          },
          (error) => {
            // 读取期间修订变了只是过时，下一次轮询重读，不显示成问题（#98 本机 r16）。
            if (alive && context === store.get().context && !isCursorExpired(error)) setProblem(errorText(error));
          },
        )
        .finally(schedule);
    }
    poke.current = () => {
      delay = POLL_MIN;
      schedule();
    };
    refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
      poke.current = () => {};
      void safe.then((stop) => stop());
      void workspace.then((stop) => stop());
      void events.then((stop) => stop());
    };
  }, [store]);

  /** 启动命令返回了任务 id；`receipt` 是按保存目标记下的乐观回执。 */
  const started = useCallback(
    (taskId: string, receipt: ImportTaskSnapshot | null) => {
      store.dispatch({ kind: "started", taskId, receipt });
      poke.current();
    },
    [store],
  );
  const select = useCallback((taskId: string) => store.dispatch({ kind: "selected", taskId }), [store]);
  /** 关闭卡片上的回执；后端拒绝时撤销关闭，回执由下一次轮询恢复。 */
  const dismiss = useCallback(() => {
    const task = projectReceipts(store.get()).task;
    const closing = task?.report ? task : null;
    store.dispatch({ kind: "dismissRequested", taskId: closing?.taskId ?? null });
    if (!closing) return;
    void dismissImport(closing.destination.libraryId, closing.taskId).catch((error) => {
      store.dispatch({ kind: "dismissFailed", taskId: closing.taskId });
      setProblem(errorText(error));
    });
  }, [store]);

  return { ...view, problem, started, select, dismiss };
}
