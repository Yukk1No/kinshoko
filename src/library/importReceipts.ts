import type { ImportProgress } from "../bindings/ImportProgress";
import type { ImportReport } from "../bindings/ImportReport";
import type { ImportTaskSnapshot } from "../bindings/ImportTaskSnapshot";
import type { FinishedImport, RunningImport } from "./ImportBar";

/**
 * 导入任务回执的归并模型（#317）：启动响应、进度与结束事件、任务轮询、关闭和上下文失效都作为事件交进来，
 * 按 taskId 记下事实，再投影出任务列表、选中的回执和卡片要显示的“进行中 / 已结束”。
 * 这里不做 IPC、不碰计时器；轮询和事件监听是 `useImportReceipts` 里的 adapter。
 *
 * 不变量：
 * - 任务身份与保存目标随任务固定，切换浏览位置不改变回执归属（模型不接受浏览范围）。
 * - 已有终态的任务不被迟到的启动响应或进度复活；另一个任务正在进行时，旧任务的事件不覆盖它（#76）。
 * - 已关闭的回执不被旧轮询或事件复活；关闭失败后由下一次轮询恢复。
 * - 成功统计只按当前可见上下文投影：事件带来的报告总是隐去成功项，上下文失效后旧轮询结果被拒绝。
 * - 取消请求不等于结束：有报告但仍在收尾（finishing）的任务属于进行中。
 */
export type ImportReceipts = {
  /** 上下文代次：安全模式或工作区变化时递增；轮询结果带着发出时的代次，不同就丢弃。 */
  readonly context: number;
  readonly completions: readonly ImportCompletion[];
  /** 轮询到的回执加上还没轮询到的启动记录，去掉已关闭的；上下文失效时原地隐去成功统计。 */
  readonly listed: readonly ImportTaskSnapshot[];
  /** 启动命令返回、轮询还没列出的任务回执（乐观记录）。 */
  readonly pending: ReadonlyMap<string, ImportTaskSnapshot>;
  readonly dismissProblems: ReadonlyMap<string, string>;
  /** 已请求关闭的任务；关闭失败时移出。 */
  readonly dismissed: ReadonlySet<string>;
  /** 由结束事件记下终态的任务。 */
  readonly ended: ReadonlySet<string>;
  /** 事件所见正在进行的任务：只有它的进度与结束被接受。 */
  readonly live: string | null;
  /** 事件所见的进行中（写入目标不是可写句柄时事件到不了，只作补充）。 */
  readonly progress: { taskId: string; progress: ImportProgress; libraryId?: string } | null;
  /** 事件所见最近一次结束的报告；开始新任务或关闭回执时收起。 */
  readonly report: { taskId: string; report: ImportReport; libraryId: string } | null;
  /** 画师选中的任务；没选过时投影按规则挑一个。 */
  readonly selected: string | null;
};

export type ReceiptEvent =
  /** 启动命令返回了任务 id；`receipt` 是按保存目标记下的乐观回执，没有保存目标时为 null。 */
  | { kind: "started"; taskId: string; receipt: ImportTaskSnapshot | null }
  | { kind: "progressed"; taskId: string; libraryId: string; progress: ImportProgress }
  | { kind: "finished"; taskId: string; libraryId: string; report: ImportReport }
  /** 任务轮询的结果；`context` 是发出读取时的代次。 */
  | { kind: "snapshotReceived"; context: number; tasks: readonly ImportTaskSnapshot[] }
  | { kind: "contextInvalidated" }
  | { kind: "selected"; taskId: string }
  /** 关闭卡片上的回执；`taskId` 为 null 表示卡片上只有事件带来的报告。 */
  | { kind: "dismissRequested"; taskId: string | null }
  | { kind: "dismissFailed"; taskId: string; problem?: string };

export const emptyReceipts: ImportReceipts = {
  context: 0,
  completions: [],
  listed: [],
  pending: new Map(),
  dismissProblems: new Map(),
  dismissed: new Set(),
  ended: new Set(),
  live: null,
  progress: null,
  report: null,
  selected: null,
};

