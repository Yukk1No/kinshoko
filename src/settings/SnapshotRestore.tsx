import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useIsPresent } from "motion/react";
import { useTranslation } from "react-i18next";
import type { CommandError } from "../bindings/CommandError";
import type { RestoreReport } from "../bindings/RestoreReport";
import type { SnapshotList } from "../bindings/SnapshotList";
import type { SnapshotSummary } from "../bindings/SnapshotSummary";
import type { Stamp } from "../bindings/Stamp";
import type { UnreadableSnapshot } from "../bindings/UnreadableSnapshot";
import { backupSnapshots, backupSourceSnapshots, pickFolder, restoreBackup, restoreBackupSource } from "../ipc";
import { BACKUP_STATUS_KEY, backupStatusMirror } from "../state/settings";
import { CommandFailure, describeCommandError, errorText, isErrorCode } from "../ipc/commandError";
import { beginExternalRestore } from "../backup/kinshokoFile";
import { RestoreOutcome } from "../backup/RestoreOutcome";
import { RestoreProgress } from "../backup/RestoreProgress";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";
import { useRegisteredLibraries } from "../library/workspaceDirectoriesMirror";
import { useAddToList } from "../backup/addToList";
import { formatMoment } from "../i18n/format";
import { i18n } from "../i18n/instance";
import { restorePoints } from "./restorePoints";
import { EmptyState } from "../ui/EmptyState";

/** 日期时间，按记录时的时区偏移，例如“10月5日 08:00”；不在今年时带年份。 */
export function stampText(s: Stamp): string {
  return formatMoment(s.unixMs, { offsetMinutes: s.offsetMinutes });
}

/** 读不了的一天：哪天、为什么恢复不了。文件夹改过名、认不出日期时写文件夹名。 */
export function unreadableText({ id, createdAt, reason }: UnreadableSnapshot): string {
  return i18n.t("backup:restore.unreadable", {
    at: createdAt === null ? id : stampText(createdAt),
    reason: describeCommandError(reason),
  });
}

/**
 * 只有一个日期、也没有读不了的日期时，就是它，不必再挑。读不了的日期要让画师看到：
 * 不能把剩下的那天当成唯一的一天直接恢复。
 */
export function onlySnapshot({ snapshots, unreadable }: SnapshotList): SnapshotSummary | null {
  return snapshots.length === 1 && unreadable.length === 0 ? snapshots[0] : null;
}

/** 列日期和按日期恢复始终用同一处来源。 */
export type SnapshotSource<K = string> = {
  key: K;
  list: () => Promise<SnapshotList>;
  restore: (snapshotId: string, into: string) => Promise<RestoreReport>;
};

export function folderSnapshotSource(path: string): SnapshotSource<string> {
  return {
    key: path,
    list: () => backupSourceSnapshots(path),
    restore: (id, into) => restoreBackupSource(path, id, into),
  };
}

async function chooseFolder(): Promise<SnapshotSource<string> | null> {
  const path = await pickFolder();
  return path ? folderSnapshotSource(path) : null;
}

// 成功回执只确认编号。时间来自选择时的列表，无法确认磁盘清单里的时间后来是否改变。
function selectedBackupAt(list: SnapshotList, selected: string, report: RestoreReport): Stamp | undefined {
  if (report.snapshotId !== selected || typeof selected !== "string" || !/^[a-zA-Z0-9_-]+$/.test(selected)) return;
  const matches = list.snapshots.filter((s) => s.id === selected);
  if (matches.length !== 1 || list.unreadable.some((s) => s.id === selected)) return;
  const at = matches[0].createdAt;
  if (!at || !Number.isSafeInteger(at.unixMs) || !Number.isInteger(at.offsetMinutes)) return;
  if (
    Math.abs(at.offsetMinutes) > 14 * 60 ||
    !Number.isFinite(new Date(at.unixMs + at.offsetMinutes * 60_000).getTime())
  )
    return;
  return at;
}

type RestoreView<K> =
  | { kind: "dates"; source: SnapshotSource<K>; list: SnapshotList }
  | { kind: "done"; source: SnapshotSource<K>; report: RestoreReport; selectedBackupAt?: Stamp };

type SessionActivity<K> = { kind: "opening"; key: K | null } | { kind: "picking"; key: K };

export type SnapshotRestoreSessionOptions<K> = {
  onError: (error: unknown) => void;
  /** 外部上下文仍有效（例如备份位置未变、卡片未关闭）；返回 false 时静默丢弃。 */
  isValid?: (source: SnapshotSource<K> | null) => boolean;
  /** 日期列表为空时的处理；不传则保留空列表交由视图呈现。 */
  onEmpty?: (source: SnapshotSource<K>) => void;
  /** 恢复完成后的处理；不传则留在 `result`（`kind: "done"`）。 */
  onRestored?: (report: RestoreReport, source: SnapshotSource<K>) => void;
};

