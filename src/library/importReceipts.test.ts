import { describe, expect, it, vi } from "vitest";
import type { ImportReport } from "../bindings/ImportReport";
import type { ImportTaskSnapshot } from "../bindings/ImportTaskSnapshot";
import {
  emptyReceipts,
  projectReceipts,
  receiveReceipt,
  type ImportReceipts,
  type ReceiptEvent,
} from "./importReceipts";

const report = (cancelled = false): ImportReport => ({
  sealedDuplicates: false,
  privateSummary: false,
  trashDuplicates: false,
  cancelled,
  fromEagle: false,
  eagleMissing: 0,
  eagleRelocations: [],
  items: [
    { path: "new.png", outcome: { kind: "imported", imageId: "i1" } },
    { path: "bad.png", outcome: { kind: "readFailed", reason: { code: "system", detail: "busy" } } },
  ],
});

const snapshot = (taskId: string, patch: Partial<ImportTaskSnapshot> = {}): ImportTaskSnapshot => ({
  taskId,
  destination: { libraryId: "L1", folderId: null },
  libraryName: "参考",
  folderName: null,
  progress: { done: 0, total: 0 },
  report: null,
  finishing: false,
  warnings: [],
  ...patch,
});

const run = (...events: ReceiptEvent[]) => events.reduce(receiveReceipt, emptyReceipts);
const then = (state: ImportReceipts, ...events: ReceiptEvent[]) => events.reduce(receiveReceipt, state);
const started = (taskId: string, receipt: ImportTaskSnapshot | null = snapshot(taskId)): ReceiptEvent => ({
  kind: "started",
  taskId,
  receipt,
});
const progressed = (taskId: string, done: number, total: number, libraryId = "L1"): ReceiptEvent => ({
  kind: "progressed",
  taskId,
  libraryId,
  progress: { done, total },
});
const finished = (taskId: string, libraryId = "L1"): ReceiptEvent => ({
  kind: "finished",
  taskId,
  libraryId,
  report: report(),
});
const polled = (context: number, ...tasks: ImportTaskSnapshot[]): ReceiptEvent => ({
  kind: "snapshotReceived",
  context,
  tasks,
});
const shown = (state: ImportReceipts) => projectReceipts(state);
const successes = (r: ImportReport | undefined) => r?.items.filter((item) => item.outcome.kind === "imported").length;

describe("终态不被迟到的启动响应或进度复活", () => {
  it("结束事件先到、启动响应后到：仍是已结束", () => {
    const state = run(progressed("T1", 1, 1), finished("T1"), started("T1", null), progressed("T1", 1, 1));
    expect(shown(state).running).toBeNull();
    expect(shown(state).finished?.taskId).toBe("T1");
  });

  it("进度先到、启动响应后到：保留进度，仍在进行", () => {
    const state = run(progressed("T1", 1, 3), started("T1", null));
    expect(shown(state).running).toMatchObject({ taskId: "T1", progress: { done: 1, total: 3 } });
  });

  it("带回执的启动响应在结束事件之后到达：卡片用事件的报告，不显示进行中", () => {
    const state = run(finished("T1"), started("T1"));
    expect(shown(state).running).toBeNull();
    expect(shown(state).finished?.taskId).toBe("T1");
  });
});

describe("新旧任务交错不串台", () => {
  it("新任务进行中时，旧任务的进度与结束都不覆盖它，也不把旧任务记成已结束", () => {
    let state = run(started("T1", null), finished("T1"), started("T2", null), progressed("T2", 1, 5));
    state = then(state, progressed("T1", 1, 1), finished("T1"), finished("T9", "L2"));
    expect(shown(state).running).toMatchObject({ taskId: "T2", progress: { done: 1, total: 5 } });
    expect(shown(state).finished).toBeNull();
    // 别的资料库那条被丢掉的结束不算终态：之后它若真的开始，照常显示。
    state = then(state, finished("T2"), started("T9", null));
    expect(shown(state).running?.taskId).toBe("T9");
  });

  it("开始新任务时清掉上一次事件带来的报告", () => {
    const state = run(started("T1", null), finished("T1"), started("T2", null));
    expect(shown(state).finished).toBeNull();
    expect(shown(state).running?.taskId).toBe("T2");
  });
});

