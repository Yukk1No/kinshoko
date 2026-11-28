import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowDownToLine, CircleAlert, X } from "lucide-react";
import { protoStore } from "./store";

export function BatchProgressCard() {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const job = snap.batchJob;
  if (!job) return null;

  const running = job.status === "running";
  const circuitBroken = job.status === "paused_429" || job.status === "paused_expired";
  const hasProblems = circuitBroken || job.failures.length > 0;
  const unfinishedCount = job.failures.length + job.remaining.length;

  const title = (() => {
    if (running) {
      return job.mode === "favorite" ? "正在批量收藏并收图" : "正在批量收进图库";
    }
    if (job.status === "paused_429") return "请求过频（429），已熔断暂停";
    if (job.status === "paused_expired") return "pixiv 登录已失效，队列暂停";
    if (job.status === "stopped") return "批量处理已停止";
    return job.failures.length > 0 ? "批量处理完成（部分未成功）" : "批量处理完成";
  })();

  return createPortal(
    <div className="k-task-cards" role="region" aria-label="批量任务进度">
      <section className="k-task p737-batch-card" aria-live="polite">
        <div className="k-task-top">
          <span className={`k-task-icon${hasProblems ? " is-error" : ""}`} aria-hidden="true">
            {hasProblems ? <CircleAlert size={16} /> : <ArrowDownToLine size={16} />}
          </span>
          <b>{title}</b>
          <span className="k-task-count">
            {job.processed} / {job.total}
          </span>
          {!running && (
            <button
              type="button"
              className="k-icon-btn is-sm"
              aria-label="关闭任务卡"
              onClick={() => protoStore.dismissBatch()}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>

        <progress className="k-task-progress" max={Math.max(1, job.total)} value={job.processed} />

        <div className="k-task-stats">
          <span>目标「{job.destinationLabel}」</span>
          <span>
            成功 <b>{job.succeeded}</b>
          </span>
          {job.skipped > 0 && (
            <span>
              跳过 <b>{job.skipped}</b>
            </span>
          )}
          {job.failures.length > 0 && (
            <span className="is-danger">
              失败 <b>{job.failures.length}</b>
            </span>
          )}
          {job.remaining.length > 0 && (
            <span>
              剩余 <b>{job.remaining.length}</b>
            </span>
          )}
        </div>

        {job.pauseReason && <p className="k-task-sub is-warn">{job.pauseReason}</p>}

        {job.failures.length > 0 && (
          <details className="k-task-more">
            <summary>查看未成功原因（{job.failures.length} 项）</summary>
            <ul>
              {job.failures.map((f) => (
                <li key={f.workId}>
                  <span>{f.title}</span>
                  <span className="import-report-reason">{f.reason}</span>
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="k-task-acts">
          {running ? (
            <button type="button" className="k-btn is-sm" onClick={() => protoStore.stopBatch()}>
              停止
            </button>
          ) : (
            <>
              {job.status === "paused_expired" && (
                <button
                  type="button"
                  className="k-btn is-sm is-primary"
                  onClick={() => protoStore.triggerSignIn()}
                >
                  重新登录
                </button>
              )}
              {unfinishedCount > 0 && (
                <>
                  <button
                    type="button"
                    className={`k-btn is-sm${job.status !== "paused_expired" ? " is-primary" : ""}`}
                    onClick={() => protoStore.retryBatchRemaining()}
                  >
                    重试未完成项（{unfinishedCount}）
                  </button>
                  <button
                    type="button"
                    className="k-btn is-sm"
                    onClick={() => protoStore.selectBatchFailures()}
                  >
                    选中未完成项
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}