/**
 * 恢复源与日期绑定会话：同持有当前来源、日期列表、读写忙态与 `restore(id)`。
 * 切换来源、关闭会话、外部失效、组件卸载或画师取消时静默失效，不弹窗也不报错。
 */
export function useSnapshotRestoreSession<K = string>(options: SnapshotRestoreSessionOptions<K>) {
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  const [result, setResult] = useState<RestoreView<K> | null>(null);
  const [activity, setActivity] = useState<SessionActivity<K> | null>(null);
  const [sourceKey, setSourceKey] = useState<K | null>(null);
  const [restoringKey, setRestoringKey] = useState<K | null>(null);

  const request = useRef(0);
  const resultRef = useRef<RestoreView<K> | null>(null);
  const activityRef = useRef<SessionActivity<K> | null>(null);
  const sourceKeyRef = useRef<K | null>(null);
  const restoringKeyRef = useRef<K | null>(null);

  const setResultSync = useCallback((next: RestoreView<K> | null) => {
    resultRef.current = next;
    setResult(next);
  }, []);

  const setActivitySync = useCallback((next: SessionActivity<K> | null) => {
    activityRef.current = next;
    setActivity(next);
  }, []);

  const setSourceKeySync = useCallback((next: K | null) => {
    sourceKeyRef.current = next;
    setSourceKey(next);
  }, []);

  const setRestoringKeySync = useCallback((next: K | null) => {
    restoringKeyRef.current = next;
    setRestoringKey(next);
  }, []);

  /** 作废当前会话（传 `key` 时仅当当前绑定的是该来源才作废），不影响已在后端执行的恢复锁。 */
  const close = useCallback(
    (key?: K) => {
      if (key !== undefined && sourceKeyRef.current !== key) return;
      request.current++;
      setActivitySync(null);
      setResultSync(null);
      setSourceKeySync(null);
    },
    [setActivitySync, setResultSync, setSourceKeySync],
  );

  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  // 从点击算起，包含选来源、列日期和选存放位置；外部镜像或列表变化会立刻让旧代次失效。
  const begin = (initialSource: SnapshotSource<K> | null) => {
    const id = ++request.current;
    let bound = initialSource;
    const bind = (source: SnapshotSource<K>) => {
      bound = source;
      if (id === request.current) setSourceKeySync(source.key);
    };
    const current = () => id === request.current && (optionsRef.current.isValid?.(bound) ?? true);
    return { bind, current };
  };

  const runRestore = async (
    source: SnapshotSource<K>,
    list: SnapshotList,
    snapshotId: string,
    token?: ReturnType<typeof begin>,
  ) => {
    if (restoringKeyRef.current !== null) return;
    const active = token ?? begin(source);
    active.bind(source);
    setActivitySync({ kind: "picking", key: source.key });
    try {
      const into = await pickFolder();
      if (!active.current()) return;
      if (!into) {
        setActivitySync(null);
        if (resultRef.current === null) setSourceKeySync(null);
        return;
      }
      // 已交给后端的恢复仍可取消。换位置或关闭只丢弃它的回执，结束前不允许再发起恢复。
      setActivitySync(null);
      setRestoringKeySync(source.key);
      const release = beginExternalRestore();
      let report: RestoreReport;
      try {
        report = await source.restore(snapshotId, into);
      } finally {
        setRestoringKeySync(null);
        release();
      }
      if (!active.current()) return;
      if (optionsRef.current.onRestored) {
        setResultSync(null);
        setSourceKeySync(null);
        optionsRef.current.onRestored(report, source);
      } else {
        setResultSync({ kind: "done", source, report, selectedBackupAt: selectedBackupAt(list, snapshotId, report) });
      }
    } catch (error) {
      if (!active.current()) return;
      setActivitySync(null);
      if (resultRef.current === null) setSourceKeySync(null);
      // 画师自己取消的：写下的已撤回，不当失败报。
      if (!isErrorCode(error, "restoreCancelled")) optionsRef.current.onError(error);
    }
  };

  const open = async (input: SnapshotSource<K> | (() => Promise<SnapshotSource<K> | null>)) => {
    if (restoringKeyRef.current !== null) return;
    // 同一确定来源正在读日期或选位置时忽略连点；换另一个来源或动态选文件夹则作废旧请求。
    if (typeof input !== "function" && activityRef.current !== null && activityRef.current.key === input.key) return;
    const initial = typeof input === "function" ? null : input;
    const active = begin(initial);
    if (initial !== null) {
      setSourceKeySync(initial.key);
      setResultSync(null);
    }
    setActivitySync({ kind: "opening", key: initial ? initial.key : null });
    try {
      const source = typeof input === "function" ? await input() : input;
      if (!active.current()) return;
      if (!source) {
        setActivitySync(null);
        setSourceKeySync(resultRef.current ? resultRef.current.source.key : null);
        return;
      }
      active.bind(source);
      setResultSync(null);
      setActivitySync({ kind: "opening", key: source.key });
      const list = await source.list();
      if (!active.current()) return;
      const only = onlySnapshot(list);
      if (only !== null) {
        await runRestore(source, list, only.id, active);
        return;
      }
      setActivitySync(null);
      if (list.snapshots.length + list.unreadable.length === 0 && optionsRef.current.onEmpty) {
        setSourceKeySync(null);
        optionsRef.current.onEmpty(source);
        return;
      }
      setResultSync({ kind: "dates", source, list });
    } catch (error) {
      if (!active.current()) return;
      setActivitySync(null);
      setSourceKeySync(resultRef.current ? resultRef.current.source.key : null);
      optionsRef.current.onError(error);
    }
  };

  const restore = async (snapshotId: string) => {
    if (restoringKeyRef.current !== null) return;
    const current = resultRef.current;
    if (current?.kind !== "dates") return;
    if (activityRef.current?.kind === "picking" && activityRef.current.key === current.source.key) return;
    await runRestore(current.source, current.list, snapshotId);
  };

  const updateRegistration = (report: RestoreReport, unregistered: RestoreReport["unregistered"]) => {
    const current = resultRef.current;
    if (current?.kind === "done" && current.report === report) {
      setResultSync({ ...current, report: { ...report, unregistered } });
    }
  };

  return {
    updateRegistration,
    open,
    restore,
    close,
    result,
    listed: result?.kind === "dates" ? result : null,
    sourceKey,
    pendingKey: activity?.key ?? null,
    restoringKey,
    busy: restoringKey !== null,
  };
}

