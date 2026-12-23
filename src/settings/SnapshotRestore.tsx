import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { RestoreReport } from "../bindings/RestoreReport";
import type { SnapshotSummary } from "../bindings/SnapshotSummary";
import type { Stamp } from "../bindings/Stamp";
import { groupLabel } from "../desktop/groupLabel";
import { pickFolder } from "../ipc";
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

/** 一处备份文件夹（备份位置、选中的旧备份文件夹或压缩包）：列出其中的日期，恢复其中一个。 */
export type SnapshotSource = {
  list: () => Promise<SnapshotSummary[]>;
  restore: (snapshotId: string, into: string) => Promise<RestoreReport>;
};

/**
 * 从备份文件夹恢复：只有一个日期时直接选位置恢复，有几个时列出日期让画师挑，恢复后显示核对结果。
 * 返回开始恢复的函数与放在设置行下方的内容。
 */
export function useSnapshotRestore(onError: (error: unknown) => void): {
  open: (source: SnapshotSource) => Promise<void>;
  busy: boolean;
  view: ReactNode;
} {
  const { t } = useTranslation("backup", { keyPrefix: "restore" });
  const [source, setSource] = useState<SnapshotSource | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<RestoreReport | null>(null);

  const restore = async (from: SnapshotSource, snapshot: SnapshotSummary) => {
    const into = await pickFolder();
    if (!into) return;
    setBusy(true);
    try {
      setReport(await from.restore(snapshot.id, into));
      setSnapshots(null);
    } catch (e) {
      // 画师自己取消的：写下的已撤回，不当失败报。
      if (!isErrorCode(e, "restoreCancelled")) onError(e);
    } finally {
      setBusy(false);
    }
  };

  const open = async (from: SnapshotSource) => {
    setReport(null);
    setSnapshots(null);
    setSource(from);
    let list: SnapshotSummary[];
    try {
      list = await from.list();
    } catch (e) {
      onError(e);
      return;
    }
    if (list.length === 1) await restore(from, list[0]);
    else setSnapshots(list);
  };

  const shown = snapshots !== null || busy || report !== null;
  const view = shown && (
    <>
      {snapshots !== null && snapshots.length === 0 && <EmptyState size="list" spaced title={t("empty")} />}
      {snapshots !== null && <RestorePoints snapshots={snapshots} />}
      {snapshots !== null && snapshots.length > 0 && source !== null && (
        <ul className="backup-snapshots" aria-label={t("dates")}>
          {snapshots.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="k-btn is-sm"
                disabled={busy}
                aria-label={t("snapshotLabel", { at: stampText(s.createdAt) })}
                onClick={() => void restore(source, s)}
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
        </ul>
      )}
      {busy && (
        <p>
          <RestoreProgress busyText={t("busy")} onError={onError} />
        </p>
      )}
      {report !== null && <RestoreResult report={report} />}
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
