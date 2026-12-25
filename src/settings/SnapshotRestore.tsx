import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useIsPresent } from "motion/react";
import { useTranslation } from "react-i18next";
import type { RestoreReport } from "../bindings/RestoreReport";
import type { SnapshotList } from "../bindings/SnapshotList";
import type { SnapshotSummary } from "../bindings/SnapshotSummary";
import type { Stamp } from "../bindings/Stamp";
import type { UnreadableSnapshot } from "../bindings/UnreadableSnapshot";
import { groupLabel } from "../desktop/groupLabel";
import { backupSnapshots, backupSourceSnapshots, pickFolder, restoreBackup, restoreBackupSource } from "../ipc";
import { BACKUP_STATUS_KEY, backupStatusMirror } from "../state/settings";
import { describeCommandError, isErrorCode } from "../ipc/commandError";
import { RestoreProgress } from "../backup/RestoreProgress";
import { formatMoment } from "../i18n/format";
import { i18n } from "../i18n/instance";
import { StatusPill } from "../ui/SettingsList";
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

type RestoreView<K> =
  | { kind: "dates"; source: SnapshotSource<K>; list: SnapshotList }
  | { kind: "done"; source: SnapshotSource<K>; report: RestoreReport };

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
  const mounted = useRef(true);
  const resultRef = useRef<RestoreView<K> | null>(null);
  const activityRef = useRef<SessionActivity<K> | null>(null);
  const sourceKeyRef = useRef<K | null>(null);
  const restoringRef = useRef(false);

  const setResultSync = useCallback((next: RestoreView<K> | null) => {
    resultRef.current = next;
    if (mounted.current) setResult(next);
  }, []);

  const setActivitySync = useCallback((next: SessionActivity<K> | null) => {
    activityRef.current = next;
    if (mounted.current) setActivity(next);
  }, []);

  const setSourceKeySync = useCallback((next: K | null) => {
    sourceKeyRef.current = next;
    if (mounted.current) setSourceKey(next);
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

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current++;
    };
  }, []);

  // 从点击算起，包含选来源、列日期和选存放位置；外部镜像或列表变化会立刻让旧代次失效。
  const begin = (initialSource: SnapshotSource<K> | null) => {
    const id = ++request.current;
    let bound = initialSource;
    const bind = (source: SnapshotSource<K>) => {
      bound = source;
      if (mounted.current && id === request.current) setSourceKeySync(source.key);
    };
    const current = () => mounted.current && id === request.current && (optionsRef.current.isValid?.(bound) ?? true);
    return { bind, current };
  };

  const runRestore = async (source: SnapshotSource<K>, snapshotId: string, token?: ReturnType<typeof begin>) => {
    if (restoringRef.current) return;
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
      restoringRef.current = true;
      if (mounted.current) setRestoringKey(source.key);
      const report = await source.restore(snapshotId, into).finally(() => {
        restoringRef.current = false;
        if (mounted.current) setRestoringKey(null);
      });
      if (!active.current()) return;
      if (optionsRef.current.onRestored) {
        setResultSync(null);
        setSourceKeySync(null);
        optionsRef.current.onRestored(report, source);
      } else {
        setResultSync({ kind: "done", source, report });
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
    if (restoringRef.current) return;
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
        await runRestore(source, only.id, active);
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
    if (restoringRef.current) return;
    const current = resultRef.current;
    if (current?.kind !== "dates") return;
    if (activityRef.current?.kind === "picking" && activityRef.current.key === current.source.key) return;
    await runRestore(current.source, snapshotId);
  };

  return {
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
  const session = useSnapshotRestoreSession<string>({
    onError,
    isValid:
      from === "folder"
        ? undefined
        : () => backupStatusMirror.snapshot(BACKUP_STATUS_KEY).value?.plan.target === from.target,
  });

  // 设置切页时旧页还会留在退场动画里。退出或换位置即作废，换回原路径也不接着用。
  useLayoutEffect(() => {
    if (!present || target === null) return;
    session.close();
    return () => {
      session.close();
    };
  }, [present, target, session.close]);

  const open = () =>
    session.open(
      from === "folder" ? chooseFolder : { key: from.target ?? "", list: backupSnapshots, restore: restoreBackup },
    );

  const { result, listed, busy } = session;
  const { snapshots, unreadable } = listed?.list ?? { snapshots: [], unreadable: [] };
  const dates = snapshots.length + unreadable.length;
  const shown = result !== null || busy;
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
                onClick={() => void session.restore(s.id)}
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
              {unreadableText(u)}
            </li>
          ))}
        </ul>
      )}
      {busy && (
        <p>
          <RestoreProgress busyText={t("busy")} onError={onError} />
        </p>
      )}
      {result?.kind === "done" && <RestoreResult report={result.report} />}
    </>
  );
  return { open, busy, view };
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

export function RestoreResult({ report }: { report: RestoreReport }) {
  const { t } = useTranslation("backup");
  const { check } = report;
  const names = (list: string[]) => list.join(t("separator")) || t("none");
  const problems = [...check.originals.problems, ...check.curation.problems, ...check.groups.problems];
  const hasGroups = report.groups.length > 0 || check.groups.checked > 0;
  return (
    <div className="backup-result" aria-label={t("restore.result")}>
      <p role={problems.length === 0 ? "status" : "alert"}>
        <StatusPill tone={problems.length === 0 ? "ok" : "warn"}>
          {problems.length === 0 ? t("restore.complete") : t("restore.problems")}
        </StatusPill>{" "}
        {hasGroups
          ? t("restore.check", { originals: check.originals.checked, groups: check.groups.checked }) +
            (problems.length === 0 ? t("restore.consistent") : t("restore.checked"))
          : t(problems.length === 0 ? "restore.checkOriginalsConsistent" : "restore.checkOriginals", {
              originals: check.originals.checked,
            })}
      </p>
      {problems.length > 0 && (
        <ul>
          {problems.map((p, i) => (
            <li key={i}>{describeCommandError(p)}</li>
          ))}
        </ul>
      )}
      <p>
        {t("restore.restored", {
          libraries: names(report.libraries.map((l) => l.library.name)),
          groups: names(report.groups.map(groupLabel)),
        })}
      </p>
    </div>
  );
}
