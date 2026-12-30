import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RestoreReport } from "../bindings/RestoreReport";
import { errorText, isErrorCode } from "../ipc/commandError";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";
import { useRegisteredLibraries } from "../library/workspaceDirectoriesMirror";
import { useAddToList } from "./addToList";
import { beginExternalRestore } from "./kinshokoFile";
import { RestoreOutcome, type SettingsOutcome } from "./RestoreOutcome";
import { RestoreProgress } from "./RestoreProgress";

/** 文件由已打开的包占住队列；日期恢复在后端写入期间单独占住它。 */
export function useRestoreExecution<K>(owner: "package" | "external") {
  const lock = useRef<K | null>(null);
  const [restoringKey, setRestoringKey] = useState<K | null>(null);

  async function run<T>(key: K, work: () => Promise<T>, onError: (error: unknown) => void) {
    if (lock.current !== null) return;
    lock.current = key;
    setRestoringKey(key);
    const release = owner === "external" ? beginExternalRestore() : undefined;
    try {
      return await work();
    } catch (error) {
      // 画师自己取消的：写下的已撤回，留在原页可以再恢复。
      if (!isErrorCode(error, "restoreCancelled")) onError(error);
    } finally {
      lock.current = null;
      setRestoringKey(null);
      release?.();
    }
  }
  return { run, locked: () => lock.current !== null, restoringKey, busy: restoringKey !== null };
}

// 取消请求可能比恢复本身更晚结束。进度收起时一起丢弃它的错误，不能写回设置页。
export function RestoreWriting({
  busyText,
  describe = errorText,
}: {
  busyText: string;
  describe?: (error: unknown) => string;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <p>
      <RestoreProgress busyText={busyText} onError={(error) => setFailure(describe(error))} />
      {failure !== null && (
        <span className="k-error-text" role="alert">
          {failure}
        </span>
      )}
    </p>
  );
}

/** 另一窗口打开备份或从侧栏补登记也会改变这批回执。只认登记表里的身份，
 * 不能把从待办移除当作加入成功。自己的重试先等回执，避免同一批结算两次。 */
export function useRestoreReceipt(
  done: { report: RestoreReport | null; settings?: SettingsOutcome | null } | null,
  onChange: (left: RestoreReport["unregistered"]) => void,
  onError: (error: unknown) => void,
  onClose: () => void,
  file?: { pending?: RestoreReport["unregistered"]; busy: boolean; retrySettings: () => void },
) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const waiting = file?.pending ?? done?.report?.unregistered ?? null;
  const joining = useAddToList(waiting, onChange);
  const { value, error } = useRegisteredLibraries(waiting !== null);
  useMirrorErrorReport(error, onError);
  useLayoutEffect(() => {
    if (!waiting || !value || joining.busy) return;
    const libraries = waiting.libraries.filter((l) => !value.some(({ library }) => library.id === l.id));
    if (libraries.length !== waiting.libraries.length) {
      onChange(libraries.length ? { ...waiting, libraries } : null);
    }
  }, [waiting, value, joining.busy, onChange]);
  const busy = joining.busy || file?.busy;
  const retry = done?.settings?.ok === false ? file?.retrySettings : undefined;
  const next = waiting ? joining.run : retry;
  const step = waiting ? (retry ? "add" : "add-only") : retry ? "settings" : "done";
  const primaryRef = useRef<HTMLButtonElement>(null);
  // The receipt can commit before the execution lock releases. Disabled buttons cannot take focus.
  const focusStep = file && done && !busy ? step : null;
  useLayoutEffect(() => {
    if (focusStep) primaryRef.current?.focus();
  }, [focusStep]);
  const primary = (
    <button
      key={step}
      type="button"
      className={file ? (next ? "k-btn is-primary" : "k-btn is-quiet") : "k-btn is-sm is-primary"}
      disabled={busy}
      onClick={next ?? onClose}
      ref={primaryRef}
    >
      <span className="k-label">
        {waiting ? t(joining.busy ? "adding" : "addToList") : t(retry ? "retrySettings" : "done")}
      </span>
    </button>
  );
  // 设置行里没有底栏：图库没加入列表时，按钮跟在原因后面。
  const actions = (
    <>
      {file && <span className="k-grow" />}
      {/* 还差一步时，那一步是主按钮；图库没加入列表的可以留到以后，侧栏里一直有它。
          “恢复”按钮恢复时被禁用、完成后被换掉，焦点交给下一步；key 让每一步的按钮新挂载，焦点跟着走。 */}
      {next && (
        <button
          key="close"
          type="button"
          className={file ? "k-btn is-quiet" : "k-btn is-sm"}
          disabled={busy}
          onClick={onClose}
        >
          <span className="k-label">{t(waiting ? "later" : "done")}</span>
        </button>
      )}
      {/* 两步都没做完时各有各的按钮：图库一直加不进列表，也不挡住重试设置（ADR 0021）。 */}
      {waiting && retry && (
        <button type="button" className="k-btn" disabled={busy} onClick={retry}>
          <span className="k-label">{t("retrySettings")}</span>
        </button>
      )}
      {primary}
    </>
  );
  const outcome = done && (
    <RestoreOutcome
      report={done.report}
      settings={done.settings}
      reason={joining.reason}
      again={joining.again}
      action={file ? undefined : actions}
    />
  );
  return {
    outcome,
    actions,
    pendingAction: file?.pending && primary,
    reason: joining.reason,
    waiting: waiting !== null,
  };
}
