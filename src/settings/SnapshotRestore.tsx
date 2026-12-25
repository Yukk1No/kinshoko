import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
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
type SnapshotSource = {
  list: () => Promise<SnapshotList>;
  restore: (snapshotId: string, into: string) => Promise<RestoreReport>;
};

async function chooseFolder(): Promise<SnapshotSource | null> {
  const path = await pickFolder();
  if (!path) return null;
  return {
    list: () => backupSourceSnapshots(path),
    restore: (id, into) => restoreBackupSource(path, id, into),
  };
}

type RestoreView =
  | { kind: "dates"; source: SnapshotSource; list: SnapshotList }
  | { kind: "done"; report: RestoreReport };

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
  const [result, setResult] = useState<RestoreView | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const present = useIsPresent();
  const target = from === "folder" ? undefined : from.target;

  // 设置切页时旧页还会留在退场动画里。退出或换位置即作废，换回原路径也不接着用。
  useLayoutEffect(() => {
    if (!present || target === null) return;
    setResult(null);
    return () => {
      request.current++;
    };
  }, [present, target]);

  // 从点击算起，包含选来源和选存放位置。计划可能已推给镜像，界面还没来得及换页。
  const begin = () => {
    const id = ++request.current;
    return () =>
      id === request.current &&
      (from === "folder" || backupStatusMirror.snapshot(BACKUP_STATUS_KEY).value?.plan.target === from.target);
  };

  const restore = async (source: SnapshotSource, id: string) => {
    const current = begin();
    try {
      const into = await pickFolder();
      if (!into || !current()) return;
      // 已交给后端的恢复仍可取消。换位置只丢弃它的回执，结束前不允许再发起恢复。
      setBusy(true);
      const report = await source.restore(id, into).finally(() => setBusy(false));
      if (current()) setResult({ kind: "done", report });
    } catch (e) {
      // 画师自己取消的：写下的已撤回，不当失败报。
      if (current() && !isErrorCode(e, "restoreCancelled")) onError(e);
    }
  };

  const open = async () => {
    const current = begin();
    try {
      const source = from === "folder" ? await chooseFolder() : { list: backupSnapshots, restore: restoreBackup };
      if (!source || !current()) return;
      setResult(null);
      const list = await source.list();
      if (!current()) return;
      const only = onlySnapshot(list);
      if (only !== null) await restore(source, only.id);
      else setResult({ kind: "dates", source, list });
    } catch (e) {
      if (current()) onError(e);
    }
  };

  const listed = result?.kind === "dates" ? result : null;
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
                onClick={() => void restore(listed.source, s.id)}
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