// 位置只展示在成功回执里。保留失败和回退的原因，但不把路径或后端自由文本带进设置行。
function restoreReason(error: CommandError): CommandError {
  if (isErrorCode(error, "message")) return { code: "message", message: i18n.t("errors:generic") };
  if ("path" in error) return { ...error, path: "…" };
  if (isErrorCode(error, "libraryUnavailable")) return { ...error, root: "…", reason: restoreReason(error.reason) };
  if ("root" in error) return { ...error, root: "…" };
  if ("rollback" in error)
    return { ...error, cause: restoreReason(error.cause), rollback: restoreReason(error.rollback) };
  if ("cause" in error) return { ...error, cause: restoreReason(error.cause) };
  return error;
}

function restoreErrorText(error: unknown): string {
  return errorText(error instanceof CommandFailure ? restoreReason(error.error) : error);
}

// 取消请求可能比恢复本身更晚结束。进度收起时一起丢弃它的错误，不能写回设置页。
function SettingsRestoreProgress({ busyText }: { busyText: string }) {
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <p>
      <RestoreProgress busyText={busyText} onError={(error) => setFailure(restoreErrorText(error))} />
      {failure !== null && (
        <span className="k-error-text" role="alert">
          {failure}
        </span>
      )}
    </p>
  );
}

/**
 * 从备份文件夹恢复：只有一个日期时直接选位置恢复，有几个时或有日期读不了时列出来让画师挑，恢复后显示核对结果。
 * 返回开始恢复的函数与放在设置行下方的内容。
 */
