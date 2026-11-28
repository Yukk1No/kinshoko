import type { SaveDestination } from "../../../src/bindings/SaveDestination";
import type { BatchJob, BatchMode, BatchTaskItem, ProtoLibrary, ProtoState, ProtoWork } from "./types";
import { deriveWorkModel } from "./workState";

export type BatchHost = {
  getState: () => ProtoState;
  update: (patch: Partial<ProtoState> | ((prev: ProtoState) => ProtoState)) => void;
  mutateWork: (workId: string, updater: (w: ProtoWork) => ProtoWork) => void;
  addPagesToWork: (workId: string, libraryId: string, pages: number[]) => void;
  selectWorks: (workIds: string[]) => void;
  nextRunId: () => number;
  currentRunId: () => number;
  computeFallbackDestination: () => SaveDestination | null;
  ensureDestination: (options: {
    forcePrompt?: boolean;
    title: string;
    summary?: string;
  }) => Promise<SaveDestination | null>;
  formatDestination: (dest: SaveDestination | null, libraries: readonly ProtoLibrary[]) => string;
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export async function startBatchJob(
  host: BatchHost,
  items: BatchTaskItem[],
  mode: BatchMode,
  forceChoose = false,
): Promise<void> {
  if (items.length === 0) return;

  const state = host.getState();
  const needsDestination =
    forceChoose ||
    mode !== "favorite" ||
    items.some((item) => {
      const w = state.works.get(item.workId);
      if (!w) return false;
      const m = deriveWorkModel(w, undefined, state.libraries);
      return m.canCollectOnly;
    });

  let dest: SaveDestination | null = state.pixivDestination;
  if (needsDestination) {
    dest = await host.ensureDestination({
      forcePrompt: forceChoose,
      title: mode === "favorite" ? `收藏选中的 ${items.length} 件` : "收进哪里",
    });
    if (!dest) return;
  } else if (!dest) {
    dest = host.computeFallbackDestination() ?? { libraryId: "L1", folderId: null };
  }

  const runId = host.nextRunId();
  const latest = host.getState();
  const job: BatchJob = {
    id: `batch-${runId}`,
    mode,
    status: "running",
    total: items.length,
    processed: 0,
    succeeded: 0,
    skipped: 0,
    failures: [],
    remaining: [...items],
    destinationLabel: host.formatDestination(dest, latest.libraries),
    destination: dest,
  };
  host.update({ batchJob: job });
  void runBatchLoop(host, runId);
}

export function stopBatchJob(host: BatchHost): void {
  const job = host.getState().batchJob;
  if (!job || job.status !== "running") return;
  host.nextRunId();
  host.update({
    batchJob: {
      ...job,
      status: "stopped",
      pauseReason: "已手动停止，已完成项保留，未开始项可继续",
    },
  });
}

export function retryBatchJobRemaining(host: BatchHost): void {
  const job = host.getState().batchJob;
  if (!job || job.status === "running") return;
  const retryItems: BatchTaskItem[] = [
    ...job.failures.map((f) => ({ workId: f.workId, pages: null })),
    ...job.remaining,
  ];
  if (retryItems.length === 0) {
    dismissBatchJob(host);
    return;
  }
  // 清除剩余与失败样本上的一次性演示失败标记，以便维护者验证重试闭环
  for (const item of retryItems) {
    host.mutateWork(item.workId, (w) => ({ ...w, simulatedFailure: null }));
  }
  const runId = host.nextRunId();
  host.update({
    batchJob: {
      ...job,
      status: "running",
      total: retryItems.length,
      processed: 0,
      succeeded: 0,
      skipped: 0,
      failures: [],
      remaining: retryItems,
      pauseReason: undefined,
    },
  });
  void runBatchLoop(host, runId);
}

export function dismissBatchJob(host: BatchHost): void {
  if (host.getState().batchJob?.status === "running") return;
  host.update({ batchJob: null });
}

export function selectBatchJobFailures(host: BatchHost): void {
  const job = host.getState().batchJob;
  if (!job) return;
  const ids = [...job.failures.map((f) => f.workId), ...job.remaining.map((r) => r.workId)];
  host.selectWorks(ids);
}

async function runBatchLoop(host: BatchHost, runId: number): Promise<void> {
  while (runId === host.currentRunId()) {
    const job = host.getState().batchJob;
    if (!job || job.status !== "running" || job.remaining.length === 0) break;

    const [head, ...tail] = job.remaining;
    const work = host.getState().works.get(head!.workId);
    if (!work) {
      host.update({
        batchJob: { ...job, processed: job.processed + 1, skipped: job.skipped + 1, remaining: tail },
      });
      continue;
    }

    await sleep(420);
    if (runId !== host.currentRunId()) return;
    const latestState = host.getState();
    const latestJob = latestState.batchJob;
    if (!latestJob || latestJob.status !== "running") return;

    if (latestState.loginState === "expired") {
      host.update({
        batchJob: {
          ...latestJob,
          status: "paused_expired",
          pauseReason: "pixiv 登录已失效，队列已熔断中止",
        },
      });
      return;
    }

    const latestWork = latestState.works.get(head!.workId)!;
    if (latestWork.simulatedFailure === "rate_limit_429") {
      host.update({
        batchJob: {
          ...latestJob,
          status: "paused_429",
          pauseReason: `处理「${latestWork.title}」时触发 429 限流，已熔断中止并保留剩余 ${latestJob.remaining.length} 项`,
        },
      });
      return;
    }

    const model = deriveWorkModel(latestWork, undefined, latestState.libraries);
    if (latestJob.mode === "collect" || latestJob.mode === "collectPages") {
      const targetPages =
        head!.pages !== null
          ? head!.pages.filter((p) => !model.collectedPages.has(p))
          : model.missingPages;
      if (latestWork.kind === "animation" || targetPages.length === 0) {
        host.update({
          batchJob: {
            ...latestJob,
            processed: latestJob.processed + 1,
            skipped: latestJob.skipped + 1,
            remaining: tail,
          },
        });
        continue;
      }
      if (latestWork.simulatedFailure === "collect_fail") {
        host.update({
          batchJob: {
            ...latestJob,
            processed: latestJob.processed + 1,
            failures: [
              ...latestJob.failures,
              { workId: latestWork.id, title: latestWork.title, reason: "原图下载超时" },
            ],
            remaining: tail,
          },
        });
        continue;
      }
      host.addPagesToWork(latestWork.id, latestJob.destination.libraryId, targetPages);
      host.update({
        batchJob: {
          ...latestJob,
          processed: latestJob.processed + 1,
          succeeded: latestJob.succeeded + 1,
          remaining: tail,
        },
      });
      continue;
    }

    // mode === "favorite"
    const needsBookmark = !model.bookmarked;
    const collectPages = latestWork.kind === "animation" ? [] : model.missingPages;
    if (!needsBookmark && collectPages.length === 0) {
      host.update({
        batchJob: {
          ...latestJob,
          processed: latestJob.processed + 1,
          skipped: latestJob.skipped + 1,
          remaining: tail,
        },
      });
      continue;
    }

    if (latestWork.simulatedFailure === "bookmark_fail") {
      if (collectPages.length > 0) host.addPagesToWork(latestWork.id, latestJob.destination.libraryId, collectPages);
      host.update({
        batchJob: {
          ...latestJob,
          processed: latestJob.processed + 1,
          failures: [
            ...latestJob.failures,
            { workId: latestWork.id, title: latestWork.title, reason: "无法加入 pixiv 收藏" },
          ],
          remaining: tail,
        },
      });
      continue;
    }

    if (latestWork.simulatedFailure === "collect_fail") {
      if (needsBookmark) {
        host.mutateWork(latestWork.id, (w) => ({ ...w, bookmarked: true, bookmarkPrivate: w.explicit }));
      }
      host.update({
        batchJob: {
          ...latestJob,
          processed: latestJob.processed + 1,
          failures: [
            ...latestJob.failures,
            { workId: latestWork.id, title: latestWork.title, reason: "已在 pixiv 收藏，但未能收进图库" },
          ],
          remaining: tail,
        },
      });
      continue;
    }

    if (needsBookmark) {
      host.mutateWork(latestWork.id, (w) => ({ ...w, bookmarked: true, bookmarkPrivate: w.explicit }));
    }
    if (collectPages.length > 0) {
      host.addPagesToWork(latestWork.id, latestJob.destination.libraryId, collectPages);
    }
    host.update({
      batchJob: {
        ...latestJob,
        processed: latestJob.processed + 1,
        succeeded: latestJob.succeeded + 1,
        remaining: tail,
      },
    });
  }

  const finalJob = host.getState().batchJob;
  if (runId === host.currentRunId() && finalJob && finalJob.status === "running") {
    host.update({ batchJob: { ...finalJob, status: "done" } });
  }
}