describe("轮询与事件的归并", () => {
  it("列表是轮询结果加上还没轮询到的启动记录；轮询到之后不再重复", () => {
    let state = run(polled(0, snapshot("A", { report: report() })), started("B"));
    expect(shown(state).tasks.map((t) => t.taskId)).toEqual(["A", "B"]);
    state = then(state, polled(0, snapshot("A", { report: report() })));
    expect(shown(state).tasks.map((t) => t.taskId)).toEqual(["A", "B"]);
    state = then(state, polled(0, snapshot("B", { progress: { done: 2, total: 4 } })));
    expect(shown(state).tasks.map((t) => t.taskId)).toEqual(["B"]);
  });

  it("只有事件的任务不进列表；没有列表时事件的进行中作为卡片", () => {
    const state = run(progressed("X", 1, 2, "L2"));
    expect(shown(state).tasks).toEqual([]);
    expect(shown(state).running).toMatchObject({ taskId: "X", libraryId: "L2" });
  });

  it("进度取事件与轮询中更靠前的", () => {
    const base = run(polled(0, snapshot("T", { progress: { done: 5, total: 30 } })));
    expect(shown(then(base, progressed("T", 0, 0))).running?.progress).toEqual({ done: 5, total: 30 });
    expect(shown(then(base, progressed("T", 9, 30))).running?.progress).toEqual({ done: 9, total: 30 });
  });

  it("事件带来的报告总是隐去成功统计；轮询的报告原样显示", () => {
    const fromEvent = run(started("T"), finished("T"));
    expect(shown(fromEvent).finished?.report.privateSummary).toBe(true);
    expect(successes(shown(fromEvent).finished?.report)).toBe(0);
    const fromPoll = then(fromEvent, polled(0, snapshot("T", { report: report() })));
    expect(successes(shown(fromPoll).finished?.report)).toBe(1);
  });

  it("跨库任务的回执只靠轮询，保存目标取任务自己的", () => {
    const other = snapshot("O", {
      destination: { libraryId: "L2", folderId: "F" },
      libraryName: "另一个",
      folderName: "人物",
      progress: { done: 1, total: 4 },
    });
    const state = run(polled(0, other));
    expect(shown(state).running).toMatchObject({
      taskId: "O",
      libraryId: "L2",
      destination: { libraryId: "L2", folderId: "F" },
      libraryName: "另一个",
      folderName: "人物",
    });
  });

  it("有报告但仍在收尾的任务属于进行中；取消请求不等于结束", () => {
    const state = run(polled(0, snapshot("T", { report: report(true), finishing: true })));
    expect(shown(state).running?.taskId).toBe("T");
    expect(shown(state).finished).toBeNull();
    expect(shown(state).task?.report?.cancelled).toBe(true);
    expect(shown(state).busy).toBe(true);
    expect(shown(then(state, polled(0, snapshot("T", { report: report(true) })))).busy).toBe(false);
  });

  it("内容没变的轮询与无效事件不产生新状态", () => {
    const state = run(polled(0, snapshot("A", { report: report() })), progressed("Z", 1, 1));
    expect(then(state, polled(0, snapshot("A", { report: report() })))).toBe(state);
    expect(then(state, finished("Q"))).toBe(state);
    expect(then(state, { kind: "dismissFailed", taskId: "nobody" })).toBe(state);
  });
});

describe("关闭回执", () => {
  const ended = () => run(polled(0, snapshot("A", { report: report() })));

  it("关闭后旧轮询与事件都不让它复活", () => {
    let state = then(ended(), progressed("A", 1, 1), { kind: "dismissRequested", taskId: "A" });
    expect(shown(state).tasks).toEqual([]);
    state = then(state, polled(0, snapshot("A", { report: report() })));
    expect(shown(state).tasks).toEqual([]);
    expect(shown(state).running).toBeNull();
    expect(shown(state).finished).toBeNull();
  });

  it("关闭失败时恢复：下一次轮询重新列出", () => {
    let state = then(ended(), { kind: "dismissRequested", taskId: "A" }, { kind: "dismissFailed", taskId: "A" });
    expect(shown(state).tasks).toEqual([]);
    state = then(state, polled(0, snapshot("A", { report: report() })));
    expect(shown(state).tasks.map((t) => t.taskId)).toEqual(["A"]);
  });

  it("还在进行的任务不能关闭；关闭总会收起事件带来的报告", () => {
    const running = run(polled(0, snapshot("R")));
    expect(shown(then(running, { kind: "dismissRequested", taskId: "R" })).tasks).toHaveLength(1);
    const fallback = then(run(started("E", null), finished("E")), { kind: "dismissRequested", taskId: null });
    expect(shown(fallback).finished).toBeNull();
  });

  it("关闭还没轮询到的启动记录后，它也不再出现", () => {
    let state = run(started("B"), finished("B"), { kind: "dismissRequested", taskId: "B" });
    expect(shown(state).tasks).toEqual([]);
    state = then(state, polled(0));
    expect(shown(state).tasks).toEqual([]);
  });
});