export function useSnapshotRestore(
  from: "folder" | { target: string | null },
  onError: (error: unknown) => void,
): {
  open: () => Promise<void>;
  busy: boolean;
  view: ReactNode;
} {
  const { t } = useTranslation("backup", { keyPrefix: "restore" });
  const present = useIsPresent();
  const target = from === "folder" ? undefined : from.target;
  // 读日期和恢复的报错只跟这一行走，重试时不清掉备份、导出等其他操作的错误。
  const [failure, setFailure] = useState<string | null>(null);
  const session = useSnapshotRestoreSession<string>({
    onError: (error) => setFailure(restoreErrorText(error)),
    isValid:
      from === "folder"
        ? undefined
        : () => backupStatusMirror.snapshot(BACKUP_STATUS_KEY).value?.plan.target === from.target,
  });

  // 设置切页时旧页还会留在退场动画里。退出或换位置即作废，换回原路径也不接着用。
  useLayoutEffect(() => {
    setFailure(null);
    if (!present || target === null) return;
    session.close();
    return () => {
      session.close();
    };
  }, [present, target, session.close]);

  const open = () => {
    setFailure(null);
    return session.open(
      from === "folder" ? chooseFolder : { key: from.target ?? "", list: backupSnapshots, restore: restoreBackup },
    );
  };

  const { result, listed, busy } = session;
  const { snapshots, unreadable } = listed?.list ?? { snapshots: [], unreadable: [] };
  const dates = snapshots.length + unreadable.length;
  const shown = result !== null || busy || failure !== null;
  const view = shown && (
    <>
      {listed !== null && dates === 0 && <EmptyState size="list" spaced title={t("empty")} />}
      <RestorePoints snapshots={snapshots} />
      {dates > 0 && listed !== null && (
        <ul className="backup-snapshots" aria-label={t("dates")}>
          {snapshots.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="k-btn is-sm"
                disabled={busy}
                aria-label={t("snapshotLabel", { at: stampText(s.createdAt) })}
                onClick={() => {
                  setFailure(null);
                  void session.restore(s.id);
                }}
              >
                <span className="k-label">{stampText(s.createdAt)}</span>
              </button>
              <span>
                {t("snapshot", {
                  libraries: s.libraries.map((l) => l.name).join(i18n.t("backup:separator")) || i18n.t("backup:none"),
                  count: s.groups.length,
                })}
                {s.skipped.length > 0 && (
                  <span className="backup-skipped">
                    {t("skipped", {
                      libraries: s.skipped
                        .map(({ library }) => t("skippedName", { name: library.name }))
                        .join(i18n.t("backup:separator")),
                    })}
                  </span>
                )}
              </span>
            </li>
          ))}
          {unreadable.map((u) => (
            <li key={u.id} className="backup-skipped">
              {unreadableText({ ...u, reason: restoreReason(u.reason) })}
            </li>
          ))}
        </ul>
      )}
      {failure !== null && (
        <p className="k-error-text" role="alert">
          {failure}
        </p>
      )}
      {busy && <SettingsRestoreProgress busyText={t("busy")} />}
      {result?.kind === "done" && result.selectedBackupAt && (
        <p className="k-description">{t("restoredFrom", { at: stampText(result.selectedBackupAt) })}</p>
      )}
      {result?.kind === "done" && (
        <RestoreResult
          report={result.report}
          onChange={(left) => session.updateRegistration(result.report, left)}
          onLater={() => session.close()}
          onError={onError}
        />
      )}
    </>
  );
  // 结果还等着加入列表时，别让“历史”或“选文件夹”丢掉这批回执，直接再恢复一次。
  const waiting = result?.kind === "done" && result.report.unregistered !== null;
  return { open, busy: busy || waiting, view };
}

/** 有图库没跟上最近一份备份时，按图库列出各自能恢复到哪天。 */
function RestorePoints({ snapshots }: { snapshots: SnapshotSummary[] }) {
  const { t } = useTranslation("backup", { keyPrefix: "restore" });
  const titleId = useId();
  const points = restorePoints(snapshots);
  if (points.length === 0) return null;
  return (
    <div className="backup-points">
      <p id={titleId}>{t("points")}</p>
      <ul aria-labelledby={titleId}>
        {points.map(({ library, at }) => (
          <li key={library.id}>
            <span>{library.name}</span>
            <span>{at === null ? t("pointNever") : stampText(at)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 另一窗口打开备份或从侧栏补登记也会改变这批回执。只认登记表里的身份，
 * 不能把从待办移除当作加入成功。自己的重试先等回执，避免同一批结算两次。 */
export function useRestoreRegistration(
  waiting: RestoreReport["unregistered"],
  onChange: (left: RestoreReport["unregistered"]) => void,
  onError: (error: unknown) => void,
) {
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
  return joining;
}

/** 设置行里没有底栏：图库没加入列表时，按钮跟在原因后面。 */
function RestoreResult({
  report,
  onChange,
  onLater,
  onError,
}: {
  report: RestoreReport;
  onChange: (left: RestoreReport["unregistered"]) => void;
  onLater: () => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("backup", { keyPrefix: "file" });
  const joining = useRestoreRegistration(report.unregistered, onChange, onError);
  return (
    <RestoreOutcome
      report={report}
      reason={joining.reason}
      again={joining.again}
      action={
        <>
          <button type="button" className="k-btn is-sm" disabled={joining.busy} onClick={onLater}>
            <span className="k-label">{t("later")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-sm is-primary"
            disabled={joining.busy}
            onClick={() => void joining.run()}
          >
            <span className="k-label">{t(joining.busy ? "adding" : "addToList")}</span>
          </button>
        </>
      }
    />
  );
}