/** 隐去成功的各类统计，只留需要重试或处理的项（安全模式或工作区变化后，新的回执到来之前）。 */
export function concealSuccesses(report: ImportReport): ImportReport {
  const items: ImportReport["items"] = [];
  let trashDuplicates = report.trashDuplicates;
  for (const item of report.items) {
    switch (item.outcome.kind) {
      case "trashDuplicate":
        trashDuplicates = true;
        break;
      case "readFailed":
      case "unsupported":
      case "emptyFile":
      case "skippedDeleted":
        items.push(item);
        break;
    }
  }
  return { ...report, privateSummary: true, eagleMissing: 0, trashDuplicates, items };
}

/** IPC 重建的明细按顺序比一次，不把整批路径和图片 ID 序列化成两份大字符串。 */
function sameReport(a: ImportReport | null, b: ImportReport | null) {
  if (a === b) return true;
  if (!a || !b || a.items.length !== b.items.length) return false;
  const { items, ...metadata } = a;
  const { items: otherItems, ...otherMetadata } = b;
  if (JSON.stringify(metadata) !== JSON.stringify(otherMetadata)) return false;
  return (
    items === otherItems ||
    items.every((item, i) => {
      const other = otherItems[i];
      if (item === other) return true;
      const x = item.outcome,
        y = other.outcome;
      if (item.path !== other.path || x.kind !== y.kind) return false;
      if ("imageId" in x && "imageId" in y && x.imageId !== y.imageId) return false;
      if (x.kind === "newVersion" && y.kind === "newVersion") return x.previousImageId === y.previousImageId;
      if (x.kind === "readFailed" && y.kind === "readFailed")
        return JSON.stringify(x.reason) === JSON.stringify(y.reason);
      return true;
    })
  );
}

/** 进度事件与任务轮询取更靠前的：写入目标不是可写句柄时事件到不了，启动时记下的 0/0 不能盖住轮询。 */
const furtherProgress = (event: ImportProgress, polled: ImportProgress) =>
  event.done !== polled.done
    ? event.done > polled.done
      ? event
      : polled
    : event.total >= polled.total
      ? event
      : polled;

/** 另一个任务正在进行：这个任务的事件不能覆盖它。 */
const other = (state: ImportReceipts, taskId: string) => state.live !== null && state.live !== taskId;

const withItem = <T>(set: ReadonlySet<T>, item: T) => new Set(set).add(item);
const withoutItem = <T>(set: ReadonlySet<T>, item: T) => {
  const next = new Set(set);
  next.delete(item);
  return next;
};

/** 卡片上这个任务的报告：轮询有就用轮询的，否则用事件带来的（隐去成功统计）。 */
const reportOf = (state: ImportReceipts, entry: ImportTaskSnapshot) =>
  entry.report ?? (state.report?.taskId === entry.taskId ? state.report.report : null);