describe("上下文失效", () => {
  it("立即隐去成功统计，拒绝失效前发出的轮询，接受之后的", () => {
    let state = run(polled(0, snapshot("A", { report: report(), progress: { done: 2, total: 2 } })));
    state = then(state, { kind: "contextInvalidated" });
    const concealed = shown(state).task!;
    expect(successes(concealed.report!)).toBe(0);
    expect(concealed.report!.items.map((item) => item.path)).toEqual(["bad.png"]);
    expect(concealed.progress).toEqual({ done: 0, total: 0 });
    expect(then(state, polled(0, snapshot("A", { report: report() })))).toBe(state);
    state = then(state, polled(state.context, snapshot("A", { report: report() })));
    expect(successes(shown(state).task!.report!)).toBe(1);
  });

  it("任务身份与保存目标不随上下文改变", () => {
    const state = run(polled(0, snapshot("A", { destination: { libraryId: "L2", folderId: null } })), {
      kind: "contextInvalidated",
    });
    expect(shown(state).task).toMatchObject({ taskId: "A", destination: { libraryId: "L2", folderId: null } });
  });
});

describe("选择", () => {
  it("没有选过时选第一个进行中的，否则选最后一个；选过的保持", () => {
    const list = polled(0, snapshot("A", { report: report() }), snapshot("B"), snapshot("C", { report: report() }));
    expect(shown(run(list)).task?.taskId).toBe("B");
    expect(
      shown(run(polled(0, snapshot("A", { report: report() }), snapshot("C", { report: report() })))).task?.taskId,
    ).toBe("C");
    expect(shown(run(list, { kind: "selected", taskId: "A" })).task?.taskId).toBe("A");
  });

  it("开始导入就选中这个任务", () => {
    const state = run(polled(0, snapshot("A")), started("B"));
    expect(shown(state).task?.taskId).toBe("B");
  });
});

it("进度事件和轮询只更新进行中的任务，完成项与列表保持引用，明细变化则更新", () => {
  const a = snapshot("A", { report: report() });
  const state = run(polled(0, a, snapshot("B")));
  const previous = shown(state).completions;
  const event = then(state, progressed("B", 1, 3));
  expect(shown(event).completions).toBe(previous);
  const poll = then(event, polled(0, structuredClone(a), snapshot("B", { progress: { done: 2, total: 3 } })));
  expect(shown(poll).running?.progress.done).toBe(2);
  expect(shown(poll).completions).toBe(previous);
  const changed = structuredClone(a);
  changed.report!.items[1].path = "other.png";
  const next = then(poll, polled(0, changed, snapshot("B")));
  expect(shown(next).completions[0].report.items[1].path).toBe("other.png");
});

it("进度事件、选择任务和携带原明细的轮询都不再读取完成项", () => {
  const r = report();
  const read = vi.fn(() => ({ kind: "imported" as const, imageId: "one" }));
  Object.defineProperty(r.items[0], "outcome", { get: read, enumerable: true });
  const a = snapshot("A", { report: r });
  const state = run(polled(0, a, snapshot("B")));
  const previous = shown(state).completions;
  read.mockClear();
  const next = then(
    state,
    progressed("B", 1, 3),
    { kind: "selected", taskId: "A" },
    polled(0, { ...a, report: { ...r } }, snapshot("B", { progress: { done: 2, total: 3 } })),
  );
  expect(shown(next).completions).toBe(previous);
  expect(read).not.toHaveBeenCalled();
});