function reduceReceipt(state: ImportReceipts, event: ReceiptEvent): ImportReceipts {
  switch (event.kind) {
    case "started": {
      const { taskId, receipt } = event;
      let next = state;
      // 乐观回执与选中不看终态：结束事件先到时，卡片仍借事件的报告显示这次结果。
      if (receipt) {
        const pending = new Map(state.pending).set(taskId, receipt);
        const listed = state.listed.some((t) => t.taskId === taskId) ? state.listed : [...state.listed, receipt];
        next = { ...next, pending, listed };
      }
      next = { ...next, selected: taskId };
      // 结束事件可能先于命令返回到达：任务已有终态，迟到的响应不再复活它（#76）。
      if (state.ended.has(taskId)) return next;
      return {
        ...next,
        live: taskId,
        report: null,
        // 进度事件可能先于命令返回到达，那时已经有了进度。
        progress: state.progress?.taskId === taskId ? state.progress : { taskId, progress: { done: 0, total: 0 } },
      };
    }
    case "progressed": {
      const { taskId, progress, libraryId } = event;
      // 已结束的任务不再复活；另一个任务正在进行时，旧任务的进度不覆盖它。
      if (state.ended.has(taskId) || other(state, taskId)) return state;
      return { ...state, live: taskId, progress: { taskId, progress, libraryId } };
    }
    case "finished": {
      const { taskId, report, libraryId } = event;
      if (state.ended.has(taskId) || other(state, taskId)) return state;
      return {
        ...state,
        ended: withItem(state.ended, taskId),
        live: null,
        progress: null,
        report: { taskId, report: concealSuccesses(report), libraryId },
      };
    }
    case "snapshotReceived": {
      // 上下文失效前发出的读取：结果可能含已经不该看到的成功统计，丢弃。
      if (event.context !== state.context) return state;
      const pending = new Map(state.pending);
      for (const task of event.tasks) pending.delete(task.taskId);
      const listed = [...event.tasks, ...pending.values()].filter((t) => !state.dismissed.has(t.taskId));
      const previous = new Map(state.listed.map((task) => [task.taskId, task]));
      for (const [index, task] of listed.entries()) {
        const prior = previous.get(task.taskId);
        if (!prior || prior === task) continue;
        // IPC 会重建对象。同一任务的明细也可能随可见性变化，不能只比任务号或张数。
        const { report, progress, ...fields } = task;
        const { report: old, progress: oldProgress, ...oldFields } = prior;
        if (!sameReport(report, old)) continue;
        if (JSON.stringify(fields) !== JSON.stringify(oldFields)) listed[index] = { ...task, report: old };
        else
          listed[index] =
            progress.done === oldProgress.done && progress.total === oldProgress.total ? prior : { ...prior, progress };
      }
      const samePending = pending.size === state.pending.size;
      const sameListed = listed.length === state.listed.length && listed.every((t, i) => t === state.listed[i]);
      if (samePending && sameListed) return state;
      return { ...state, pending: samePending ? state.pending : pending, listed: sameListed ? state.listed : listed };
    }
    case "contextInvalidated":
      return {
        ...state,
        context: state.context + 1,
        dismissProblems: new Map(),
        listed: state.listed.map((task) => ({
          ...task,
          progress: task.report ? { done: 0, total: 0 } : task.progress,
          report: task.report ? concealSuccesses(task.report) : null,
        })),
      };
    case "selected":
      return state.selected === event.taskId ? state : { ...state, selected: event.taskId };
    case "dismissRequested": {
      const next = state.report === null ? state : { ...state, report: null };
      const entry = event.taskId === null ? undefined : state.listed.find((t) => t.taskId === event.taskId);
      // 还在进行的任务没有可关闭的回执。
      if (!entry || !reportOf(state, entry)) return next;
      const pending = new Map(state.pending);
      pending.delete(entry.taskId);
      const dismissProblems = new Map(state.dismissProblems);
      dismissProblems.delete(entry.taskId);
      return {
        ...next,
        dismissProblems,
        pending,
        dismissed: withItem(state.dismissed, entry.taskId),
        listed: state.listed.filter((t) => t.taskId !== entry.taskId),
      };
    }
    case "dismissFailed":
      // 只撤销关闭；回执由下一次轮询重新列出。
      if (!state.dismissed.has(event.taskId)) return state;
      return {
        ...state,
        dismissed: withoutItem(state.dismissed, event.taskId),
        dismissProblems:
          event.problem === undefined
            ? state.dismissProblems
            : new Map(state.dismissProblems).set(event.taskId, event.problem),
      };
  }
}

export type ImportCompletion = FinishedImport &
  Pick<ImportTaskSnapshot, "warnings"> & {
    /** 报告来自轮询，是完整的；只有结束事件时隐去了成功的统计。 */
    settled: boolean;
  };

export type ReceiptProjection = {
  problem: string | null;
  /** 任务切换里列出的回执。 */
  tasks: readonly ImportTaskSnapshot[];
  /** 卡片上显示的回执（已叠上事件的进度与报告）。 */
  task: ImportTaskSnapshot | undefined;
  running: RunningImport | null;
  finished: FinishedImport | null;
  completions: readonly ImportCompletion[];
  /** 列表里还有进行中或收尾中的任务：轮询保持 400 ms。 */
  busy: boolean;
};

export function importPhase(task: ImportTaskSnapshot, report = task.report) {
  if (!report) return "running";
  return task.finishing ? "finalizing" : "finished";
}

const owner = (t: ImportTaskSnapshot) => ({
  taskId: t.taskId,
  libraryId: t.destination.libraryId,
  destination: t.destination,
  libraryName: t.libraryName,
  folderName: t.folderName ?? undefined,
});

export function receiptsBusy(listed: readonly ImportTaskSnapshot[]) {
  return listed.some((task) => importPhase(task) !== "finished");
}

export function receiveReceipt(state: ImportReceipts, event: ReceiptEvent): ImportReceipts {
  const next = reduceReceipt(state, event);
  if (next.listed === state.listed && next.report === state.report && next.dismissed === state.dismissed) return next;
  const completions = completedTasks(next);
  return completions.length === state.completions.length &&
    completions.every((entry, i) => entry === state.completions[i])
    ? next
    : { ...next, completions };
}

function completedTasks(state: ImportReceipts) {
  const { listed } = state;
  const previous = new Map(state.completions.map((entry) => [entry.taskId, entry]));
  const completions: ImportCompletion[] = listed.flatMap((entry) => {
    const report = reportOf(state, entry);
    if (!report || importPhase(entry, report) !== "finished") return [];
    const prior = previous.get(entry.taskId);
    if (
      prior &&
      prior.report === report &&
      prior.destination === entry.destination &&
      prior.libraryName === entry.libraryName &&
      prior.folderName === (entry.folderName ?? undefined) &&
      prior.warnings === entry.warnings &&
      prior.settled === (entry.report !== null)
    )
      return [prior];
    return [{ ...owner(entry), report, warnings: entry.warnings, settled: entry.report !== null }];
  });
  const event = state.report;
  if (event && !state.dismissed.has(event.taskId) && !listed.some((entry) => entry.taskId === event.taskId)) {
    const prior = previous.get(event.taskId);
    completions.push(
      prior?.report === event.report && !prior.destination
        ? prior
        : {
            ...event,
            warnings: [],
            settled: false,
          },
    );
  }
  return completions;
}

export function projectReceipts(state: ImportReceipts): ReceiptProjection {
  const { listed } = state;
  const selected =
    listed.find((t) => t.taskId === state.selected) ?? listed.find((t) => t.report === null) ?? listed.at(-1);
  const task = selected
    ? {
        ...selected,
        report: reportOf(state, selected),
        progress:
          state.progress?.taskId === selected.taskId
            ? furtherProgress(state.progress.progress, selected.progress)
            : selected.progress,
      }
    : undefined;
  // 已关闭的回执不再借事件记下的“进行中”复活（#98 本机 r14）。
  const fallbackRunning = state.progress && !state.dismissed.has(state.progress.taskId) ? state.progress : null;
  const phase = task && importPhase(task);
  const running = task
    ? phase !== "finished"
      ? { ...owner(task), progress: task.progress, finalizing: phase === "finalizing" }
      : null
    : fallbackRunning;
  const finished = task
    ? task.report && phase === "finished"
      ? { ...owner(task), report: task.report }
      : null
    : state.report;
  return {
    problem: task ? (state.dismissProblems.get(task.taskId) ?? null) : null,
    tasks: listed,
    task,
    running,
    finished,
    completions: state.completions,
    busy: receiptsBusy(listed),
  };
}

/** 回执模型的容器：事件按到达顺序交给纯模型，状态没变时不通知。 */
export function createReceiptStore() {
  let state: ImportReceipts = emptyReceipts;
  let view = projectReceipts(state);
  const listeners = new Set<() => void>();
  return {
    get: () => view,
    context: () => state.context,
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
      view = projectReceipts(next);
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
